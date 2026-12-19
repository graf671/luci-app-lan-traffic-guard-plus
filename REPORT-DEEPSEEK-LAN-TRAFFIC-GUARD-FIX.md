# REPORT-DEEPSEEK-LAN-TRAFFIC-GUARD-FIX

Fixes for the installation and UI bugs in `luci-app-lan-traffic-guard`, published to `main` and to GitHub release `v1.0.0-1`.

## Summary

Six bugs were fixed and verified. The headline defect was a **CRLF shebang** leaking into the extension-less runtime scripts inside the IPK: `#!/bin/sh\r` makes the kernel report `/usr/libexec/lan-device-guard: not found` even though the file exists and is executable. The build now normalizes every text file to LF, is byte-reproducible, and the release serves the fixed artifact with a matching checksum.

## Root causes and fixes

| # | Bug | Root cause | Fix |
|---|-----|------------|-----|
| 1 | `/usr/libexec/lan-device-guard: not found` after reinstall | `build.py` normalized only `.sh/.uc/.js`; the extension-less `usr/libexec/lan-device-guard` and `etc/init.d/lan-device-guard` shipped a `#!/bin/sh\r` shebang | Normalize **every** text file in the IPK, not a whitelist of extensions |
| 2 | Windows CRLF leaking into runtime files | Same as #1 — Windows checkout wrote CRLF, build copied it verbatim for un-whitelisted files | See #1; also `.gitattributes` now pins `eol=lf` for all text |
| 3 | OpenWrt 25 `apk` cannot install IPK | The apk fallback tried `ar x`, but this `.ipk` is a gzip'd tar, not an `ar` archive — `ar` extraction always fails | Remove the `ar` branch; extract with `tar -xzf` directly |
| 4 | 23/24 fallback must force-reinstall same version | Already `opkg install --force-reinstall` | Verified on-device (`rc=0`, conffile preserved) |
| 5 | Release/raw fallback checksum and cache mismatch | Build was non-deterministic: `tarfile w:gz` stamps wall-clock mtime into the gzip header, so a rebuild changed the SHA256 | Pin gzip `mtime=0` for a reproducible build; raw/release checksum selection + `?v=` cache-buster were already present and are kept |
| 6 | Apply/Block buttons overlap or leave gaps | `.lan-guard-rate` was `display:grid` but the ≤900px media query set `flex-wrap`/`flex` (dead on a grid), and the rate cell `min-width:16em` opened an artificial gap | Switch the ≤900px rule to `display:flex;flex-wrap:wrap`; tighten the rate cell to `min-width:13em` |

## Changes

- `build.py` — normalize all text files (skip `.lmo`/images only); deterministic gzip via `mtime=0`.
- `.gitattributes` — `* text=auto eol=lf`, explicit `binary` for `.ipk/.lmo/.jpg/.png/.gif/.tflite/.binarypb`.
- `install.sh` — apk fallback now `tar`-only (removed the broken `ar x` path).
- `htdocs/luci-static/resources/view/lan-device-guard/devices.js` — responsive flex fix + `min-width:13em`.
- `luci-app-lan-traffic-guard_1.0.0-1_all.ipk` — rebuilt (LF-only, reproducible).
- `SHA256SUMS` — repinned to the rebuilt IPK.
- `tests/test_layout_browser.js` — new headless-Chrome regression test asserting no Apply/Block overlap at desktop and narrow widths.

## Commits

| SHA | Subject |
|-----|---------|
| `4079ad8` | fix: normalize all runtime files to LF and make build reproducible |
| `cf5be59` | chore: rebuild LF-only IPK and update SHA256SUMS |

## Artifact

- File: `luci-app-lan-traffic-guard_1.0.0-1_all.ipk`
- Size: 14752 bytes
- SHA-256: `4950337a6bdf3ee44efc65e28c220f8437fe47bade92fe7829498640bf4fbeaa`

The `data.tar.gz` inside the IPK contains **LF-only** runtime files (verified by extracting and counting `\r\n` == 0 for every text file), with executable mode `0755` on `usr/libexec/lan-device-guard` and `etc/init.d/lan-device-guard`.

## Tests

| Test | Result |
|------|--------|
| `tests/test_slider.js` | 6/6 pass |
| `tests/test_slider_browser.js` (real Chrome) | ALL PASS |
| `tests/test_layout_browser.js` (desktop + mobile) | no overlap at 1264px and 500px |
| `tests/test_backend.sh` (on router) | rc 0 (list/block/unblock/error paths/status) |
| `tests/test_tc_backend.sh` (on router) | rc 0, **failures: 0** (create/change/clear, foreign-qdisc preservation, exit codes 2/3/4/5) |
| `install.sh` (`sh -n`) | SYNTAX_OK |
| End-to-end `install.sh` (on router, from release) | `INSTALL_RC=0`, `SHA256 verified` |

## Router results

Device: OpenWrt 24.10.4 r28959-29397011cc, `mediatek/filogic`, `aarch64_cortex-a53`, opkg 38eccbb (2024-10-16), busybox 1.36.1.

Before fix (installed package was the CRLF build):

- `/usr/libexec/lan-device-guard status` → `ash: /usr/libexec/lan-device-guard: not found`
- first line of the helper measured 11 bytes (`#!/bin/sh\r\n`), init script 26 bytes (`#!/bin/sh /etc/rc.common\r\n`)

After fix (rebuilt IPK, `opkg install --force-reinstall`):

- `/usr/libexec/lan-device-guard status` → `iface=br-lan` / `tc=/sbin/tc`
- first line measured 10 bytes (LF), init script 25 bytes (LF)
- `usr/libexec/lan-device-guard` and `etc/init.d/lan-device-guard` are `-rwxr-xr-x` (0755)
- conffile `/etc/config/lan_device_guard` preserved on reinstall

Dependencies verified on-device: `conntrack 1.4.8-r1`, `kmod-sched-core 6.6.110-r1`, `tc-full 6.11.0-r1`, `rpcd-mod-ucode`, `ucode-mod-fs` — all present; `tc-full` and `kmod-sched-core` handling (exit 2/3/4 with precise messages) confirmed by `test_tc_backend.sh`.

## Release

GitHub release `v1.0.0-1` assets were replaced with the fixed artifacts (IPK, `SHA256SUMS`, and a rebuilt `src.tar.gz`). A fresh download of the release IPK and `SHA256SUMS` both report `4950337a…fbeaa`.

## Remaining limits

- Only OpenWrt **24.10.4** was exercised on real hardware; 23.05 and 25.x are covered by code review and shell syntax, not a physical device.
- The apk extraction fallback (bug #3) is verified by review + `sh -n`; no apk-based device was available.
- On apk systems the package is installed by extraction (not registered with apk), so `uninstall.sh`'s `opkg remove` is a no-op there; the helper's `uninstall` cleanup still runs and removes its own firewall/nft/tc artifacts.
