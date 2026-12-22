#!/bin/sh
# uninstall.sh — remove luci-app-lan-traffic-guard and clean up only its own
# firewall/nft/tc artifacts. Foreign rules (manual, Tachyon/Podcop proxy, SQM
# QoS) are never touched. A backup of the user config is saved before removal.
#
# Usage (run on the router):
#   wget -O /tmp/uninstall-lan-traffic-guard.sh \
#     "https://raw.githubusercontent.com/graf671/luci-app-lan-traffic-guard-plus/main/uninstall.sh?v=$(date +%s)" \
#     && sh /tmp/uninstall-lan-traffic-guard.sh
#
# SPDX-License-Identifier: GPL-2.0-or-later

PKG="luci-app-lan-traffic-guard"
HELPER="/usr/libexec/lan-device-guard"
BACKUP="/root/lan-traffic-guard-backup-$(date +%Y%m%d-%H%M%S)"

log()  { printf '%s\n' "$*"; }
warn() { printf '%s\n' "[warn] $*" >&2; }
die()  { printf '%s\n' "[error] $*" >&2; exit 1; }

# --- 1. Backup the user config ----------------------------------------------
if [ -f /etc/config/lan_device_guard ]; then
    mkdir -p "$BACKUP"
    cp -p /etc/config/lan_device_guard "$BACKUP/lan_device_guard"
    log "Backup saved: ${BACKUP}/lan_device_guard"
else
    log "No /etc/config/lan_device_guard to back up."
fi

# --- 2. Clean up ONLY this module's own artifacts ---------------------------
# The helper's `uninstall` subcommand removes:
#   - UCI firewall rules named lan_device_guard_*
#   - the inet lan_traffic_guard nft table
#   - our own htb qdisc (handle 1:)
# Foreign rules, Tachyon/Podcop proxy tables, and a foreign SQM qdisc are left
# untouched (the qdisc teardown only removes an `htb 1: root`).
if [ -x "$HELPER" ]; then
    log "Cleaning up own firewall/nft/tc artifacts"
    "$HELPER" uninstall || warn "helper uninstall reported an error (continuing)"
else
    log "Helper not present; relying on package prerm for cleanup."
fi

# --- 3. Remove the package (prerm runs the same idempotent cleanup) ---------
log "Removing ${PKG}"
if opkg list-installed 2>/dev/null | grep -q "^${PKG} "; then
    opkg remove "$PKG" || die "opkg remove failed"
else
    log "${PKG} is not installed; skipping remove."
fi

# --- 4. Restart the affected LuCI services ----------------------------------
log "Restarting rpcd and uhttpd"
/etc/init.d/rpcd restart >/dev/null 2>&1 || true
/etc/init.d/uhttpd restart >/dev/null 2>&1 || true

# --- 5. Summary --------------------------------------------------------------
log ""
log "Uninstall complete."
log "Config backup: ${BACKUP}/lan_device_guard (if it existed)."
log "Rollback path:"
log "  cp ${BACKUP}/lan_device_guard /etc/config/lan_device_guard"
log "  sh /tmp/install-lan-traffic-guard.sh"
exit 0
