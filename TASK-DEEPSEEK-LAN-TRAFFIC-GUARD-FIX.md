# TASK-DEEPSEEK-LAN-TRAFFIC-GUARD-FIX

## Goal
Fix all current installation and UI bugs in `luci-app-lan-traffic-guard` and publish to `main`.

## Bugs
- `/usr/libexec/lan-device-guard: not found` after reinstall on OpenWrt 23.05/24.10/25.12.
- Windows CRLF leaking into runtime files inside the IPK.
- OpenWrt 25 `apk` cannot install IPK and must use a safe extraction fallback.
- OpenWrt 23/24 fallback must force-reinstall same package version.
- Release/raw fallback checksum and cache mismatch.
- Desktop and mobile Apply/Block buttons overlap or leave excessive gaps.

## Required checks
- Inspect final IPK `data.tar.gz` and prove runtime files contain LF only.
- Validate install paths and executable mode on a real router where available.
- Verify `tc-full` and `kmod-sched-core` handling.
- Verify raw fallback and checksum selection.
- Check LuCI layout at desktop and narrow mobile widths.

## Deliverables
- Commit and push fixes to `main`.
- Write `REPORT-DEEPSEEK-LAN-TRAFFIC-GUARD-FIX.md` with root causes, changes, commits, hashes, tests, router results, and remaining limits.

Push is authorized.
