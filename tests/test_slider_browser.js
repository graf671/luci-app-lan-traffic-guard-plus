'use strict';

/*
 * Real-browser verification for the LAN Device Guard rate-limit <select>.
 *
 * Loads the real devices.js in a local headless Chrome/Edge against a stub rpc,
 * then drives REAL DOM events (change/pointer/input/click) on the rendered
 * native <select>. It asserts the select contract in a genuine browser engine:
 * change is silent, Apply is the single set_limit with a numeric rate, the
 * control is a native cbi-input-select (click + keyboard by construction), and
 * polling never resets an unsaved selection.
 *
 * Skips cleanly (exit 0) when no local Chrome/Edge is found.
 *
 * Run with: node tests/test_slider_browser.js
 */

var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var child_process = require('node:child_process');

var ROOT = path.join(__dirname, '..');
var DEVICES_JS = path.join(ROOT, 'htdocs', 'luci-static', 'resources', 'view', 'lan-device-guard', 'devices.js');

function findBrowser() {
	var candidates = [
		process.env.CHROME_PATH,
		'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
		'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
		'/usr/bin/google-chrome',
		'/usr/bin/chromium',
		'/usr/bin/chromium-browser',
		'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
		'/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
	].filter(Boolean);

	for (var i = 0; i < candidates.length; i++) {
		try {
			if (candidates[i] && fs.existsSync(candidates[i]))
				return candidates[i];
		} catch (e) { /* ignore */ }
	}
	return null;
}

function buildHarness(moduleSrc) {
	return [
		'<!DOCTYPE html><html><head><meta charset="utf-8"><title>select-harness</title></head><body>',
		'<pre id="results" style="white-space:pre-wrap"></pre>',
		'<script>',
		'(function () {',
		"	'use strict';",
		'	var results = [];',
		'	function check(desc, ok) {',
		'		results.push({ d: desc, ok: !!ok });',
		'		console.log(ok ? "PASS " + desc : "FAIL " + desc);',
		'	}',
		'	function finish() {',
		'		var ok = results.every(function (r) { return r.ok; });',
		'		document.getElementById("results").textContent = "@@RESULTS@@" + JSON.stringify({ ok: ok, results: results });',
		'		document.title = ok ? "ALL_PASS" : "HAS_FAILURES";',
		'	}',
		'',
		'	if (typeof String.prototype.format !== "function") {',
		'		String.prototype.format = function () {',
		'			var a = Array.prototype.slice.call(arguments);',
		'			return this.replace(/%[ds]/g, function () { var v = a.shift(); return v === undefined ? "" : String(v); });',
		'		};',
		'	}',
		'',
		'	var identity = function (s) { return s; };',
		'',
		'	function appendChildValue(el, c) {',
		'		if (c === null || c === undefined || c === false) return;',
		'		if (typeof c === "string" || typeof c === "number") el.appendChild(document.createTextNode(c));',
		'		else if (Array.isArray(c)) c.forEach(function (x) { if (x != null) el.appendChild(x); });',
		'		else el.appendChild(c);',
		'	}',
		'',
		'	function E(tag, attrs) {',
		'		var el = Array.isArray(tag) ? document.createDocumentFragment() : document.createElement(tag);',
		'		if (attrs && typeof attrs === "object" && !Array.isArray(attrs)) {',
		'			for (var k in attrs) {',
		'				if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;',
		'				var v = attrs[k];',
		'				if (v === null || v === undefined || v === false) continue;',
		'				if (typeof v === "function") el.addEventListener(k, v);',
		'				else if (k === "class") el.className = v;',
		'				else el.setAttribute(k, v);',
		'			}',
		'		} else if (attrs !== undefined && attrs !== null && attrs !== false) {',
		'			appendChildValue(el, attrs);',
		'		}',
		'		for (var i = 2; i < arguments.length; i++) appendChildValue(el, arguments[i]);',
		'		return el;',
		'	}',
		'',
		'	var __clients = [ { mac: "00:11:22:33:44:55", ip: "192.168.2.50", hostname: "phone", limit: 0 } ];',
		'	var __setLimitCalls = [];',
		'	var __notifications = [];',
		'',
		'	var rpc = {',
		'		declare: function (spec) {',
		'			return function () {',
		'				var args = Array.prototype.slice.call(arguments);',
		'				if (spec.method === "set_limit") {',
		'					__setLimitCalls.push(args);',
		'					var mac = args[0], rate = parseInt(args[2], 10);',
		'					__clients.forEach(function (c) { if (c.mac === mac) c.limit = rate; });',
		'					return Promise.resolve({ ok: true });',
		'				}',
		'				if (spec.method === "list")',
		'					return Promise.resolve({ clients: __clients.map(function (c) { return Object.assign({}, c); }) });',
		'				if (spec.method === "status")',
		'					return Promise.resolve({ tc_available: true });',
		'				return Promise.resolve({});',
		'			};',
		'		}',
		'	};',
		'	var viewStub = { extend: function (d) { return d; } };',
		'	var dom = {',
		'		content: function (parent, children) {',
		'			parent.innerHTML = "";',
		'			if (typeof children === "string") parent.innerHTML = children;',
		'			else if (Array.isArray(children)) children.forEach(function (c) { if (c != null) parent.appendChild(c); });',
		'			else if (children != null) parent.appendChild(children);',
		'		}',
		'	};',
		'	var ui = {',
		'		addNotification: function (title, content) {',
		'			__notifications.push({ title: title, text: content && content.textContent });',
		'			console.log("[ui.addNotification]", title, content && content.textContent);',
		'		}',
		'	};',
		'	var poll = { add: function () {}, remove: function () {}, start: function () {}, stop: function () {} };',
		'',
		'	var moduleSrc = ' + JSON.stringify(moduleSrc) + ';',
		'	var factory = new Function("require", "E", "_", "L", "view", "dom", "rpc", "ui", "poll", moduleSrc);',
		'	var view = factory(function () {}, E, identity, identity, viewStub, dom, rpc, ui, poll);',
		'',
		'	var rendered = view.render([ { clients: __clients }, { tc_available: true } ]);',
		'	document.body.appendChild(rendered);',
		'',
		'	function getSelect() { return document.querySelector("select.cbi-input-select"); }',
		'	function setSelect(v) {',
		'		var s = getSelect();',
		'		s.value = v;',
		'		s.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));',
		'	}',
		'	function fire(el, type) {',
		'		var ev;',
		'		try { ev = new Event(type, { bubbles: true, cancelable: true }); }',
		'		catch (e) { ev = document.createEvent("Event"); ev.initEvent(type, true, true); }',
		'		el.dispatchEvent(ev);',
		'	}',
		'',
		'	var select = getSelect();',
		'	var apply = document.querySelector("button.cbi-button-apply");',
		'',
		'	check("rate control is a native select", select && select.tagName === "SELECT");',
		'	check("select has cbi-input-select class", select && select.className.indexOf("cbi-input-select") !== -1);',
		'	check("select has an accessible label", select && !!select.getAttribute("aria-label"));',
		'	check("select is not disabled", select && select.disabled === false);',
		'	check("select has 10 options", select && select.options.length === 10);',
		'	check("first option is No limit (rate 0)", select && select.options[0].value === "0");',
		'	check("first option text is No limit", select && select.options[0].textContent === "No limit");',
		'	check("Apply is a real button", apply && apply.tagName === "BUTTON" && apply.getAttribute("type") === "button");',
		'',
		'	setSelect("2048");',
		'	check("change event never calls set_limit", __setLimitCalls.length === 0);',
		'	setSelect("16384");',
		'	check("change event never calls set_limit (again)", __setLimitCalls.length === 0);',
		'',
		'	["pointerdown", "pointermove", "pointerup", "touchend", "touchstart", "input"].forEach(function (t) { fire(getSelect(), t); });',
		'	check("pointer/input events never call set_limit", __setLimitCalls.length === 0);',
		'',
		'	setSelect("2048");',
		'	apply.click();',
		'	check("Apply calls set_limit exactly once", __setLimitCalls.length === 1);',
		'	check("Apply sends numeric rate", __setLimitCalls.length === 1 && __setLimitCalls[0][0] === "00:11:22:33:44:55" && __setLimitCalls[0][1] === "192.168.2.50" && __setLimitCalls[0][2] === 2048);',
		'	check("successful apply adds no error notification", __notifications.length === 0);',
		'',
		'	// async: let the apply refresh settle, then prove polling keeps a pending choice',
		'	(function () {',
		'		return new Promise(function (r) { setTimeout(r, 0); });',
		'	})().then(function () {',
		'		check("applied limit is visible after refresh", getSelect().value === "2048");',
		'		setSelect("8192");',
		'		return view.refresh();',
		'	}).then(function () {',
		'		check("polling never resets an unsaved selection", getSelect().value === "8192");',
		'		check("polling never applies the pending value", __setLimitCalls.length === 1);',
		'		finish();',
		'	});',
		'}());',
		'</script>',
		'</body></html>'
	].join('\n');
}

function main() {
	var browser = findBrowser();
	if (!browser) {
		console.log('SKIP: no local Chrome/Edge found');
		process.exit(0);
	}

	var moduleSrc = fs.readFileSync(DEVICES_JS, 'utf8');
	var html = buildHarness(moduleSrc);

	var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ltg-select-'));
	var htmlPath = path.join(dir, 'harness.html');
	fs.writeFileSync(htmlPath, html, 'utf8');

	var args = [
		'--headless=new',
		'--disable-gpu',
		'--no-first-run',
		'--no-default-browser-check',
		'--enable-logging=stderr',
		'--v=0',
		'--virtual-time-budget=4000',
		'--dump-dom',
		'file:///' + htmlPath.replace(/\\/g, '/')
	];

	var res = child_process.spawnSync(browser, args, { encoding: 'utf8', timeout: 60000 });
	var dom = res.stdout || '';

	console.log('browser:', browser);

	var m = /@@RESULTS@@(\{.*\})/.exec(dom);
	if (!m) {
		console.error('FAIL: could not find harness results in dumped DOM');
		console.error('stderr tail:', (res.stderr || '').slice(-2000));
		process.exit(1);
	}

	var payload;
	try {
		payload = JSON.parse(m[1]);
	} catch (e) {
		console.error('FAIL: bad result payload:', m[1].slice(0, 500));
		process.exit(1);
	}

	payload.results.forEach(function (r) {
		console.log((r.ok ? 'PASS ' : 'FAIL ') + r.d);
	});

	console.log('set_limit calls observed:', payload.ok ? '1 (Apply only)' : 'see failures');

	if (!payload.ok)
		process.exit(1);

	console.log('ALL PASS');
	process.exit(0);
}

main();
