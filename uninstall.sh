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

log() { printf '%s\n' "$*"; }
die() { printf '%s\n' "[error] $*" >&2; exit 1; }
absent() { log "$PKG is not installed; nothing to remove."; exit 0; }

# Check before touching any configuration. Never fall back after an apk error.
if command -v apk >/dev/null 2>&1; then
    PM=apk
    apk info -e "$PKG" >/dev/null || {
        rc=$?
        [ "$rc" -eq 1 ] && absent
        die "apk info failed ($rc)"
    }
elif command -v opkg >/dev/null 2>&1; then
    PM=opkg
    installed=$(opkg list-installed "$PKG") || die "opkg list-installed failed"
    printf '%s\n' "$installed" | grep -q "^$PKG " || absent
else
    die "Neither apk nor opkg is available"
fi

if [ -f /etc/config/lan_device_guard ]; then
    backup=$(mktemp -d /root/lan-traffic-guard-backup-XXXXXX) || die "Cannot create backup directory"
    cp -p /etc/config/lan_device_guard "$backup/lan_device_guard" || die "Config backup failed"
    log "Backup saved: $backup/lan_device_guard"
fi

# Both package hooks (APK pre-deinstall and IPK prerm) run the cleanup helper.
# Do not tear down the firewall or tc before the manager accepts the removal.
log "Removing $PKG with $PM"
if [ "$PM" = apk ]; then
    apk del "$PKG" || die "apk del failed"
else
    opkg remove "$PKG" || die "opkg remove failed"
fi

for service in /etc/init.d/rpcd /etc/init.d/uhttpd; do
    if [ -x "$service" ]; then
        "$service" restart || log "Warning: could not restart $service"
    fi
done
log "Uninstall complete."
