#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
[ -f /etc/openwrt_release ] || { echo "OpenWrt required"; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum required"; exit 1; }
VERSION=1.1.0-r4
if command -v apk >/dev/null 2>&1; then
    PM=apk
    PKG=luci-app-lan-traffic-guard-${VERSION}.apk
    SUM=SHA256SUMS.apk
elif command -v opkg >/dev/null 2>&1; then
    PM=opkg
    PKG=luci-app-lan-traffic-guard_${VERSION%-r*}-${VERSION##*-r}_all.ipk
    SUM=SHA256SUMS
else
    echo "Unsupported package manager"
    exit 1
fi
BASE=https://github.com/graf671/luci-app-lan-traffic-guard-plus/releases/download/v${VERSION}
echo "LAN Traffic Guard Plus $VERSION ($PM)"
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
if ! command -v tc >/dev/null 2>&1 || ! tc -V >/dev/null 2>&1; then
    echo "Installation incomplete: tc unavailable. Install tc-full and kmod-sched-core from matching OpenWrt feeds." >&2
    exit 1
fi
/etc/init.d/rpcd restart
echo "Installed. Refresh LuCI (Ctrl+F5)."
