'use strict';

// luci-app-lan-traffic-guard: server side of the LAN device guard.
// SPDX-License-Identifier: GPL-2.0-or-later
//
// ubus object luci.lan-traffic-guard, loaded by rpcd-mod-ucode.
//
//   list      -> { clients: [ { mac, ip, hostname, blocked, limit, dropped } ] }
//   status    -> { clients, blocked, limited, tc_available }
//   block     { mac:string, ip:string }            DROP the device before the transparent proxy (TPROXY) can redirect it
//   unblock   { mac:string }                       remove only this module's rules for that MAC
//   set_limit { mac:string, ip:string, rate:int32 }  rate in kbit/s, 0 removes the limit
//
// Every method returns a plain object (never an array or scalar); a non-object
// reply is discarded by rpcd and becomes UBUS_STATUS_NO_DATA. Failures are
// therefore always objects of the form
//   { ok:false, method, ubus, error, message, detail }
// where "method" is the ubus method name, "ubus" a numeric ubus status code,
// "error" a short machine-readable backend code (kept for the LuCI UI),
// "message" a human-readable backend text and "detail" the raw tc/helper output
// when the failure is tc related. No error ever returns a bare string such as
// 'Operation failed'.
//
// rpcd-mod-ucode argument type hints are inferred from the *ucode type* of the
// value in the "args" dictionary: a string value means BLOBMSG_TYPE_STRING and
// an integer value means an intN blob type (8/16/64 pick the width, any other
// integer means int32). This mapping is identical on OpenWrt 23.05, 24.10 and
// 25.x, so only those types are used here (no version-specific API).
//
// Firewall rules are written through UCI /etc/config/firewall with a unique
// name lan_device_guard_<mac> (and lan_device_guard_<mac>_ipv4). Only rules
// whose name carries that prefix are ever deleted; foreign rules are left
// untouched. Rate limits live in /etc/config/lan_device_guard and are applied
// with tc/HTB by /usr/libexec/lan-device-guard.
//
// A UCI forward DROP alone cannot block a device behind a transparent proxy:
// Tachyon/tachyon-core redirects traffic with TPROXY in the PREROUTING hook
// (table inet TachyonTable, chain prerouting, priority dstnat+10) before the
// fw4 FORWARD hook, so a UCI `src lan DROP` rule is never reached for proxied
// flows. block() therefore also (re)builds a dedicated prerouting drop chain
// at priority -190 -- above the proxy redirect -- via `lan-device-guard fw`,
// and clears conntrack for the blocked IPv4 so already-established (and any
// offloaded) flows are torn down immediately. The drop matches only traffic
// entering the LAN interface, so the proxy's own outbound connections and the
// loopback are never affected.

import { cursor } from 'uci';
import { readfile, popen, writefile, unlink } from 'fs';

const CONFIG = 'lan_device_guard';
const FW = 'firewall';
const PREFIX = 'lan_device_guard_';
const HELPER = '/usr/libexec/lan-device-guard';

// ubus status codes. rpcd-mod-ucode injects these as VM globals; declaring
// them here as plain integers keeps the same values while also letting the
// standalone test harness (tests/*.sh) run the functions without rpcd.
const UBUS_STATUS_INVALID_ARGUMENT = 2;
const UBUS_STATUS_UNKNOWN_ERROR = 9;

// Compiled once.
const RE_MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/;

function is_ipv4(s) {
	if (type(s) != 'string')
		return false;

	let p = split(s, '.');

	if (length(p) != 4)
		return false;

	for (let o in p) {
		if (!match(o, /^[0-9]{1,3}$/))
			return false;

		let n = +o;

		if (n < 0 || n > 255)
			return false;
	}

	return true;
}

// Normalise a MAC to 12 lowercase hex characters, or null.
function norm_mac(s) {
	if (type(s) != 'string')
		return null;

	let m = match(lc(s), RE_MAC);

	return m ? replace(m[0], /[:-]/g, '') : null;
}

function mac_colon(hex) {
	return replace(hex, /^(..)(..)(..)(..)(..)(..)$/, '$1:$2:$3:$4:$5:$6');
}

// Build a structured error reply. Every failure carries the method name, a
// numeric ubus status code, a short machine-readable backend code (kept as
// "error" for the LuCI UI), a human-readable backend text and, when relevant,
// the raw backend/tc output. Never return a bare 'Operation failed' string.
function fail(method, code, error, message, detail) {
	let e = {
		ok: false,
		method: method,
		ubus: code,
		error: error,
		message: message
	};

	if (detail != null && detail != '')
		e.detail = detail;

	return e;
}

// Run a shell command, wait for it, return { rc, out }. The exit code is
// recovered through a trailing marker; no caller string ever reaches the
// command line (callers only pass values already validated as IPv4/MAC/int).
function run(cmd) {
	let p = popen(cmd + ' 2>&1; echo __RC__$?');
	let out = '';
	let b;

	while ((b = p.read(4096)) != null && b != '')
		out += b;

	p.close();

	let m = match(out, /__RC__([0-9]+)\s*$/);
	let rc = m ? +m[1] : 127;

	return { rc: rc, out: replace(out, /__RC__[0-9]+\s*$/, '') };
}

// Merge DHCP leases and the kernel neighbour table into one client list
// keyed by normalised MAC: { ip, hostname }.
function read_clients() {
	let clients = {};
	let dev = trim(run('/usr/libexec/lan-traffic-accounting interface').out);
	if (!match(dev, /^[a-zA-Z0-9_.:-]+$/)) return clients;
	let leases = '';

	try { leases = readfile('/tmp/dhcp.leases'); } catch (e) { leases = ''; }

	for (let line in split(leases || '', '\n')) {
		if (line == '')
			continue;

		let f = split(line, /[ \t]+/);

		if (length(f) < 4 || (+f[0] > 0 && +f[0] < time()))
			continue;

		let hex = norm_mac(f[1]);
		let ip = f[2];
		let host = f[3];

		if (!hex)
			continue;

		if (!clients[hex])
			clients[hex] = { ip: null, hostname: null };

		if (is_ipv4(ip))
			clients[hex].ip = ip;

		if (type(host) == 'string' && host != '*' && host != '')
			clients[hex].hostname = host;
	}

	let neigh = run('ip -4 neigh show dev ' + dev);

	for (let line in split(neigh.out, '\n')) {
		let m = match(line, /^([0-9.]+)\s+(dev\s+\S+\s+)?lladdr\s+([0-9a-f:]+)/);

		if (!m)
			continue;

		let ip = m[1];
		let hex = norm_mac(m[3]);

		if (!hex)
			continue;

		if (!clients[hex])
			clients[hex] = { ip: null, hostname: null };

		for (let other, client in clients)
			if (other != hex && client.ip == ip) delete clients[other];
		clients[hex].ip = ip;
	}

	return clients;
}

// Rate limits from /etc/config/lan_device_guard: hex MAC -> { ip, rate }.
function read_limits() {
	let u = cursor();
	let limits = {};

	u.load(CONFIG);

	for (let sname, s in u.get_all(CONFIG)) {
		if (s['.type'] != 'limit')
			continue;

		let hex = norm_mac(s.mac);
		let rate = +s.rate;

		if (!hex || !(rate > 0))
			continue;

		limits[hex] = { ip: s.ip, rate: rate };
	}

	return limits;
}

// This module's firewall rules: [ { section, mac, src_ip } ].
function firewall_rules() {
	let u = cursor();
	let rules = [];

	u.load(FW);

	for (let sname, s in u.get_all(FW)) {
		if (s['.type'] != 'rule')
			continue;

		if (type(s.name) != 'string')
			continue;

		let m = match(s.name, /^lan_device_guard_([0-9a-f]{12})/);

		if (!m)
			continue;

		push(rules, { section: sname, mac: m[1], src_ip: s.src_ip });
	}

	return rules;
}

// Sum nftables packet counters for every rule whose comment carries this
// module's prefix, keyed by normalised MAC.
function dropped_counters() {
	let r = run('nft -j list ruleset 2>/dev/null');
	let counters = {};

	if (r.rc != 0)
		return counters;

	let data = null;

	try { data = json(r.out); } catch (e) { return counters; }

	if (type(data) != 'object' || type(data.nftables) != 'array')
		return counters;

	for (let it in data.nftables) {
		let rule = it?.rule;

		if (type(rule) != 'object')
			continue;

		if (type(rule.comment) != 'string')
			continue;

		let m = match(rule.comment, /lan_device_guard_([0-9a-f]{12})/);

		if (!m)
			continue;

		let pkts = 0;

		if (type(rule.expr) == 'array')
			for (let e in rule.expr)
				if (type(e) == 'object' && type(e.counter) == 'object')
					pkts += +e.counter.packets || 0;

		counters[m[1]] = (counters[m[1]] || 0) + pkts;
	}

	return counters;
}

// Named counter objects, separate from the block/HTB rules.
function traffic_counters() {
	let r = run('nft -j list table inet lan_guard_accounting');
	let counters = {};
	if (r.rc != 0)
		return counters;
	let data;
	try { data = json(r.out); } catch (e) { return counters; }
	for (let it in (data?.nftables || [])) {
		let c = it?.counter;
		if (type(c) != 'object' || type(c.name) != 'string')
			continue;
		let m = match(c.name, /^(rx|tx)_([0-9a-f]{12})$/);
		if (!m || (type(c.bytes) != 'int' && type(c.bytes) != 'double') || c.bytes < 0)
			continue;
		if (!counters[m[2]])
			counters[m[2]] = {};
		counters[m[2]][m[1]] = c.bytes;
	}
	return counters;
}

function reset_traffic(args) {
	let hex = norm_mac(args?.mac);
	if (!hex)
		return fail('reset_traffic', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_mac', 'Invalid MAC address');
	let r = run('/usr/libexec/lan-traffic-accounting reset ' + hex);
	if (r.rc != 0)
		return fail('reset_traffic', UBUS_STATUS_UNKNOWN_ERROR, 'counter_reset_failed', 'Counter reset failed', r.out);
	return { ok: true };
}

function read_presence() {
	let result = {};
	let raw = readfile('/tmp/lan-guard-presence') || '';
	let uptime = int(split(readfile('/proc/uptime') || '0', '.')[0]);
	for (let line in split(raw, '\n')) {
		let f = split(line, ' ');
		if (length(f) != 7 || f[0] != 'state' || !match(f[1], /^[0-9a-f]{12}$/))
			continue;
		if (+f[6] > uptime || uptime - (+f[6]) > 35)
			continue;
		let online = +f[2] >= 0 && +f[2] <= uptime && +f[3] >= 0 && uptime - (+f[3]) <= 90;
		result[f[1]] = {
			online: online,
			last: +f[3] >= 0 ? time() - (uptime - (+f[3])) : null,
			duration: online ? uptime - (+f[2]) : null,
			since: online ? time() - (uptime - (+f[2])) : null,
			approx: f[5] != 'wifi'
		};
	}
	return result;
}

const PLAN = '/tmp/ltg-plan';

function settings() {
	let u = cursor(), profiles = {}, blocks = {};
	u.load(CONFIG);
	for (let id, s in u.get_all(CONFIG)) {
		let h = norm_mac(s.mac);
		if (s['.type'] == 'profile' && h)
			profiles[h] = { registered: s.registered == '1', name: s.label || '', icon: s.icon || 'auto', up: +(s.up || 0) };
	}
	for (let rule in firewall_rules())
		if (rule.src_ip)
			blocks[rule.mac] = rule.src_ip;
		else if (!blocks[rule.mac])
			blocks[rule.mac] = '';
	let s = u.get_all(CONFIG, 'settings') || {};
	return { schema: 1, profiles, blocks, limits: read_limits(), policy: {
		auto: s.auto == '1', mode: s.mode || 'off',
		down: +(s.down || 0), up: +(s.up || 0)
	} };
}

function put_profile(u, h, p) {
	let id = 'dev_' + h;
	if (!u.get(CONFIG, id))
		u.set(CONFIG, id, 'profile');
	u.set(CONFIG, id, 'mac', mac_colon(h));
	u.set(CONFIG, id, 'registered', p.registered ? '1' : '0');
	u.set(CONFIG, id, 'label', p.name);
	u.set(CONFIG, id, 'icon', p.icon);
	u.set(CONFIG, id, 'up', '' + p.up);
}

function guest_rate(personal, fallback, shared) {
	if (!personal) return fallback;
	return shared && fallback && fallback < personal ? fallback : personal;
}

function effective(cfg, h) {
	let p = cfg.profiles[h], g = cfg.policy;
	let guest = !p?.registered && g.mode != 'off';
	let shared = guest && g.mode == 'shared';
	let down = cfg.limits[h]?.rate || 0, up = p?.up || 0;
	return {
		down: guest ? guest_rate(down, g.down, shared) : down,
		up: guest ? guest_rate(up, g.up, shared) : up,
		group_down: shared ? g.down : 0,
		group_up: shared ? g.up : 0,
		shared: shared,
		deny: guest && g.mode == 'deny',
		guest: guest
	};
}

function reconcile(force) {
	let cfg = settings(), clients = read_clients(), lines = [];
	let u = cursor(), dirty = false;
	u.load(CONFIG);
	for (let h in sort(keys(clients))) {
		let c = clients[h];
		if (!is_ipv4(c.ip)) continue;
		if (cfg.policy.auto && !cfg.profiles[h]) {
			let p = { registered: true, name: '', icon: 'auto', up: 0 };
			put_profile(u, h, p);
			cfg.profiles[h] = p;
			dirty = true;
		}
		let e = effective(cfg, h);
		if (e.down || e.up || e.deny)
			push(lines, join(' ', [c.ip, mac_colon(h), e.down, e.up, e.group_down, e.group_up, e.deny ? 1 : 0]));
	}
	if (dirty && !u.commit(CONFIG)) return { rc: 5, out: 'UCI commit failed' };
	let plan = length(lines) ? join('\n', lines) + '\n' : '';
	if (!force && readfile(PLAN) == plan) return { rc: 0 };
	if (writefile(PLAN, plan) == null) return { rc: 5, out: 'Cannot write policy' };
	let r = run(HELPER + ' policy');
	if (r.rc) unlink(PLAN);
	return r;
}

function valid_rate(n) {
	return type(n) == 'int' && n >= 0 && n <= 1000000;
}

function valid_settings(c) {
	if (type(c) != 'object' || c.schema !== 1 || type(c.policy) != 'object') return false;
	let g = c.policy;
	if (type(g.auto) != 'bool' || type(g.mode) != 'string' || !match(g.mode, /^(off|each|shared|deny)$/) ||
	    !valid_rate(g.down) || !valid_rate(g.up)) return false;
	for (let map in [c.profiles, c.blocks, c.limits]) {
		if (type(map) != 'object' || length(keys(map)) > 512) return false;
		for (let h in keys(map))
			if (!match(h, /^[0-9a-f]{12}$/)) return false;
	}
	for (let h, p in c.profiles)
		if (type(p) != 'object' || type(p.registered) != 'bool' || type(p.name) != 'string' ||
		    length(p.name) > 128 || match(p.name, /[<>[:cntrl:]]/) || !valid_rate(p.up) ||
		    type(p.icon) != 'string' || !match(p.icon, /^(auto|phone|pc|tv|router|tablet|iot|game)$/)) return false;
	for (let h, l in c.limits)
		if (type(l) != 'object' || !is_ipv4(l.ip) || !valid_rate(l.rate) || !l.rate) return false;
	for (let h, ip in c.blocks)
		if (ip !== '' && !is_ipv4(ip)) return false;
	return true;
}

function restore_blocks(c) {
	let u = cursor();
	u.load(FW);
	for (let rule in firewall_rules()) u['delete'](FW, rule.section);
	for (let h, ip in c.blocks) {
		for (let kind in ['src_mac', 'src_ip']) {
			if (kind == 'src_ip' && !ip) continue;
			let id = u.add(FW, 'rule');
			u.set(FW, id, 'name', PREFIX + h + (kind == 'src_ip' ? '_ipv4' : ''));
			u.set(FW, id, 'src', 'lan');
			u.set(FW, id, kind, kind == 'src_ip' ? ip : mac_colon(h));
			u.set(FW, id, 'dest', '*');
			u.set(FW, id, 'target', 'DROP');
		}
	}
	return u.commit(FW) && run('/etc/init.d/firewall reload').rc == 0 && run(HELPER + ' fw').rc == 0;
}

function save_settings(c, restore) {
	let u = cursor(), g = c.policy;
	u.load(CONFIG);
	for (let id, s in u.get_all(CONFIG))
		if (s['.type'] == 'profile' || (restore && s['.type'] == 'limit')) u['delete'](CONFIG, id);
	if (!u.get(CONFIG, 'settings')) u.set(CONFIG, 'settings', 'lan_device_guard');
	u.set(CONFIG, 'settings', 'auto', g.auto ? '1' : '0');
	u.set(CONFIG, 'settings', 'mode', g.mode);
	u.set(CONFIG, 'settings', 'down', '' + g.down);
	u.set(CONFIG, 'settings', 'up', '' + g.up);
	for (let h, p in c.profiles) put_profile(u, h, p);
	if (restore) {
		for (let h, l in c.limits) {
			let id = u.add(CONFIG, 'limit');
			u.set(CONFIG, id, 'mac', mac_colon(h));
			u.set(CONFIG, id, 'ip', l.ip);
			u.set(CONFIG, id, 'rate', '' + l.rate);
		}
	}
	if (!u.commit(CONFIG) || (restore && !restore_blocks(c))) return false;
	return reconcile(true).rc == 0;
}

function configure(args) {
	let before = settings(), c = settings(), data;
	try { data = json(args.data); } catch (e) { return { ok: false, message: 'Invalid JSON' }; }
	let restore = args.action == 'import';
	if (restore) c = data;
	else if (args.action == 'policy') c.policy = data;
	else if (args.action == 'profile' && norm_mac(args.mac)) c.profiles[norm_mac(args.mac)] = data;
	else return { ok: false, message: 'Invalid action' };
	if (!valid_settings(c)) return { ok: false, message: 'Invalid settings' };
	if (save_settings(c, restore)) return { ok: true };
	return { ok: false, message: save_settings(before, restore) ? 'Apply failed, previous settings restored' : 'Restore failed' };
}

function list() {
	let cfg = settings();
	let clients = read_clients();
	let limits = read_limits();
	let rules = firewall_rules();
	let drops = dropped_counters();
	let traffic = traffic_counters();
	let presence = read_presence();
	let blocked = {};
	let out = [];

	for (let r in rules)
		blocked[r.mac] = true;

	for (let h in keys(cfg.profiles))
		if (!clients[h]) clients[h] = {};
	for (let hex, c in clients) {
		let e = effective(cfg, hex);
		push(out, {
			profile: cfg.profiles[hex],
			effective: e,
			last_seen: presence[hex]?.last,
			duration: presence[hex]?.duration,
			mac: mac_colon(hex),
			ip: c.ip,
			hostname: c.hostname,
			blocked: !!blocked[hex],
			online: presence[hex]?.online,
			online_since: presence[hex]?.since,
			online_approx: presence[hex]?.approx,
			limit: (limits[hex] && limits[hex].rate) || 0,
			dropped: drops[hex] || 0,
			rx_bytes: traffic[hex]?.rx,
			tx_bytes: traffic[hex]?.tx
		});
	}

	return { clients: out };
}

function status() {
	let c = list().clients;
	let blocked = 0, limited = 0;

	for (let x in c) {
		if (x.blocked)
			blocked++;

		if (x.limit > 0)
			limited++;
	}

	let r = run('command -v tc');

	return {
		clients: length(c),
		blocked: blocked,
		limited: limited,
		tc_available: (r.rc == 0 && r.out != '')
	};
}

// Delete every conntrack entry whose source or destination is this IPv4, in
// both directions, so a freshly blocked device loses its established sessions
// (and any software/hardware flow-offload entry bound to them) at once instead
// of on the next packet. The prerouting MAC rule already covers IPv6 and all
// protocols at L2, so no IPv6 address lookup is needed here.
//
// The conntrack tool is detected first: if it is missing we must NOT fail the
// block. The prerouting drop already stops new flows; only established /
// flow-offloaded sessions may linger until their timeout, so that limitation is
// logged (never silent) and the block still returns success.
function clear_sessions(ip) {
	if (!is_ipv4(ip))
		return;

	let c = run('command -v conntrack 2>/dev/null');

	if (c.rc != 0 || c.out == '') {
		warn('lan-device-guard: conntrack not installed; established/flow-offloaded sessions may persist until timeout, new flows still blocked at prerouting\n');
		return;
	}

	run(HELPER + ' conntrack-clear ' + ip);
}

// (Re)build the proxy-bypass prerouting drop chain from the module's current
// UCI firewall rules. The helper flushes and re-adds every lan_device_guard_*
// rule as an L2/L3 drop at priority -190, so it is idempotent and also used by
// the init script on boot.
function sync_fw() {
	run(HELPER + ' fw');
}

function block(args) {
	let hex = norm_mac(args?.mac);
	let ip = args?.ip;

	if (!hex)
		return fail('block', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_mac', 'Invalid MAC address');

	if (!is_ipv4(ip))
		return fail('block', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_ip', 'Invalid IP address');

	let u = cursor();
	let mname = PREFIX + hex;
	let iname = PREFIX + hex + '_ipv4';
	let found_mac = false, found_ip = false;

	u.load(FW);

	for (let sname, s in u.get_all(FW)) {
		if (s['.type'] != 'rule')
			continue;

		if (s.name == mname)
			found_mac = true;

		if (s.name == iname)
			found_ip = true;
	}

	if (!found_mac) {
		let sn = u.add(FW, 'rule');

		u.set(FW, sn, 'name', mname);
		u.set(FW, sn, 'src', 'lan');
		u.set(FW, sn, 'src_mac', mac_colon(hex));
		u.set(FW, sn, 'dest', '*');
		u.set(FW, sn, 'target', 'DROP');
	}

	if (!found_ip) {
		let sn = u.add(FW, 'rule');

		u.set(FW, sn, 'name', iname);
		u.set(FW, sn, 'src', 'lan');
		u.set(FW, sn, 'src_ip', ip);
		u.set(FW, sn, 'dest', '*');
		u.set(FW, sn, 'target', 'DROP');
	}

	u.commit(FW);
	run('/etc/init.d/firewall reload');

	// Drop the device before the transparent proxy (TPROXY) can redirect it,
	// then tear down its existing sessions so the block takes effect at once.
	sync_fw();
	clear_sessions(ip);

	return { ok: true, blocked: true };
}

function unblock(args) {
	let hex = norm_mac(args?.mac);

	if (!hex)
		return fail('unblock', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_mac', 'Invalid MAC address');

	let u = cursor();
	let prefix = PREFIX + hex;
	let removed = false;

	u.load(FW);

	for (let sname, s in u.get_all(FW)) {
		if (s['.type'] != 'rule')
			continue;

		if (type(s.name) == 'string' && substr(s.name, 0, length(prefix)) == prefix) {
			u['delete'](FW, sname);
			removed = true;
		}
	}

	if (removed)
		u.commit(FW);

	run('/etc/init.d/firewall reload');
	sync_fw();

	return { ok: true, blocked: false };
}

function set_limit(args) {
	let hex = norm_mac(args?.mac);
	let rate = +args?.rate;

	if (!hex)
		return fail('set_limit', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_mac', 'Invalid MAC address');

	if (!(rate >= 0) || rate > 1000000 || rate % 1 != 0)
		return fail('set_limit', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_rate', 'Invalid rate limit');

	// An IP is required only to apply a limit; clearing (rate == 0) works
	// by MAC alone, so a device that lost its IP can still be un-limited.
	let ip = args?.ip;

	if (rate > 0 && !is_ipv4(ip))
		return fail('set_limit', UBUS_STATUS_INVALID_ARGUMENT, 'invalid_ip', 'Invalid IP address');

	let u = cursor();
	let target = null;

	u.load(CONFIG);

	for (let sname, s in u.get_all(CONFIG)) {
		if (s['.type'] == 'limit' && norm_mac(s.mac) == hex) {
			target = sname;
			break;
		}
	}

	if (rate == 0) {
		if (target != null)
			u['delete'](CONFIG, target);
	} else {
		if (target == null)
			target = u.add(CONFIG, 'limit');

		u.set(CONFIG, target, 'mac', mac_colon(hex));
		u.set(CONFIG, target, 'ip', ip);
		u.set(CONFIG, target, 'rate', '' + rate);
	}

	u.commit(CONFIG);

	let r = reconcile(true);

	if (r.rc != 0) {
		// /usr/libexec/lan-device-guard exits with a precise code so we can
		// name the missing piece instead of a bare 'tc failed'.
		if (r.rc == 1)
			return fail('set_limit', UBUS_STATUS_UNKNOWN_ERROR, 'no_lan_iface', 'Could not determine the LAN interface', r.out);

		if (r.rc == 2)
			return fail('set_limit', UBUS_STATUS_UNKNOWN_ERROR, 'tc_missing', 'tc binary not found or too minimal (install tc-full)', r.out);

		if (r.rc == 3)
			return fail('set_limit', UBUS_STATUS_UNKNOWN_ERROR, 'htb_missing', 'HTB qdisc unavailable in the kernel (install kmod-sched-core)', r.out);

		if (r.rc == 4)
			return fail('set_limit', UBUS_STATUS_UNKNOWN_ERROR, 'u32_missing', 'u32 filter unavailable in the kernel (install kmod-sched-core)', r.out);

		return fail('set_limit', UBUS_STATUS_UNKNOWN_ERROR, 'tc_failed', 'tc/HTB rate limit apply failed', r.out);
	}

	return { ok: true, limit: rate };
}

const methods = {
	settings: { call: function() { return settings(); } },
	reconcile: { call: function() { return reconcile(false); } },
	configure: {
		args: { action: 'string', mac: 'string', data: 'string' },
		call: function(request) { return configure(request.args); }
	},
	reset_traffic: {
		args: { mac: 'string' },
		call: function(request) { return reset_traffic(request.args); }
	},
	list: {
		call: function() {
			return list();
		}
	},

	status: {
		call: function() {
			return status();
		}
	},

	block: {
		args: { mac: 'string', ip: 'string' },
		call: function(request) {
			return block(request.args);
		}
	},

	unblock: {
		args: { mac: 'string' },
		call: function(request) {
			return unblock(request.args);
		}
	},

	set_limit: {
		args: { mac: 'string', ip: 'string', rate: 32 },
		call: function(request) {
			return set_limit(request.args);
		}
	}
};

return { 'luci.lan-traffic-guard': methods };
