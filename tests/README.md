# Tests

The shell integration tests run on the target router (192.168.2.1) and exercise the installed
backend. They are standalone (they strip the rpcd `return` line and call the
real plugin functions against the live config), so they do NOT need a LuCI
web session. Throwaway MAC/IP values (`00:11:22:33:44:55` / `192.168.2.250`)
are used where a mutation is involved, and every mutation is reverted.

Run over SSH:

```sh
ssh root@192.168.2.1 'sh -s' < test_backend.sh
```

| Script | What it verifies |
| --- | --- |
| `test_backend.sh` | list/status, block/unblock round-trip, idempotent block, invalid MAC/IP rejection, set_limit cleanup |
| `test_proxy_bypass.sh` | block installs a prerouting drop in `inet lan_traffic_guard` at priority -190 (above Tachyon's TPROXY redirect) scoped to `iifname br-lan` + source MAC/IP; unblock removes it; foreign proxy tables/chains (fw4/TachyonTable/tachyon_raw) and foreign UCI rules stay untouched |
| `test_tc_backend.sh` | tc/HTB backend: interface detection (l3_device/br-lan), create/change/clear a limit, foreign-qdisc preservation, precise error paths (tc-full / HTB / u32 missing) via a mocked tc |
| `test_real_device.sh` | block/unblock of the real test device `BE:94:23:58:34:9A`, that foreign rules are left intact |
| `test_ratelimit.sh` | set_limit validation and tc availability detection |
| `test_i18n.lua` | .lmo translation loading (menu/UI strings) via `luci.i18n` |
| `test_review_fixes.sh` | set_limit `rate=0` clear without IP, and IP still required to set |
| `test_smoke.sh` | final end-to-end smoke test |

## Frontend (no router needed)

| Script | What it verifies |
| --- | --- |
| `test_slider.js` | `node tests/test_slider.js` — the native rate-limit `<select>` contract against a tiny in-memory DOM: `change` is silent (no `set_limit`), Apply commits exactly once with a numeric rate, "No limit" sends rate 0, polling never resets an unsaved selection, apply refreshes only that row and shows the applied limit, errors surface code + backend text, and the select/Apply stay keyboard-accessible. |
| `test_slider_browser.js` | `node tests/test_slider_browser.js` — the same contract driven by REAL DOM events in a local headless Chrome/Edge (auto-skips if none installed), including native-select rendering, disabled/readonly/pointer checks, change/pointer/input silence, single numeric Apply, and poll-preserves-pending. |


## CI without a router

From the repository root, run:

```sh
shellcheck -s dash -S warning install.sh uninstall.sh root/usr/libexec/* root/etc/init.d/* tests/*.sh
node --test tests/test_slider.js
python3 -m unittest discover -s tests -p 'test_*.py' -v
node tests/test_slider_browser.js
python3 tests/preview_ui.py
```

The browser tests use Google Chrome and the Python Playwright package.
The responsive test renders the real view with mocked clients at five widths
and checks address rendering, overflow and button collisions. It supersedes
the Windows-only static fixture in test_layout_browser.js.
The package test builds twice in a temporary directory, compares bytes and
checks the packaged UI, translations, JSON, shell scripts and config handling.
Scripts requiring OpenWrt are syntax-checked only. Never run them on the CI host.
