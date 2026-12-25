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

/*
 * Layout-only rules. No hard-coded colours, so every LuCI theme (bootstrap
 * light/dark, outline, vantage) keeps its own palette and spacing. The table
 * itself uses the standard ".table/.tr/.td/.th" contract with data-title
 * labels, so LuCI's own responsive CSS turns each row into a stacked card at
 * mobile width; only the rate-limit zone needs a tiny flex rule to keep the
 * native <select> and Apply button on one tidy line.
 */
var CSS =
	'.lan-guard-dashboard{display:grid;grid-template-columns:repeat(4,minmax(8em,1fr));gap:.6em;margin:0 0 1em}' +
	'.lan-guard-stat{padding:.7em .9em;border:1px solid var(--border-color,#444);border-radius:.35em;background:var(--background-color,#222);text-align:center}' +
	'.lan-guard-stat strong{display:block;font-size:1.25em;line-height:1.2}' +
	'.lan-guard-stat:nth-child(1) strong{color:var(--primary-color,#3aa3e3)}' +
	'.lan-guard-stat:nth-child(2) strong{color:var(--error-color,#e66)}' +
	'.lan-guard-stat:nth-child(3) strong{color:var(--warning-color,#e6b84d)}' +
	'.lan-guard-donate{color:inherit;text-decoration:none}' +
	'.lan-guard-donate strong{color:var(--primary-color,#3aa3e3)}' +
	'.lan-guard-donate strong{font-size:1em}' +
	'.lan-guard-stat span{display:block;margin-top:.2em;opacity:.75;font-size:.85em}' +
	'#lan-guard-table{width:100%;table-layout:auto}' +
	'#lan-guard-table .lan-guard-num{text-align:center}' +
	'#lan-guard-table .td.lan-guard-rate-cell{min-width:13em}' +
	'#lan-guard-table .td.lan-guard-rate-cell{padding-right:0}' +
	'#lan-guard-table td.cbi-section-actions{padding-left:0;position:relative;z-index:1}' +
	'#lan-guard-table td.cbi-section-actions{white-space:nowrap}' +
	'#lan-guard-table th,#lan-guard-table td{padding:.55em .7em;vertical-align:middle}' +
	'.lan-guard-rate{display:grid;grid-template-columns:6em 7em;align-items:center;gap:.3em}' +
	'.lan-guard-rate select{width:auto;min-width:6em}' +
	'.lan-guard-rate .cbi-button{width:auto;min-width:7em;text-align:center}' +
	'@media(max-width:900px){' +
	'.lan-guard-dashboard{grid-template-columns:repeat(2,minmax(8em,1fr))}' +
	'#lan-guard-table .td.lan-guard-rate-cell{min-width:13em}' +
	'.lan-guard-rate{display:flex;flex-wrap:wrap}' +
	'.lan-guard-rate select{flex:1 1 100%}' +
	'.lan-guard-rate .cbi-button{flex:0 1 auto}' +
	'}' +
	'@media(max-width:600px){' +
	'#lan-guard-table .td.lan-guard-rate-cell{min-width:0;flex-basis:100%}' +
	'#lan-guard-table td.cbi-section-actions{transform:none;padding:0 .7em .7em;white-space:normal}' +
	'#lan-guard-table td.cbi-section-actions .cbi-button{margin:.25em .5em .25em 0}' +
	'}';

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
	var nodes = [ E('span', { 'class': 'label success' }, _('Online')) ];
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
		return E('span', { 'class': 'label warning' }, _('Blocked'));

	if (client.limit > 0)
		return E('span', { 'class': 'label warning' }, _('Rate limited'));

	return E('span', { 'class': 'label success' }, _('Allowed'));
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

		var table = E('table', { 'class': 'table cbi-section-table', 'id': 'lan-guard-table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th', 'data-title': _('Hostname') }, _('Hostname')),
				E('th', { 'class': 'th', 'data-title': _('IP address') }, _('IP address')),
				E('th', { 'class': 'th', 'data-title': _('MAC address') }, _('MAC address')),
				E('th', { 'class': 'th', 'data-title': _('Status') }, _('Status')),
				E('th', { 'class': 'th lan-guard-num', 'data-title': _('Packets') }, _('Packets')),
				E('th', { 'class': 'th', 'data-title': _('Traffic since reboot') }, _('Traffic since reboot')),
				E('th', { 'class': 'th', 'data-title': _('Rate limit') }, _('Rate limit')),
				E('th', { 'class': 'th cbi-section-actions' })
			]),
			this.tableBody
		]);

		this.renderRows(unwrapClients(data[0]));

		poll.add(function() { return self.refresh(); }, 5);

		var stats = this.stats = E('div', { 'class': 'lan-guard-dashboard' }, [
			E('div', { 'class': 'lan-guard-stat' }, [ E('strong', {}, String(this.statusData.clients || 0)), E('span', {}, _('Devices')) ]),
			E('div', { 'class': 'lan-guard-stat' }, [ E('strong', {}, String(this.statusData.blocked || 0)), E('span', {}, _('Blocked')) ]),
			E('div', { 'class': 'lan-guard-stat' }, [ E('strong', {}, String(this.statusData.limited || 0)), E('span', {}, _('Rate limited')) ]),
			E('a', { 'class': 'lan-guard-stat lan-guard-donate', 'href': 'https://donate.zks95.ugnss.ru/donate', 'target': '_blank', 'rel': 'noopener noreferrer' }, [ E('strong', {}, _('Thank you')), E('span', {}, _('Support original author')) ])
		]);

		return E([], [
			this.style,
			stats,
			table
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
		return E('div', { 'class': 'cbi-page-actions' }, [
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
				var counts = [list.length, list.filter(function(c) { return c.blocked; }).length, list.filter(function(c) { return c.limit > 0; }).length];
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
				E('td', { 'class': 'td', 'colspan': 8 },
					E('em', {}, _('There are no LAN clients right now.')))) ];

		dom.content(this.tableBody, rows);
	},

	renderRow: function(client) {
		var self = this;
		client = client || {};
		var host = client.hostname || client.ip || client.mac;

		return E('tr', { 'class': 'tr' }, [
			E('td', { 'class': 'td', 'data-title': _('Hostname') }, host),
			E('td', { 'class': 'td', 'data-title': _('IP address') }, client.ip || E('em', _('No IP address for this device.'))),
			E('td', { 'class': 'td', 'data-title': _('MAC address') }, E('code', client.mac || '-')),
			E('td', { 'class': 'td', 'data-title': _('Status') }, [ connectionBadge(client), statusBadge(client) ]),
			E('td', { 'class': 'td lan-guard-num', 'data-title': _('Packets') }, String(client.dropped || 0)),
			E('td', { 'class': 'td', 'data-title': _('Traffic since reboot') }, self.renderTraffic(client)),
			E('td', { 'class': 'td lan-guard-rate-cell', 'data-title': _('Rate limit') }, self.renderRate(client)),
			E('td', { 'class': 'td cbi-section-actions' }, self.renderAction(client))
		]);
	},

	renderTraffic: function(client) {
		var self = this;
		var reset = E('button', {
			'type': 'button', 'class': 'cbi-button',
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
			E('div', {}, _('Received') + ': ' + formatBytes(client.rx_bytes)),
			E('div', {}, _('Sent') + ': ' + formatBytes(client.tx_bytes)),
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
