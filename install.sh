#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
[ -f /etc/openwrt_release ] || { echo "OpenWrt required"; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum required"; exit 1; }
if command -v apk >/dev/null 2>&1; then
    PM=apk
    PKG=luci-app-lan-traffic-guard-1.1.0-r1.apk
    SUM=SHA256SUMS.apk
elif command -v opkg >/dev/null 2>&1; then
    PM=opkg
    PKG=luci-app-lan-traffic-guard_1.1.0-1_all.ipk
    SUM=SHA256SUMS
else
    echo "Unsupported package manager"
    exit 1
fi
BASE=https://raw.githubusercontent.com/graf671/luci-app-lan-traffic-guard-plus/main
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
fetch() {
    if command -v curl >/dev/null 2>&1; then curl -fLsS "$1" -o "$2"; else wget -O "$2" "$1"; fi
}
fetch "$BASE/$PKG" "$TMP/$PKG"
fetch "$BASE/$SUM" "$TMP/$SUM"
(cd "$TMP"; sha256sum -c "$SUM")
BACKUP="/root/lan-traffic-guard-backup-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP"
for file in /etc/config/lan_device_guard /etc/config/firewall; do
    [ ! -f "$file" ] || cp -p "$file" "$BACKUP/"
done
echo "Backup: $BACKUP"
if [ "$PM" = apk ]; then
    # The local package is unsigned; the checksum was checked above.
    apk add --allow-untrusted "$TMP/$PKG"
else
    opkg install "$TMP/$PKG"
fi
/etc/init.d/rpcd restart
echo "Installed. Refresh LuCI (Ctrl+F5)."
