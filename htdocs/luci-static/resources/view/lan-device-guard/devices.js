'use strict';
'require view';
'require dom';
'require rpc';
'require ui';
'require poll';

var callList = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'list',
	expect: { clients: [] }
});

var callStatus = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'status'
});

var callBlock = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'block',
	params: [ 'mac', 'ip' ]
});

var callUnblock = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'unblock',
	params: [ 'mac' ]
});

var callResetTraffic = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'reset_traffic',
	params: [ 'mac' ]
});

var callSetLimit = rpc.declare({
	object: 'luci.lan-traffic-guard',
	method: 'set_limit',
	params: [ 'mac', 'ip', 'rate' ]
});

// Preset rates in kbit/s, shown as a native <select>. The label is derived by
// formatRate() so it stays i18n-clean (e.g. "No limit", "64 kbit/s", "1 Mbit/s").
var RATES = [ 0, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384 ];

// All styling is confined to this view. Inherit the active LuCI theme.
var CSS = `
#ltg{container-type:inline-size;font-size:14px;line-height:1.45;font-variant-numeric:tabular-nums;--line:color-mix(in srgb,currentColor 16%,transparent);--wash:color-mix(in srgb,currentColor 4%,transparent);--accent:#2273db;--green:#108058;--red:#c13349;--gold:#a15b00}
#ltg.ltg-dark{--accent:#77b7ff;--green:#58d7aa;--red:#ff8995;--gold:#ffc16d}
#ltg *{box-sizing:border-box}
#ltg .ltg-top,#ltg .ltg-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
#ltg .ltg-top{margin:6px 0 20px}
#ltg .ltg-title{font-size:23px;font-weight:650;letter-spacing:-.5px}
#ltg .ltg-donate{font-size:13px;color:var(--accent);text-decoration:none}
#ltg .ltg-donate:hover{text-decoration:underline}
#ltg .ltg-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:20px}
#ltg .ltg-stat{display:grid;grid-template-columns:1fr auto;align-items:center;gap:2px 6px;border:1px solid var(--line);border-radius:14px;background:var(--wash);padding:16px 18px;--tone:var(--accent)}
#ltg .ltg-stat:nth-child(2){--tone:var(--green)}
#ltg .ltg-stat:nth-child(3){--tone:var(--gold)}
#ltg .ltg-stat:nth-child(4){--tone:var(--red)}
#ltg .ltg-stat strong{font-size:27px;line-height:1.15;font-weight:650;grid-row:2}
#ltg .ltg-stat span,#ltg small{font-size:12px;opacity:.78}
#ltg .ltg-stat i{grid-column:2;grid-row:1/3;display:grid;place-items:center;width:42px;height:42px;border-radius:13px;background:color-mix(in srgb,var(--tone) 13%,transparent);color:var(--tone)}
#ltg .ltg-stat i:before{content:"";width:23px;height:23px;background:currentColor;mask:var(--icon) center/contain no-repeat}
#ltg .ltg-panel{border:1px solid var(--line);border-radius:14px;overflow:hidden}
#ltg .ltg-head{padding:16px 18px;font-size:16px;font-weight:600}
#ltg .ltg-head small{font-weight:400}
#ltg table#lan-guard-table{border:0;border-collapse:collapse;table-layout:fixed;margin:0;width:100%;color:inherit;background:transparent}
#ltg #lan-guard-table tr{background:transparent}
#ltg #lan-guard-table th,#ltg #lan-guard-table td{border:0;border-top:1px solid var(--line);text-align:left;padding:16px 12px;vertical-align:middle;background:transparent;color:inherit;overflow-wrap:anywhere;font-size:13px;line-height:1.55}
#ltg #lan-guard-table th{background:var(--wash);font-size:12px;padding:10px 12px;font-weight:600}
#ltg #lan-guard-table :is(th,td):first-child{padding-left:18px}
#ltg th:nth-child(1){width:21%}
#ltg th:nth-child(2){width:17%}
#ltg th:nth-child(3){width:21%}
#ltg th:nth-child(4){width:26%}
#ltg tbody tr:hover{background:var(--wash)!important}
#ltg .ltg-host{font-size:14px;display:block;margin-bottom:3px}
#ltg small{display:block}
#ltg .ltg-online{color:var(--green);font-weight:600}
#ltg .ltg-online:before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 0 3px color-mix(in srgb,currentColor 13%,transparent);margin:0 8px 1px 3px}
#ltg .ltg-state{display:inline-block;font-size:12px;margin-top:5px}
#ltg .ltg-limited{color:var(--gold)}
#ltg .ltg-blocked{color:var(--red)}
#ltg .ltg-rx:before,#ltg .ltg-tx:before{font-weight:bold;font-size:15px;margin-right:5px}
#ltg .ltg-rx:before{content:"↓";color:var(--green)}
#ltg .ltg-tx:before{content:"↑";color:var(--accent)}
#ltg button.cbi-button,#ltg select.cbi-input-select{appearance:auto;box-shadow:none;text-shadow:none;min-width:0;width:auto;max-width:100%;margin:0;padding:7px 10px;height:auto;line-height:1.4;font-size:13px;color:inherit;background:transparent;border:1px solid var(--line);border-radius:8px;cursor:pointer;white-space:normal}
#ltg .lan-guard-rate{display:flex;flex-wrap:wrap;gap:7px;align-items:center}
#ltg .lan-guard-rate select{flex:1 1 134px;padding-inline:5px}
#ltg.ltg-dark select{color-scheme:dark}
#ltg .lan-guard-rate strong{flex-basis:100%;font-size:12px;font-weight:400;opacity:.8}
#ltg button.cbi-button{color:var(--accent);border-color:color-mix(in srgb,currentColor 35%,transparent);font-weight:500}
#ltg button.cbi-button-remove{color:var(--red)}
#ltg button.cbi-button-positive{color:var(--green)}
#ltg button.ltg-clear{border:none;padding:2px 0;font-size:12px}
#ltg button:hover:not(:disabled){background:color-mix(in srgb,currentColor 10%,transparent)}
#ltg button:disabled{opacity:.5;cursor:default}
#ltg :is(button,select,a):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.ltg-footer.cbi-page-actions{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;padding:16px 0;border:0;background:transparent}
.ltg-footer.cbi-page-actions button{margin:0;border-radius:8px;white-space:normal;background:transparent;color:inherit;border:1px solid color-mix(in srgb,currentColor 30%,transparent);box-shadow:none;text-shadow:none;padding:9px 14px;cursor:pointer}
.ltg-footer.cbi-page-actions button.cbi-button-apply{background:#2066c8;color:white;border:1px solid #2066c8}
.ltg-footer.cbi-page-actions button:hover{filter:brightness(1.15)}
@media(max-width:600px){.ltg-footer.cbi-page-actions button{flex:1;min-height:42px}.ltg-footer.cbi-page-actions button:first-child{flex-basis:100%}}
@container(max-width:980px){
#ltg .ltg-stats{grid-template-columns:repeat(2,1fr)}
#ltg #lan-guard-table,#ltg tbody{display:block}
#ltg thead{display:none}
#ltg #lan-guard-table tbody tr{display:grid;grid-template-columns:1fr 1fr;border-top:1px solid var(--line);padding:16px;gap:15px}
#ltg #lan-guard-table tbody tr td{display:block;padding:0;border:none;min-width:0;width:auto}
#ltg #lan-guard-table tbody tr td:first-child{padding-left:0}
#ltg td:nth-child(2){text-align:right!important}
#ltg td:nth-child(3):before,#ltg td:nth-child(4):before{content:attr(data-title);display:block;font-weight:600;margin-bottom:5px}
#ltg td:last-child{grid-column:1/-1}
#ltg td:last-child button{width:100%}
}
@container(max-width:560px){
#ltg .ltg-stat{padding:12px;grid-template-columns:1fr;position:relative}
#ltg .ltg-stat i{position:absolute;bottom:9px;right:9px;width:30px;height:30px;border-radius:9px}
#ltg .ltg-stat i:before{width:18px;height:18px}
#ltg .ltg-stats{gap:8px}
#ltg .ltg-head{gap:3px;padding:12px 16px}
#ltg td:nth-child(3),#ltg td:nth-child(4){grid-column:1/-1}
#ltg button.cbi-button,#ltg select.cbi-input-select{min-height:40px}
#ltg .ltg-title{font-size:20px}
}
`;

function summaryCounts(list) {
	return [list.length, list.filter(function(c){return c.online;}).length,
		list.filter(function(c){return c.limit > 0;}).length,
		list.filter(function(c){return c.blocked;}).length];
}

function summaryCard(label, count, path) {
	var icon = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="black" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
	return E('div', { 'class': 'ltg-stat' }, [
		E('strong', {}, String(count)), E('span', {}, label),
		E('i', { 'aria-hidden': 'true', 'style': '--icon:url("data:image/svg+xml,' + encodeURIComponent(icon) + '")' })
	]);
}

function formatRate(rate) {
	if (!rate || rate <= 0)
		return _('No limit');

	if (rate < 1024 || rate % 1024 !== 0)
		return '%d %s'.format(rate, _('kbit/s'));

	return '%d %s'.format(rate / 1024, _('Mbit/s'));
}

function unwrapClients(value) {
	if (Array.isArray(value))
		return value;

	if (value && Array.isArray(value.clients))
		return value.clients;

	if (value && value.result && Array.isArray(value.result.clients))
		return value.result.clients;

	return [];
}

function unwrapStatus(value) {
	if (value && value.tc_available !== undefined)
		return value;

	if (value && value.result && value.result.tc_available !== undefined)
		return value.result;

	return {};
}

function exactRate(rate) {
	rate = Number(rate);
	return Number.isFinite(rate) && rate >= 0 && rate <= 1000000 && Math.floor(rate) === rate ? rate : 0;
}

function formatBytes(bytes) {
	if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0)
		return '—';
	var units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	var i = 0;
	while (bytes >= 1024 && i < units.length - 1) {
		bytes /= 1024;
		i++;
	}
	return (i ? bytes.toFixed(2) : String(bytes)) + ' ' + _(units[i]);
}

function connectionBadge(client) {
	if (client.online == null)
		return E('small', {}, _('Status unknown'));
	if (!client.online)
		return E('small', {}, _('Offline'));
	var nodes = [ E('span', { 'class': 'ltg-online' }, _('Online')) ];
	if (client.online_since > 0) {
		var date = new Date(client.online_since * 1000);
		var stamp = date.toLocaleString(undefined, {
			day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
		});
		nodes.push(E('small', { 'style': 'display:block',
			'title': client.online_approx ? _('First observed activity') : _('Wi-Fi connection time')
		}, (client.online_approx ? '≈ ' : '') + stamp));
	}
	return E('div', {}, nodes);
}

function statusBadge(client) {
	if (client.blocked)
		return E('span', { 'class': 'ltg-state ltg-blocked' }, _('Blocked'));

	if (client.limit > 0)
		return E('span', { 'class': 'ltg-state ltg-limited' }, _('Rate limited'));

	return E('span', { 'class': 'ltg-state' }, _('Allowed'));
}

return view.extend({
	load: function() {
		return Promise.all([ callList(), callStatus() ]);
	},

	render: function(data) {
		var self = this;

		this.tcAvailable = !!unwrapStatus(data[1]).tc_available;
		this.statusData = unwrapStatus(data[1]);
		this.pendingLimits = Object.create(null);
		this.saving = false;
		this.rows = {};
		this.focused = false;

		this.tableBody = E('tbody', {});
		this.style = E('style', {}, CSS);

		var list = unwrapClients(data[0]);
		var counts = summaryCounts(list);
		var stats = this.stats = E('div', { 'class': 'ltg-stats' }, [
			summaryCard(_('Devices'), counts[0], 'M3 4h18v13H3z M8 21h8 M12 17v4'),
			summaryCard(_('Online'), counts[1], 'M2 8q10-9 20 0 M5 12q7-6 14 0 M8 16q4-4 8 0 M12 20h.1'),
			summaryCard(_('Rate limited'), counts[2], 'M3 18a10 10 0 1 1 18 0H3z M12 14l5-6 M5 12h1 M12 5v1'),
			summaryCard(_('Blocked devices'), counts[3], 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M5 5l14 14')
		]);
		var headers = [_('Device'), _('Status'), _('Traffic since reboot'), _('Rate limit'), _('Access')];
		var table = E('table', { 'id': 'lan-guard-table' }, [
			E('thead', {}, E('tr', {}, headers.map(function(h){ return E('th', {scope:'col'}, h); }))),
			this.tableBody
		]);
		this.renderRows(list);
		poll.add(function() { return self.refresh(); }, 5);
		var dark = false;
		if (typeof document !== 'undefined') {
			var rgb = getComputedStyle(document.getElementById('view') || document.body).color.match(/[0-9]+/g);
			dark = rgb && (+rgb[0] + +rgb[1] + +rgb[2]) > 420;
		}
		return E('div', { id:'ltg', 'class': dark ? 'ltg-dark' : '' }, [
			this.style,
			E('div', { 'class':'ltg-top' }, [
				E('div', { 'class':'ltg-title', role:'heading', 'aria-level':'2' }, _('LAN Device Guard')),
				E('a', { 'class':'ltg-donate', href:'https://donate.zks95.ugnss.ru/donate', target:'_blank', rel:'noopener noreferrer', title:_('Support original author') }, '♡ ' + _('Thank you') + ' · ' + _('Support original author') + ' ↗')
			]),
			stats,
			E('div', { 'class':'ltg-panel' }, [
				E('div', { 'class':'ltg-head' }, [E('span', {}, _('Device list')), E('small', {}, _('Newest connections first'))]),
				table
			])
		]);
	},

	// These controls use the guard's immediate commit/apply RPC, not LuCI's
	// global UCI apply (which could apply unrelated pending router changes).
	handleSaveApply: function() {
		return this.handleSave();
	},

	handleSave: function() {
		var self = this;
		if (this.saving)
			return Promise.resolve(false);

		var changes = Object.keys(this.pendingLimits).map(function(mac) {
			return { mac: mac, rate: self.pendingLimits[mac] };
		});
		if (!changes.length) {
			ui.addNotification(null, E('p', _('No pending limit changes.')), 'info');
			return Promise.resolve(true);
		}
		this.focused = false;
		this.saving = true;
		var ok = true;

		return changes.reduce(function(chain, change) {
			return chain.then(function() {
				var entry = self.rows[change.mac];
				if (!entry) {
					self.notifyError(_('Device is no longer online.') + ' ' + change.mac);
					ok = false;
					return;
				}
				return self.commitLimit(entry.client, change.rate).then(function(success) {
					if (!success) ok = false;
				});
			});
		}, Promise.resolve()).finally(function() {
			self.saving = false;
			self.focused = false;
		}).then(function() {
			return self.refresh().then(function() {
				if (ok)
					ui.addNotification(null, E('p', _('Limits saved and applied.')), 'info');
				return ok;
			});
		});
	},

	handleReset: function() {
		if (this.saving)
			return Promise.resolve(false);
		this.pendingLimits = Object.create(null);
		this.focused = false;
		this.renderRows(Object.keys(this.rows).map(function(mac) {
			return this.rows[mac].client;
		}, this));
		return this.refresh();
	},

	// No unchecked global UCI apply: both save actions intentionally commit
	// and apply guard limits only. Reset discards unsaved selections.
	addFooter: function() {
		var readonly = !L.hasViewPermission();
		return E('div', { 'class': 'cbi-page-actions ltg-footer' }, [
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-apply important',
				'disabled': readonly || null, 'click': ui.createHandlerFn(this, 'handleSaveApply') }, _('Save & Apply')),
			' ',
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-save',
				'disabled': readonly || null, 'click': ui.createHandlerFn(this, 'handleSave') }, _('Save')),
			' ',
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-reset',
				'disabled': readonly || null, 'click': ui.createHandlerFn(this, 'handleReset') }, _('Reset'))
		]);
	},

	refresh: function() {
		var self = this;
		if (this.saving)
			return Promise.resolve();

		return callList().then(function(clients) {
			if (self.saving) return;
			var list = unwrapClients(clients);
			self.renderRows(list);
			if (self.stats && self.stats.children) {
				var counts = summaryCounts(list);
				counts.forEach(function(n, i) { self.stats.children[i].children[0].textContent = String(n); });
			}
		}).catch(function(err) {
			ui.addNotification(null, E('p', [ _('Failed to load devices.'), ' ', String(err.message || err) ]));
		});
	},

	refreshOne: function(mac) {
		var self = this;

		return callList().then(function(value) {
			var clients = unwrapClients(value);
			var found = null;

			for (var i = 0; i < clients.length; i++)
				if (clients[i].mac === mac) {
					found = clients[i];
					break;
				}

			if (found)
				self.updateRow(found);
		}).catch(function(err) {
			ui.addNotification(null, E('p', [ _('Failed to load devices.'), ' ', String(err.message || err) ]));
		});
	},

	updateRow: function(client) {
		var key = client && client.mac;
		var entry = key && this.rows && this.rows[key];

		if (!entry)
			return;

		var next = this.renderRow(client);
		var prev = entry.tr;

		if (prev.parentNode)
			prev.parentNode.replaceChild(next, prev);

		this.rows[key] = { tr: next, client: client };
	},

	renderRows: function(clients) {
		var self = this;

		if (this.focused)
			return;

		clients = Array.isArray(clients) ? clients.slice() : [];
		clients.sort(function(a, b) {
			if (!!a.online !== !!b.online) return a.online ? -1 : 1;
			if (a.online && a.online_since !== b.online_since)
				return (b.online_since || 0) - (a.online_since || 0);
			return String(a.mac || '').localeCompare(String(b.mac || ''));
		});
		this.rows = {};

		var rows = clients.map(function(c) {
			var tr = self.renderRow(c);

			self.rows[c.mac] = { tr: tr, client: c };
			return tr;
		});

		if (rows.length === 0)
			rows = [ E('tr', { 'class': 'tr placeholder' },
				E('td', { 'class': 'td', 'colspan': 5 },
					E('em', {}, _('There are no LAN clients right now.')))) ];

		dom.content(this.tableBody, rows);
	},

	renderRow: function(client) {
		var self = this;
		client = client || {};
		var host = client.hostname || client.ip || client.mac || '—';
		var identity = [E('strong', { 'class':'ltg-host' }, host)];
		if (client.ip && client.ip !== host)
			identity.push(E('div', {}, client.ip));
		if (client.mac && client.mac !== host)
			identity.push(E('small', {title:_('MAC address')}, client.mac));

		return E('tr', {}, [
			E('td', {}, identity),
			E('td', {}, [connectionBadge(client), statusBadge(client)]),
			E('td', { 'data-title': _('Traffic since reboot') }, self.renderTraffic(client)),
			E('td', { 'data-title': _('Rate limit') }, self.renderRate(client)),
			E('td', {}, [self.renderAction(client), E('small', {}, _('Dropped packets') + ': ' + (client.dropped || 0))])
		]);
	},

	renderTraffic: function(client) {
		var self = this;
		var reset = E('button', {
			'type': 'button', 'class': 'cbi-button ltg-clear',
			'click': function() {
				reset.disabled = true;
				return callResetTraffic(client.mac).then(function(res) {
					if (res && res.ok) return self.refreshOne(client.mac);
					self.notifyError(res);
				}).catch(function(err) { self.notifyError(err); })
				.finally(function() { reset.disabled = false; });
			}
		}, _('Reset traffic'));
		reset.disabled = typeof client.rx_bytes !== 'number' || typeof client.tx_bytes !== 'number';
		return E('div', {}, [
			E('div', {'class':'ltg-rx'}, _('Received') + ': ' + formatBytes(client.rx_bytes)),
			E('div', {'class':'ltg-tx'}, _('Sent') + ': ' + formatBytes(client.tx_bytes)),
			reset
		]);
	},

	renderRate: function(client) {
		var self = this;
		var mac = client.mac;
		var value = this.selectValue(client);
		var rates = RATES.slice();
		if (rates.indexOf(value) < 0) rates.push(value);

		var select = E('select', {
			'class': 'cbi-input-select',
			'aria-label': _('Rate limit'),
			'focus': function() { self.focused = true; },
			'blur': function() { self.focused = false; },
			'change': function(ev) {
				if (self.saving) {
					ev.target.value = String(self.selectValue(client));
					return;
				}
				if (mac) {
					var rate = +ev.target.value;
					if (rate === exactRate(client.limit))
						delete self.pendingLimits[mac];
					else
						self.pendingLimits[mac] = rate;
				}
			}
		}, rates.map(function(rate) {
			return E('option', { 'value': String(rate) }, formatRate(rate));
		}));
		// Boolean attributes must not be set to false: presence means true in HTML.
		select.value = String(value);

		var apply = E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-apply',
			'click': function() { self.applyLimit(client, +select.value); }
		}, _('Apply'));

		return E('div', { 'class': 'lan-guard-rate' }, [ select, apply,
			E('strong', { 'style': 'grid-column:1/-1' }, _('Configured limit') + ': ' + formatRate(exactRate(client.limit))) ]);
	},

	selectValue: function(client) {
		if (client && client.mac && this.pendingLimits && this.pendingLimits[client.mac] !== undefined)
			return this.pendingLimits[client.mac];

		return exactRate(client.limit);
	},

	renderAction: function(client) {
		var self = this;

		if (client.blocked)
			return E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-positive',
				'click': function() { self.handleUnblock(client); }
			}, _('Unblock'));

		return E('button', {
			'type': 'button',
			'class': 'cbi-button cbi-button-remove',
			'click': function() { self.handleBlock(client); }
		}, _('Block'));
	},

	handleBlock: function(client) {
		var self = this;

		if (!client || !client.mac || !client.ip) {
			this.notifyError({ error: 'missing_device_address' });
			return Promise.resolve();
		}

		return callBlock(client.mac, client.ip).then(function(res) {
			if (res && res.ok) {
				client.blocked = true;
				self.updateRow(client);
				self.refreshOne(client.mac);
			}
			else
				self.notifyError(res);
		}).catch(function(err) {
			self.notifyError(err);
		});
	},

	handleUnblock: function(client) {
		var self = this;

		return callUnblock(client.mac).then(function(res) {
			if (res && res.ok) {
				client.blocked = false;
				self.updateRow(client);
				self.refreshOne(client.mac);
			}
			else
				self.notifyError(res);
		}).catch(function(err) {
			self.notifyError(err);
		});
	},

	applyLimit: function(client, rate) {
		var self = this;
		if (this.saving)
			return Promise.resolve(false);
		this.saving = true;
		return this.commitLimit(client, rate).finally(function() {
			self.saving = false;
		});
	},

	commitLimit: function(client, rate) {
		var self = this;

		if (rate > 0 && !client.ip) {
			ui.addNotification(null, E('p', _('No IP address for this device.')));
			return Promise.resolve(false);
		}

		return callSetLimit(client.mac, client.ip, rate).then(function(res) {
			if (res && res.ok) {
				if (client.mac)
					delete self.pendingLimits[client.mac];

				client.limit = rate;
				self.updateRow(client);

				return self.refreshOne(client.mac).then(function() { return true; });
			}

			self.notifyError(res);
			return false;
		}).catch(function(err) {
			self.notifyError(err);
			return false;
		});
	},

	notifyError: function(res) {
		var detail = _('Operation failed.');

		if (res && typeof res === 'object' && (res.error || res.message)) {
			var text = res.error || '';

			if (res.message && res.message !== res.error)
				text += (text ? ': ' : '') + res.message;

			if (res.detail)
				text += ' — ' + String(res.detail);

			if (text)
				detail += ' (' + text + ')';
		} else if (res && (res.message || res.error)) {
			detail += ' (' + String(res.message || res.error) + ')';
		} else if (res !== undefined && res !== null) {
			detail += ' (' + String(res) + ')';
		}

		ui.addNotification(null, E('p', detail));
	}
});
