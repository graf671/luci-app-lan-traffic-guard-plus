#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
set -eu
die() { echo "Ошибка: $*" >&2; exit 1; }
case "$#:${1-}" in
    0:) CHECK=0 ;;
    1:--check) CHECK=1 ;;
    *) die "Использование: sh install.sh [--check]" ;;
esac
[ -f /etc/openwrt_release ] || die "Требуется OpenWrt"
command -v sha256sum >/dev/null || die "Нужна команда sha256sum"
VERSION=1.1.0-r6
if command -v apk >/dev/null 2>&1; then
    PM=apk
    PKG=luci-app-lan-traffic-guard-${VERSION}.apk
    SUM=SHA256SUMS.apk
elif command -v opkg >/dev/null 2>&1; then
    PM=opkg
    PKG=luci-app-lan-traffic-guard_${VERSION%-r*}-${VERSION##*-r}_all.ipk
    SUM=SHA256SUMS
else
    die "Не найден apk или opkg"
fi
BASE=https://github.com/graf671/luci-app-lan-traffic-guard-plus/releases/download/v${VERSION}
echo "LAN Traffic Guard Plus $VERSION ($PM)"
if [ "$PM" = opkg ]; then
    installed=$(opkg list-installed) || die "Не удалось получить список пакетов opkg"
fi
has_package() {
    if [ "$PM" = apk ]; then
        apk info -e "$1" >/dev/null
    else
        printf '%s\n' "$installed" | grep -q "^$1 "
    fi
}
set --
for dep in libc rpcd-mod-ucode ucode-mod-fs conntrack nftables-json tc-full kmod-sched-core; do
    if has_package "$dep"; then
        echo "Установлен: $dep"
    else
        [ "$?" -eq 1 ] || die "Не удалось проверить $dep"
        echo "Отсутствует: $dep"
        set -- "$@" "$dep"
    fi
done
if ! command -v iw >/dev/null 2>&1; then
    echo "Нет iw (необязательно). Время подключения Wi-Fi будет оцениваться по активности."
fi
check_space() {
    free=$(df -k "$1" | awk 'END {print $(NF-2)}')
    case "$free" in ''|*[!0-9]*) die "Не удалось определить место на $1" ;; esac
    echo "Свободно на $1: $free КиБ"
    [ "$free" -ge 256 ] || die "Для установки нужно минимум 256 КиБ на $1"
}
check_space /
check_space /tmp
if [ "$CHECK" = 1 ]; then
    echo "Проверка завершена. Отсутствующих пакетов: $#. Изменений нет."
    exit 0
fi
TMP=$(mktemp -d /tmp/ltg.XXXXXX)
trap 'rm -rf "$TMP"' EXIT
fetch() {
    if command -v curl >/dev/null 2>&1; then curl -fLsS "$1" -o "$2"; else wget -O "$2" "$1"; fi
}
fetch "$BASE/$PKG" "$TMP/$PKG" || die "Не удалось скачать $PKG"
fetch "$BASE/$SUM" "$TMP/$SUM" || die "Не удалось скачать $SUM"
awk -v pkg="$PKG" '$2 == pkg || $2 == "*" pkg {print $1 "  " pkg}' "$TMP/$SUM" > "$TMP/check"
[ -s "$TMP/check" ] || die "В $SUM нет записи для $PKG"
(cd "$TMP" && sha256sum -c check) || die "Ошибка проверки SHA256 пакета"
BACKUP=$(mktemp -d /root/lan-traffic-guard-backup-XXXXXX) || die "Не удалось создать каталог копии"
for file in /etc/config/lan_device_guard /etc/config/firewall; do
    [ ! -f "$file" ] || cp -p "$file" "$BACKUP/" || die "Не удалось сохранить $file"
done
echo "Копия настроек: $BACKUP"
if [ "$#" -gt 0 ]; then
    echo "Обновление списков $PM"
    "$PM" update || die "Не удалось обновить списки $PM. Проверьте сеть и репозитории OpenWrt."
    echo "Установка зависимостей: $*"
    if [ "$PM" = apk ]; then
        apk add "$@" || die "Проверьте конфликты пакетов и совместимость модулей с ядром."
    else
        opkg install "$@" || die "Проверьте конфликты пакетов и совместимость модулей с ядром."
    fi
    check_space /
fi
tc -V >/dev/null 2>&1 || die "tc недоступен. Проверьте tc-full и kmod-sched-core."
command -v nft >/dev/null || die "Команда nft недоступна. Проверьте nftables-json."
if [ "$PM" = apk ]; then
    apk add --allow-untrusted "$TMP/$PKG" || die "Не удалось установить $PKG"
else
    opkg install "$TMP/$PKG" || die "Не удалось установить $PKG"
fi
/etc/init.d/rpcd restart || die "Пакет установлен, но не удалось перезапустить rpcd"
echo "Установлено. Обновите LuCI (Ctrl+F5)."
