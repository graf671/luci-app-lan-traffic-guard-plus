#!/bin/sh
# Proxy-bypass block fix test for luci-app-lan-traffic-guard.
#
# Verifies that block() now drops a blocked device BEFORE the transparent proxy
# can redirect it: it must install a prerouting drop chain in a dedicated table
# `inet lan_traffic_guard` at priority -190 (i.e. above Tachyon's
# `priority dstnat+10` == -90 and fw4's dstnat -100), scoped to the LAN
# interface, matching both the source MAC (L2) and the source IPv4. It also
# confirms unblock() removes the throwaway rules again, and that the foreign
# proxy tables/chains (fw4, TachyonTable, tachyon_raw) are never modified or
# deleted (structure is compared with live packet counters stripped, since the
# counters keep incrementing on a busy router).
#
# Uses the throwaway MAC/IP 00:11:22:33:44:55 / 192.168.2.250 and restores the
# firewall config at the end, so it is non-destructive.
#
# Run: ssh root@192.168.2.1 'sh -s' < test_proxy_bypass.sh

set -u

TEST_MAC='00:11:22:33:44:55'
TEST_IP='192.168.2.250'
FAILURES=0

say()  { printf '[proxy-bypass] %s\n' "$*"; }
ok()   { printf '[proxy-bypass] ok: %s\n' "$*"; }
fail() { printf '[proxy-bypass] FAIL: %s\n' "$*" >&2; FAILURES=$((FAILURES + 1)); }

# Strip live `counter packets N bytes M` so md5 compares RULE STRUCTURE only.
strip_counters() { sed 's/counter packets [0-9][0-9]* bytes [0-9][0-9]* //g'; }

# --- guards ------------------------------------------------------------------
[ -f /usr/share/rpcd/ucode/lan-device-guard.uc ] || { echo 'backend .uc missing' >&2; exit 1; }
command -v ucode >/dev/null 2>&1 || { echo 'ucode missing' >&2; exit 1; }
command -v nft   >/dev/null 2>&1 || { echo 'nft missing'   >&2; exit 1; }
[ -x /usr/libexec/lan-device-guard ] || { echo 'helper missing' >&2; exit 1; }

# --- save state --------------------------------------------------------------
SAVE_CONF=$(mktemp /tmp/ldg-fw-conf.XXXXXX)
uci export firewall > "$SAVE_CONF" 2>/dev/null
HAD_MANUAL_RULE=$(uci show firewall 2>/dev/null | grep -c 'Block Redmi Note 12 Pro' || true)

cleanup() {
	uci import firewall < "$SAVE_CONF" 2>/dev/null
	uci commit firewall 2>/dev/null
	/etc/init.d/firewall reload >/dev/null 2>&1
	/usr/libexec/lan-device-guard fw >/dev/null 2>&1
	rm -f "$SAVE_CONF" /tmp/t5.uc
}
trap cleanup EXIT INT TERM

# fingerprint the foreign proxy pieces before we touch anything
TACHYON_BEFORE=$(nft -a list chain inet TachyonTable prerouting 2>/dev/null | strip_counters | md5sum)
RAW_BEFORE=$(nft -a list chain inet tachyon_raw output 2>/dev/null | strip_counters | md5sum)

# --- 1. block the throwaway device -------------------------------------------
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/t5.uc
cat >> /tmp/t5.uc <<EOF
printf("block=%J\n", block({ mac: "$TEST_MAC", ip: "$TEST_IP" }));
EOF
ucode /tmp/t5.uc

# --- 2. prerouting drop chain exists at priority above the proxy redirect ----
CHAIN=$(nft list chain inet lan_traffic_guard block_prerouting 2>/dev/null)
echo "$CHAIN" | grep -q 'priority -190' \
	&& ok 'prerouting drop chain priority -190 (above Tachyon dstnat+10 == -90)' \
	|| fail 'prerouting drop chain priority -190 missing'

echo "$CHAIN" | grep -q 'type filter hook prerouting' \
	&& ok 'chain is a prerouting filter hook' \
	|| fail 'chain is not a prerouting filter hook'

# --- 3. MAC + IPv4 rules, scoped to the LAN interface -------------------------
echo "$CHAIN" | grep -q 'ether saddr 00:11:22:33:44:55' \
	&& ok 'source-MAC drop rule present (covers IPv6/QUIC/DNS at L2)' \
	|| fail 'source-MAC drop rule missing'

echo "$CHAIN" | grep -q 'ip saddr 192.168.2.250' \
	&& ok 'source-IPv4 drop rule present' \
	|| fail 'source-IPv4 drop rule missing'

echo "$CHAIN" | grep -q 'iifname "br-lan"' \
	&& ok 'drop rules scoped to the LAN interface (no whole-LAN/unscoped rule)' \
	|| fail 'drop rules not scoped to iifname br-lan'

# --- 4. foreign proxy tables/chains untouched ---------------------------------
nft list tables 2>/dev/null | grep -q 'table inet TachyonTable' \
	&& ok 'TachyonTable intact' || fail 'TachyonTable missing'
nft list tables 2>/dev/null | grep -q 'table inet tachyon_raw' \
	&& ok 'tachyon_raw intact' || fail 'tachyon_raw missing'
nft list tables 2>/dev/null | grep -q 'table inet fw4' \
	&& ok 'fw4 intact' || fail 'fw4 missing'

[ "$(nft -a list chain inet TachyonTable prerouting 2>/dev/null | strip_counters | md5sum)" = "$TACHYON_BEFORE" ] \
	&& ok 'Tachyon prerouting chain unchanged (structure)' \
	|| fail 'Tachyon prerouting chain was modified'
[ "$(nft -a list chain inet tachyon_raw output 2>/dev/null | strip_counters | md5sum)" = "$RAW_BEFORE" ] \
	&& ok 'tachyon_raw output chain unchanged (structure)' \
	|| fail 'tachyon_raw output chain was modified'

# Foreign UCI firewall rules (not owned by this module) must survive block/unblock.
NOW_MANUAL=$(uci show firewall 2>/dev/null | grep -c 'Block Redmi Note 12 Pro' || true)
[ "$NOW_MANUAL" = "$HAD_MANUAL_RULE" ] \
	&& ok 'foreign UCI firewall rules untouched' \
	|| fail "foreign UCI firewall rules changed ($HAD_MANUAL_RULE -> $NOW_MANUAL)"

# --- 5. unblock removes the throwaway rules -----------------------------------
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/t5.uc
cat >> /tmp/t5.uc <<EOF
printf("unblock=%J\n", unblock({ mac: "$TEST_MAC" }));
EOF
ucode /tmp/t5.uc

nft list chain inet lan_traffic_guard block_prerouting 2>/dev/null | grep -q '00:11:22:33:44:55' \
	&& fail 'throwaway MAC drop rule still present after unblock' \
	|| ok 'throwaway MAC drop rule removed after unblock'

uci show firewall 2>/dev/null | grep -q "$TEST_MAC\|$TEST_IP" \
	&& fail 'throwaway UCI firewall rule still present after unblock' \
	|| ok 'throwaway UCI firewall rule removed after unblock'

say "failures: $FAILURES"
[ "$FAILURES" -eq 0 ] && exit 0 || exit 1
