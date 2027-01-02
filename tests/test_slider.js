'use strict';

/*
 * DOM/assert test for the LAN Device Guard rate-limit <select>.
 *
 * Runs the real devices.js view module against a tiny in-memory DOM and a
 * stubbed rpc/ui/poll layer. It proves the select interaction contract:
 *
 *   - the rate control is a native <select> with the standard cbi-input-select
 *     class (click AND keyboard operable by construction),
 *   - changing the selection is silent (no set_limit until Apply),
 *   - Apply sends EXACTLY ONE set_limit with the rate as a NUMBER (int32),
 *   - "No limit" maps to rate 0,
 *   - background polling never resets an unsaved selection (pendingLimits),
 *   - a successful apply refreshes only that device's row and shows the value,
 *   - errors surface the precise backend code + human-readable text,
 *   - the Apply control stays a real button.
 *
 * Run with: node tests/test_slider.js
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('node:fs');
var path = require('node:path');

var DEVICES_JS = path.join(
	__dirname, '..', 'htdocs', 'luci-static', 'resources',
	'view', 'lan-device-guard', 'devices.js'
);

// Preset rates must mirror RATES in devices.js (not exported by the module).
var RATES = [ 0, 64, 128, 256, 512, 1000, 1024, 2000, 2048, 4096, 5000, 8192, 10000, 16384, 20000, 50000, 100000 ];

function optionText(rate) {
	if (!rate || rate <= 0)
		return 'No limit';
	if (rate % 1000 !== 0)
		return rate + ' kbit/s';
	return (rate / 1000) + ' Mbit/s';
}

/* ---- tiny DOM ------------------------------------------------------------ */

function makeText(s) {
	return { nodeName: '#text', textContent: String(s), children: [], parentNode: null };
}

function textOf(node) {
	if (node.nodeName === '#text')
		return node.textContent;
	return node.children.map(textOf).join('');
}

function makeNode(tag) {
	if (Array.isArray(tag))
		tag = 'fragment';

	var el = {
		nodeName: String(tag).toUpperCase(),
		tagName: String(tag).toUpperCase(),
		attributes: {},
		className: '',
		children: [],
		parentNode: null,
		value: '',
		disabled: false,
		readOnly: false,
		selected: false,
		listeners: {},
		setAttribute: function(name, value) {
			this.attributes[name] = String(value);
			if (name === 'value')
				this.value = String(value);
			else if (name === 'disabled')
				this.disabled = true;
			else if (name === 'readonly')
				this.readOnly = true;
			else if (name === 'selected')
				this.selected = true;
		},
		getAttribute: function(name) { return this.attributes[name]; },
		appendChild: function(child) {
			if (child == null)
				return null;
			if (child.parentNode)
				child.parentNode.removeChild(child);
			child.parentNode = this;
			this.children.push(child);
			return child;
		},
		removeChild: function(child) {
			var i = this.children.indexOf(child);
			if (i >= 0) {
				this.children.splice(i, 1);
				child.parentNode = null;
			}
			return child;
		},
		replaceChild: function(next, prev) {
			var i = this.children.indexOf(prev);
			if (i >= 0) {
				if (next.parentNode)
					next.parentNode.removeChild(next);
				this.children[i] = next;
				next.parentNode = this;
				prev.parentNode = null;
			}
			return prev;
		},
		addEventListener: function(type, fn) {
			(this.listeners[type] = this.listeners[type] || []).push(fn);
		},
		dispatchEvent: function(ev) {
			ev = Object.assign({}, ev);
			if (ev.target === undefined)
				ev.target = this;
			ev.currentTarget = this;
			var fns = (this.listeners[ev.type] || []).slice();
			for (var i = 0; i < fns.length; i++)
				fns[i](ev);
			return !ev.defaultPrevented;
		},
		fire: function(type, props) {
			return this.dispatchEvent(Object.assign({ type: type }, props));
		},
		click: function() { return this.dispatchEvent({ type: 'click' }); }
	};

	Object.defineProperty(el, 'textContent', {
		configurable: true,
		enumerable: false,
		get: function() { return el.children.map(textOf).join(''); },
		set: function(v) {
			el.children = [];
			var t = makeText(String(v));
			t.parentNode = el;
			el.children.push(t);
		}
	});

	return el;
}

function appendChildValue(el, c) {
	if (c === null || c === undefined || c === false)
		return;
	if (typeof c === 'string' || typeof c === 'number')
		el.appendChild(makeText(c));
	else if (Array.isArray(c))
		c.forEach(function(x) { appendChildValue(el, x); });
	else
		el.appendChild(c);
}

function E(tag, attrs) {
	var el = makeNode(tag);

	// LuCI's E accepts a second argument that is either an attrs object,
	// or (as shorthand) a single child / child array / text.
	if (attrs && typeof attrs === 'object' && !Array.isArray(attrs)) {
		for (var key in attrs) {
			if (!Object.prototype.hasOwnProperty.call(attrs, key))
				continue;
			var v = attrs[key];
			if (v === null || v === undefined || v === false)
				continue;
			if (typeof v === 'function')
				el.addEventListener(key, v);
			else if (key === 'class')
				el.className = v;
			else
				el.setAttribute(key, v);
		}
	} else if (attrs !== undefined && attrs !== null && attrs !== false) {
		appendChildValue(el, attrs);
	}

	for (var i = 2; i < arguments.length; i++)
		appendChildValue(el, arguments[i]);

	return el;
}

/* ---- LuCI runtime shims -------------------------------------------------- */

if (typeof String.prototype.format !== 'function') {
	String.prototype.format = function() {
		var args = Array.prototype.slice.call(arguments);
		return this.replace(/%[ds]/g, function() {
			var v = args.shift();
			return v === undefined ? '' : String(v);
		});
	};
}

function buildView() {
	var state = {
		clients: [],
		setLimitCalls: [],
		resetCalls: [],
		setLimitError: null,
		notifications: []
	};

	function fakeRpc(method, args) {
		if (method === 'set_limit') {
			state.setLimitCalls.push(args);
			if (state.setLimitError)
				return Promise.resolve(state.setLimitError);
			var mac = args[0];
			var rate = parseInt(args[2], 10);
			var c = state.clients.filter(function(x) { return x.mac === mac; })[0];
			if (c)
				c.limit = rate;
			return Promise.resolve({ ok: true });
		}
		if (method === 'reset_traffic') {
			state.resetCalls.push(args[0]);
			var c = state.clients.find(function(x){return x.mac === args[0];});
			if(c) { c.rx_bytes = 0; c.tx_bytes = 0; }
			return Promise.resolve({ok:true});
		}
		if (method === 'list')
			return Promise.resolve({ clients: state.clients.map(function(c) { return Object.assign({}, c); }) });
		if (method === 'status')
			return Promise.resolve({ tc_available: true });
		return Promise.resolve({});
	}

	var rpc = {
		declare: function(spec) {
			return function() {
				return fakeRpc(spec.method, Array.prototype.slice.call(arguments));
			};
		}
	};
	var viewStub = { extend: function(def) { return def; } };
	var dom = {
		content: function(parent, children) {
			parent.children = [];
			if (typeof children === 'string')
				parent.textContent = children;
			else if (Array.isArray(children))
				children.forEach(function(c) { if (c != null) parent.appendChild(c); });
			else if (children != null)
				parent.appendChild(children);
		}
	};
	var ui = { createHandlerFn: function(ctx, name) { return function() { return ctx[name](); }; }, addNotification: function(title, content) { state.notifications.push({ title: title, content: content }); } };
	var poll = { add: function() {}, remove: function() {}, start: function() {}, stop: function() {} };
	var identity = function(s) { return s; };

	var src = fs.readFileSync(DEVICES_JS, 'utf8');
	var factory = new Function('require', 'E', '_', 'L', 'view', 'dom', 'rpc', 'ui', 'poll', src);
	var view = factory(function() {}, E, identity, { hasViewPermission: function() { return true; } }, viewStub, dom, rpc, ui, poll);

	return { view: view, state: state };
}

function getControlsForRow(tr) {
	for (var i = 0; i < tr.children.length; i++) {
		var td = tr.children[i];
		if (td.tagName !== 'TD')
			continue;
		for (var j = 0; j < td.children.length; j++) {
			if (td.children[j].className === 'lan-guard-rate') {
				var box = td.children[j];
				return {
					select: box.children.filter(function(c) { return c.tagName === 'SELECT'; })[0],
					apply: box.children.filter(function(c) { return c.tagName === 'BUTTON'; })[0]
				};
			}
		}
	}
	return null;
}

function selectedValue(select) {
	return select.value;
}

function flush() {
	return new Promise(function(resolve) { setTimeout(resolve, 0); });
}

/* ---- tests ---------------------------------------------------------------- */

test('native select: change is silent, Apply commits once with numeric rate', async function() {
	var b = buildView();
	b.state.clients = [ { mac: '00:11:22:33:44:55', ip: '192.168.2.50', hostname: 'phone', limit: 0 } ];
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var c = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);

	assert.equal(c.select.tagName, 'SELECT');
	assert.equal(c.select.children.length, RATES.length);
	assert.equal(selectedValue(c.select), '0');

	// change only records the pending value; never an rpc call.
	c.select.value = '2048';
	c.select.fire('change');
	assert.equal(b.state.setLimitCalls.length, 0, 'change must not call set_limit');

	c.select.value = '4096';
	c.select.fire('change');
	assert.equal(b.state.setLimitCalls.length, 0, 'change must not call set_limit');

	c.select.value = '2048';
	c.apply.click();
	await flush();
	assert.equal(b.state.setLimitCalls.length, 1, 'Apply must call set_limit exactly once');
	assert.deepEqual(b.state.setLimitCalls[0], [ '00:11:22:33:44:55', '192.168.2.50', 2048 ]);
	assert.equal(typeof b.state.setLimitCalls[0][2], 'number', 'rate must be a number');
});

test('"No limit" (rate 0) calls set_limit with rate 0', async function() {
	var b = buildView();
	b.state.clients = [ { mac: '00:11:22:33:44:55', ip: '192.168.2.50', hostname: 'phone', limit: 2048 } ];
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var c = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);

	assert.equal(selectedValue(c.select), '2048', 'current limit must be pre-selected');

	c.select.value = '0';
	c.select.fire('change');
	c.apply.click();
	await flush();

	assert.equal(b.state.setLimitCalls.length, 1);
	assert.equal(b.state.setLimitCalls[0][2], 0, 'clearing the limit must send rate 0');
});

test('polling never resets an unsaved selection', async function() {
	var b = buildView();
	b.state.clients = [ { mac: '00:11:22:33:44:55', ip: '192.168.2.50', hostname: 'phone', limit: 0 } ];
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var c = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);
	c.select.value = '8192';
	c.select.fire('change');

	await b.view.refresh();

	var c2 = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);
	assert.equal(selectedValue(c2.select), '8192', 'unsaved selection must survive a poll re-render');
	assert.equal(b.state.setLimitCalls.length, 0, 'polling must not apply the limit');
});

test('apply refreshes only the target device row and shows the applied limit', async function() {
	var b = buildView();
	b.state.clients = [
		{ mac: 'AA:AA:AA:AA:AA:AA', ip: '192.168.2.10', hostname: 'a', limit: 0 },
		{ mac: 'BB:BB:BB:BB:BB:BB', ip: '192.168.2.11', hostname: 'b', limit: 0 }
	];
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var rowA = b.view.rows['AA:AA:AA:AA:AA:AA'].tr;
	var rowB = b.view.rows['BB:BB:BB:BB:BB:BB'].tr;
	var cA = getControlsForRow(rowA);

	cA.select.value = '2048';
	cA.select.fire('change');
	cA.apply.click();
	await flush();

	assert.equal(b.state.setLimitCalls.length, 1);
	assert.equal(b.view.rows['BB:BB:BB:BB:BB:BB'].tr, rowB, 'unrelated row must stay untouched');
	assert.notEqual(b.view.rows['AA:AA:AA:AA:AA:AA'].tr, rowA, 'target row must be refreshed');
	assert.equal(selectedValue(getControlsForRow(b.view.rows['AA:AA:AA:AA:AA:AA'].tr).select), '2048', 'applied limit must be visible');
});

test('error notification shows precise code + backend text', async function() {
	var b = buildView();
	b.state.clients = [ { mac: '00:11:22:33:44:55', ip: '192.168.2.50', hostname: 'phone', limit: 0 } ];
	b.state.setLimitError = { ok: false, method: 'set_limit', ubus: 5, error: 'tc_failed', message: 'tc/HTB rate limit apply failed', detail: 'raw tc output' };
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var c = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);
	c.select.value = '2048';
	c.select.fire('change');
	c.apply.click();
	await flush();

	assert.equal(b.state.notifications.length, 1, 'one notification expected');
	var txt = b.state.notifications[0].content.textContent;
	assert.ok(txt.indexOf('tc_failed') !== -1, 'must show the error code');
	assert.ok(txt.indexOf('tc/HTB rate limit apply failed') !== -1, 'must show the backend text');
});

test('select is a native LuCI control with an accessible Apply button', function() {
	var b = buildView();
	b.state.clients = [ { mac: '00:11:22:33:44:55', ip: '192.168.2.50', hostname: 'phone', limit: 0 } ];
	b.view.render([ { clients: b.state.clients }, { tc_available: true } ]);

	var c = getControlsForRow(b.view.rows['00:11:22:33:44:55'].tr);

	assert.equal(c.select.tagName, 'SELECT');
	assert.ok(c.select.className.indexOf('cbi-input-select') !== -1, 'standard LuCI class required');
	assert.ok(c.select.getAttribute('aria-label'), 'select needs an aria-label');
	assert.equal(c.select.getAttribute('disabled'), undefined);

	assert.equal(c.apply.tagName, 'BUTTON');
	assert.equal(c.apply.getAttribute('type'), 'button');
	assert.equal(c.apply.textContent, 'Apply');

	// every option value is the numeric rate kbit/s, labelled by formatRate
	var opts = c.select.children;
	assert.equal(opts.length, RATES.length);
	for (var i = 0; i < RATES.length; i++) {
		assert.equal(opts[i].getAttribute('value'), String(RATES[i]));
		assert.equal(opts[i].textContent, optionText(RATES[i]));
	}
});

test('all configured values including non-presets are shown exactly', function() {
	var b = buildView();
	b.state.clients = [0,64,512,2048,16384,1500].map(function(rate,i) {return {mac:'00:11:22:33:44:0'+i,ip:'192.168.2.'+(10+i),limit:rate};});
	b.view.render([{clients:b.state.clients}, {tc_available:true}]);
	b.state.clients.forEach(function(c) {
		var control = getControlsForRow(b.view.rows[c.mac].tr);
		assert.equal(control.select.value,String(c.limit));
		assert.ok(control.select.children.every(function(o){return !o.selected;}));
	});
});
test('RX and TX are shown independently and reset uses only the target MAC', async function() {
	var b = buildView();
	var c = {mac:'00:11:22:33:44:55',ip:'192.168.2.50',limit:512,rx_bytes:1048576,tx_bytes:1024};
	b.state.clients=[c];
	b.view.render([{clients:[c]}, {tc_available:true}]);
	var tr=b.view.rows[c.mac].tr;
	assert.match(tr.textContent,/Received: 1.00 MiB/);
	assert.match(tr.textContent,/Sent: 1.00 KiB/);
	var traffic=tr.children.find(function(td){return td.getAttribute('data-title')==='Traffic since reboot';});
	traffic.children[0].children[2].click();
	await flush();
	assert.deepEqual(b.state.resetCalls,[c.mac]);
	assert.match(b.view.rows[c.mac].tr.textContent,/Received: 0 B/);
});

function batchFixture() {
	var b = buildView();
	b.state.clients = [
		{ mac: '00:11:22:33:44:55', ip: '192.168.2.50', limit: 0 },
		{ mac: '00:11:22:33:44:66', ip: '192.168.2.51', limit: 512 }
	];
	b.view.render([{ clients: b.state.clients }, { tc_available: true }]);
	b.state.clients.forEach(function(c, i) {
		var select = getControlsForRow(b.view.rows[c.mac].tr).select;
		select.value = i ? '0' : '1024';
		select.fire('change');
	});
	return b;
}

test('footer Save & Apply applies every changed device exactly once, including removing a limit', async function() {
	var b = batchFixture();
	var buttons = b.view.addFooter().children.filter(function(el) { return el.tagName === 'BUTTON'; });
	assert.deepEqual(buttons.map(function(el) {return el.textContent;}), ['Save & Apply', 'Save', 'Reset']);
	buttons[0].click();
	await flush();
	assert.deepEqual(b.state.setLimitCalls, [
		['00:11:22:33:44:55', '192.168.2.50', 1024],
		['00:11:22:33:44:66', '192.168.2.51', 0]
	]);
	assert.equal(Object.keys(b.view.pendingLimits).length, 0);
});

test('footer Save commits immediate limits and repeated clicks cannot duplicate writes', async function() {
	var b = batchFixture();
	var buttons = b.view.addFooter().children.filter(function(el) { return el.tagName === 'BUTTON'; });
	buttons[1].click();
	buttons[0].click();
	await flush();
	assert.equal(b.state.setLimitCalls.length, 2);
	assert.equal(Object.keys(b.view.pendingLimits).length, 0);
});

test('footer Reset discards only pending selections without modifying limits or traffic', async function() {
	var b = batchFixture();
	var buttons = b.view.addFooter().children.filter(function(el) { return el.tagName === 'BUTTON'; });
	buttons[2].click();
	await flush();
	assert.equal(b.state.setLimitCalls.length, 0);
	assert.equal(b.state.resetCalls.length, 0);
	assert.equal(Object.keys(b.view.pendingLimits).length, 0);
	b.state.clients.forEach(function(c) {
		assert.equal(getControlsForRow(b.view.rows[c.mac].tr).select.value, String(c.limit));
	});
});

test('batch failures stay pending and can be retried', async function() {
	var b = batchFixture();
	b.state.setLimitError = {ok:false, error:'tc_failed'};
	assert.equal(await b.view.handleSave(), false);
	assert.equal(Object.keys(b.view.pendingLimits).length, 2);
	assert.equal(b.state.notifications.length, 2);
	b.state.setLimitError = null;
	assert.equal(await b.view.handleSave(), true);
	assert.equal(Object.keys(b.view.pendingLimits).length, 0);
});

test('selecting the original value removes pending change', async function() {
	var b = batchFixture();
	var c = b.state.clients[0];
	var select = getControlsForRow(b.view.rows[c.mac].tr).select;
	select.value = '0';
	select.fire('change');
	await b.view.handleSave();
	assert.deepEqual(b.state.setLimitCalls, [['00:11:22:33:44:66', '192.168.2.51', 0]]);
});

test('online first, newest first, separate from blocking and pending rate', async function() {
	var b = buildView();
	b.state.clients = [
		{mac:'aa', online:false, limit:0},
		{mac:'bb', online:true, online_since:100, online_approx:true, limit:0},
		{mac:'cc', online:true, online_since:200, blocked:true, limit:0},
		{mac:'dd', limit:0}
	];
	b.view.render([b.state.clients, {}]);
	assert.deepEqual(Object.keys(b.view.rows), ['cc','bb','aa','dd']);
	assert.match(b.view.rows.cc.tr.textContent,/Online.*Blocked/);
	assert.match(b.view.rows.bb.tr.textContent,/Online≈/);
	assert.match(b.view.rows.aa.tr.textContent,/Offline/);
	assert.match(b.view.rows.dd.tr.textContent,/Status unknown/);
	b.view.pendingLimits.bb = 2048;
	b.state.clients[0].online = true;
	b.state.clients[0].online_since = 300;
	await b.view.refresh();
	assert.deepEqual(Object.keys(b.view.rows), ['aa','cc','bb','dd']);
	assert.equal(getControlsForRow(b.view.rows.bb.tr).select.value, '2048');
});

test('dashboard tracks online, limited and blocked counts separately', async function() {
	var b = buildView();
	b.state.clients = [{mac:'aa',online:true,blocked:true},{mac:'bb',online:true,limit:512}];
	b.view.render([b.state.clients, {}]);
	var counts = function() { return b.view.stats.children.map(function(el){return el.children[0].textContent;}); };
	assert.deepEqual(counts(), ['2','2','1','1']);
	b.state.clients[0].online = false;
	await b.view.refresh();
	assert.deepEqual(counts(), ['2','1','1','1']);
});

test('guest can use all personal presets under a group cap',function(){
	var b=buildView(), c={mac:'00:11:22:33:44:55',ip:'192.168.2.50',online:true,duration:3661,last_seen:1700000000,
		limit:20000,effective:{guest:true,shared:true,group_down:5000,group_up:2000,down:5000,up:2000},profile:{name:'Kitchen',icon:'tv'}};
	b.view.render([[c],{}]);
	var tr=b.view.rows[c.mac].tr;
	assert.match(tr.textContent,/📺 Kitchen/);
	assert.match(tr.textContent,/Shared by all guests/);
	assert.match(tr.textContent,/↓ 5 Mbit\/s · ↑ 2 Mbit\/s/);
	assert.match(tr.textContent,/1:01:01/);
	assert.match(tr.textContent,/Last seen/);
	var controls=getControlsForRow(tr);
	assert.equal(controls.select.children.length,RATES.length);
	assert.equal(controls.select.value,'20000');
	controls.select.value='1000';
	controls.select.fire('change');
	controls.apply.click();
	assert.deepEqual(b.state.setLimitCalls,[[c.mac,'192.168.2.50',1000]]);
});
