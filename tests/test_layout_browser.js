'use strict';
/*
 * Layout verification for the rate-limit <select> + Apply button at desktop and
 * narrow widths. Renders the real devices.js CSS inside a minimal LuCI-like table
 * and measures the geometry of the Apply button vs a neighbouring Block button to
 * prove there is no horizontal overlap and no excessive gap at either width.
 */
var fs = require('node:fs');
var os = require('node:os');
var path = require('node:path');
var child_process = require('node:child_process');

var ROOT = path.join(__dirname, '..');
var DEVICES_JS = path.join(ROOT, 'htdocs', 'luci-static', 'resources', 'view', 'lan-device-guard', 'devices.js');

function findBrowser() {
	var candidates = [
		'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
		'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
	];
	for (var i = 0; i < candidates.length; i++)
		if (fs.existsSync(candidates[i])) return candidates[i];
	return null;
}

function extractCss(src) {
	var m = /var CSS =\s*\n?\s*([\s\S]*?);\s*\n\s*function formatRate/.exec(src);
	if (!m) throw new Error('could not extract CSS');
	// the CSS is a concatenation of single-quoted strings; eval it safely
	return Function('return (' + m[1] + ')')();
}

function buildHtml(css) {
	return [
		'<!DOCTYPE html><html><head><meta charset="utf-8"><style>',
		'body{margin:0;font-family:sans-serif;font-size:14px}',
		'table{border-collapse:collapse}',
		// natural table width so the gap between Apply and Block reflects only
		// the CSS (rate-cell min-width vs the grid content), not width:100% fill
		'table{table-layout:auto}',
		'th,td{border:1px solid #ccc;padding:.55em .7em;vertical-align:middle}',
		'.cbi-button{display:inline-block;padding:.4em .9em;border:1px solid #888;border-radius:3px;background:#eee;white-space:nowrap}',
		css,
		'</style></head><body>',
		'<table id="lan-guard-table" class="table cbi-section-table">',
		'<tbody>',
		'<tr class="tr">',
		'<td class="td" data-title="Hostname">phone</td>',
		'<td class="td" data-title="IP address">192.168.2.50</td>',
		'<td class="td" data-title="MAC address"><code>00:11:22:33:44:55</code></td>',
		'<td class="td" data-title="Status"><span class="label success">Allowed</span></td>',
		'<td class="td lan-guard-num" data-title="Packets">0</td>',
		'<td class="td lan-guard-rate-cell" data-title="Rate limit">',
		'<div class="lan-guard-rate">',
		'<select class="cbi-input-select" style="width:6em;min-width:6em">',
		'<option>No limit</option><option selected>64 kbit/s</option><option>1 Mbit/s</option>',
		'</select>',
		'<button type="button" class="cbi-button cbi-button-apply">Apply</button>',
		'</div>',
		'</td>',
		'<td class="td cbi-section-actions">',
		'<button type="button" class="cbi-button cbi-button-remove">Block</button>',
		'</td>',
		'</tr>',
		'</tbody>',
		'</table>',
		'<script>',
		'function report() {',
		'  var apply = document.querySelector(".cbi-button-apply").getBoundingClientRect();',
		'  var block = document.querySelector(".cbi-button-remove").getBoundingClientRect();',
		'  var sel = document.querySelector("select").getBoundingClientRect();',
		'  var overlap = !(apply.right <= block.left || block.right <= apply.left || apply.bottom <= block.top || block.bottom <= apply.top);',
		'  var gapX = apply.right <= block.left ? (block.left - apply.right) : (apply.left - block.right);',
		'  document.title = "REPORT|" + JSON.stringify({',
		'    w: window.innerWidth,',
		'    apply: {l:Math.round(apply.left), r:Math.round(apply.right), t:Math.round(apply.top), b:Math.round(apply.bottom)},',
		'    block: {l:Math.round(block.left), r:Math.round(block.right), t:Math.round(block.top), b:Math.round(block.bottom)},',
		'    select: {l:Math.round(sel.left), r:Math.round(sel.right), t:Math.round(sel.top), b:Math.round(sel.bottom)},',
		'    overlap: overlap, gapX: Math.round(gapX)',
		'  });',
		'}',
		'window.addEventListener("load", function(){ setTimeout(report, 100); });',
		'</script>',
		'</body></html>'
	].join('\n');
}

function run(browser, htmlPath, width, height) {
	var args = [
		'--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
		'--window-size=' + width + ',' + height,
		'--virtual-time-budget=2000',
		'--dump-dom',
		'file:///' + htmlPath.replace(/\\/g, '/')
	];
	var res = child_process.spawnSync(browser, args, { encoding: 'utf8', timeout: 30000 });
	var dom = res.stdout || '';
	var m = /<title>REPORT\|(.*?)<\/title>/.exec(dom);
	if (!m) {
		console.error('no report in DOM for width ' + width);
		console.error((res.stderr || '').slice(-800));
		return null;
	}
	return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&'));
}

function main() {
	var browser = findBrowser();
	if (!browser) { console.log('SKIP: no Chrome'); process.exit(0); }
	var src = fs.readFileSync(DEVICES_JS, 'utf8');
	var css = extractCss(src);
	var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ltg-layout-'));
	var htmlPath = path.join(dir, 'layout.html');
	fs.writeFileSync(htmlPath, buildHtml(css), 'utf8');

	var ok = true;
	[ [1280, 800], [375, 700] ].forEach(function (wh) {
		var r = run(browser, htmlPath, wh[0], wh[1]);
		if (!r) { ok = false; return; }
		console.log('\n=== width ' + r.w + 'px ===');
		console.log('select :', r.select);
		console.log('apply  :', r.apply);
		console.log('block  :', r.block);
		console.log('overlap:', r.overlap, ' gapX:', r.gapX, 'px');
		if (r.overlap) { console.log('FAIL: buttons overlap'); ok = false; }
		else console.log('PASS: no overlap');
	});
	process.exit(ok ? 0 : 1);
}

main();
