#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
[ -f /etc/openwrt_release ] || { echo "OpenWrt required"; exit 1; }
command -v opkg >/dev/null || { echo "This IPK requires opkg; APK builds are not supported yet."; exit 1; }
command -v sha256sum >/dev/null || exit 1
PKG=luci-app-lan-traffic-guard_1.1.0-1_all.ipk
BASE=https://raw.githubusercontent.com/graf671/luci-app-lan-traffic-guard-plus/main
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fetch() {
    if command -v curl >/dev/null; then curl -fLsS "$1" -o "$2"; else wget -O "$2" "$1"; fi
}
fetch "$BASE/$PKG" "$TMP/$PKG"
fetch "$BASE/SHA256SUMS" "$TMP/SHA256SUMS"
(cd "$TMP"; sha256sum -c SHA256SUMS)
if [ -f /etc/config/lan_device_guard ]; then
    BACKUP="/root/lan_device_guard.backup-$(date +%Y%m%d-%H%M%S)"
    cp -p /etc/config/lan_device_guard "$BACKUP"
    echo "Backup: $BACKUP"
fi
opkg install "$TMP/$PKG"
/etc/init.d/rpcd restart
echo "Installed. Refresh LuCI (Ctrl+F5)."
