#!/bin/sh
# tc/HTB backend test for luci-app-lan-traffic-guard.
#
# Runs on the target router (OpenWrt): needs /lib/functions.sh, uci, ip, tc.
# Exercises:
#   1. interface detection (l3_device / br-lan) and its existence
#   2. create / change / clear of a per-device limit through the real helper
#   3. foreign qdisc preservation (teardown must not remove a non-`htb 1:` qdisc)
#   4. precise error paths via a mocked tc binary:
#        - HTB qdisc missing   -> exit 3
#        - u32 filter missing  -> exit 4
#        - generic tc failure  -> exit 5
#        - tc binary missing   -> exit 2
#
# Uses the throwaway MAC/IP 00:11:22:33:44:55 / 192.168.2.250 and restores the
# original lan_device_guard config at the end, so it is non-destructive.
#
# Run: ssh root@192.168.2.1 'sh -s' < test_tc_backend.sh

set -u

HELPER="${LDG_HELPER:-/usr/libexec/lan-device-guard}"
TEST_MAC='00:11:22:33:44:55'
TEST_IP='192.168.2.250'
FAILURES=0

say()  { printf '[tc-backend] %s\n' "$*"; }
ok()   { printf '[tc-backend] ok: %s\n' "$*"; }
fail() { printf '[tc-backend] FAIL: %s\n' "$*" >&2; FAILURES=$((FAILURES + 1)); }

check() { # check <desc> <cmd...>
	local desc="$1"; shift
	if "$@"; then ok "$desc"; else fail "$desc"; fi
}

# --- guards -----------------------------------------------------------------
[ -f /lib/functions.sh ] || { echo "run this on the router" >&2; exit 1; }
command -v uci >/dev/null 2>&1 || { echo "uci missing" >&2; exit 1; }
command -v ip  >/dev/null 2>&1 || { echo "ip missing"  >&2; exit 1; }
command -v tc  >/dev/null 2>&1 || { echo "tc missing (expected: tc-full)" >&2; exit 1; }

# Save original config + qdisc state so the test is non-destructive.
SAVE_CONF=$(mktemp /tmp/tc-backend-conf.XXXXXX)
SAVE_QDISC=$(mktemp /tmp/tc-backend-qdisc.XXXXXX)
uci export lan_device_guard > "$SAVE_CONF" 2>/dev/null
iface=$($HELPER status 2>/dev/null | sed -n 's/^iface=//p')
tc qdisc show dev "$iface" root > "$SAVE_QDISC" 2>&1

cleanup() {
	# remove throwaway limit and re-apply the saved config / qdisc state
	uci -q delete lan_device_guard.limit_test 2>/dev/null
	uci -q commit lan_device_guard 2>/dev/null
	# restore prior config (if any) by re-importing only the original sections
	uci import lan_device_guard < "$SAVE_CONF" 2>/dev/null
	uci commit lan_device_guard 2>/dev/null
	$HELPER apply >/dev/null 2>&1
	rm -f "$SAVE_CONF" "$SAVE_QDISC" /tmp/mock-tc.log /tmp/mock-nob 2>/dev/null
}
trap cleanup EXIT INT TERM

# --- 1. interface detection --------------------------------------------------
iface=$($HELPER status 2>/dev/null | sed -n 's/^iface=//p')
[ -n "$iface" ] || { fail "interface detection: empty iface"; exit 1; }
ip link show dev "$iface" >/dev/null 2>&1 \
	&& ok "interface detection -> $iface (exists)" \
	|| fail "interface detection -> $iface (does not exist)"

l3=$(ubus call network.interface.lan status 2>/dev/null | jsonfilter -q -e '@.l3_device' 2>/dev/null)
[ -n "$l3" ] || l3=$(uci -q get network.lan.device 2>/dev/null)
if [ -n "$l3" ]; then
	[ "$iface" = "$l3" ] \
		&& ok "l3_device/uci device matches detected iface ($l3)" \
		|| fail "detected iface $iface differs from $l3"
else
	[ "$iface" = "br-lan" ] \
		&& ok "no l3_device exposed; fell back to br-lan" \
		|| fail "unexpected fallback iface $iface"
fi

# --- 2. create a limit --------------------------------------------------------
uci -q delete lan_device_guard.limit_test 2>/dev/null
uci -q set lan_device_guard.limit_test='limit'
uci -q set lan_device_guard.limit_test.mac="$TEST_MAC"
uci -q set lan_device_guard.limit_test.ip="$TEST_IP"
uci -q set lan_device_guard.limit_test.rate='64'
uci -q commit lan_device_guard

$HELPER apply 2>/tmp/tc-create.err
rc=$?
[ "$rc" -eq 0 ] && ok "apply (create rate=64) exit 0" || fail "apply (create) rc=$rc: $(cat /tmp/tc-create.err)"
tc -s class show dev "$iface" 2>/dev/null | grep -q 'rate 64Kbit' \
	&& ok "class with rate 64Kbit present" \
	|| fail "class with rate 64Kbit missing"

# --- 3. change a limit ---------------------------------------------------------
uci -q set lan_device_guard.limit_test.rate='1024'
uci -q commit lan_device_guard

$HELPER apply 2>/tmp/tc-change.err
rc=$?
[ "$rc" -eq 0 ] && ok "apply (change rate=1024) exit 0" || fail "apply (change) rc=$rc: $(cat /tmp/tc-change.err)"
tc -s class show dev "$iface" 2>/dev/null | grep -q 'rate 1024Kbit' \
	&& ok "class with rate 1024Kbit present after change" \
	|| fail "class with rate 1024Kbit missing after change"
tc -s class show dev "$iface" 2>/dev/null | grep -q 'rate 64Kbit' \
	&& fail "stale 64Kbit class still present after change" \
	|| ok "old 64Kbit class removed after change"

# --- 4. clear a limit -----------------------------------------------------------
uci -q delete lan_device_guard.limit_test
uci -q commit lan_device_guard

$HELPER apply 2>/tmp/tc-clear.err
rc=$?
[ "$rc" -eq 0 ] && ok "apply (clear) exit 0" || fail "apply (clear) rc=$rc: $(cat /tmp/tc-clear.err)"
tc qdisc show dev "$iface" root 2>/dev/null | grep -q 'htb 1: root' \
	&& fail "root htb qdisc still present after clear" \
	|| ok "root htb qdisc removed after clear"

# --- 5. foreign qdisc preservation (mocked tc) ----------------------------------
mkdir -p /tmp/mock-bin
cat > /tmp/mock-bin/tc <<'EOF'
#!/bin/sh
printf 'tc %s\n' "$*" >> "${MOCK_TC_LOG:-/tmp/mock-tc.log}"
mode="${MOCK_TC_MODE:-ok}"
cmd="$1"; sub="$2"
case "$mode" in
	htb-missing)
		if [ "$cmd" = qdisc ] && [ "$sub" = add ]; then
			echo "Error: Specified qdisc kind is unknown." >&2
			exit 1
		fi
		exit 0 ;;
	u32-missing)
		if [ "$cmd" = filter ] && [ "$sub" = add ]; then
			echo "Error: Specified filter kind is unknown." >&2
			exit 1
		fi
		exit 0 ;;
	fail)
		echo "Error: simulated tc failure." >&2
		exit 1 ;;
	foreign)
		if [ "$cmd" = qdisc ] && [ "$sub" = show ]; then
			echo "qdisc cake 5: root refcnt 2 bandwidth 100Mbit"
		fi
		exit 0 ;;
	own)
		if [ "$cmd" = qdisc ] && [ "$sub" = show ]; then
			echo "qdisc htb 1: root refcnt 2 r2q 10 default 2"
		fi
		exit 0 ;;
esac
exit 0
EOF
chmod +x /tmp/mock-bin/tc

# re-add the throwaway limit so apply() reaches the tc path
uci -q set lan_device_guard.limit_test='limit'
uci -q set lan_device_guard.limit_test.mac="$TEST_MAC"
uci -q set lan_device_guard.limit_test.ip="$TEST_IP"
uci -q set lan_device_guard.limit_test.rate='64'
uci -q commit lan_device_guard

rm -f /tmp/mock-tc.log
MOCK_TC_MODE=foreign PATH="/tmp/mock-bin:$PATH" $HELPER apply >/dev/null 2>&1
grep -q 'qdisc del' /tmp/mock-tc.log \
	&& fail "foreign qdisc was deleted by teardown" \
	|| ok "foreign (non-htb) qdisc left untouched"

rm -f /tmp/mock-tc.log
MOCK_TC_MODE=own PATH="/tmp/mock-bin:$PATH" $HELPER apply >/dev/null 2>&1
grep -q 'qdisc del' /tmp/mock-tc.log \
	&& ok "own htb qdisc removed by teardown" \
	|| fail "own htb qdisc not removed by teardown"

# --- 6. precise error paths (mocked tc) -------------------------------------------
run_mock() { # run_mock <mode> -> exit code
	local mode="$1"
	rm -f /tmp/mock-tc.log
	MOCK_TC_MODE="$mode" PATH="/tmp/mock-bin:$PATH" $HELPER apply >/tmp/mock-out 2>&1
	echo $?
}

rc=$(run_mock htb-missing)
[ "$rc" -eq 3 ] && ok "htb missing -> exit 3" || fail "htb missing -> exit $rc (want 3): $(cat /tmp/mock-out)"
grep -q 'kmod-sched-core' /tmp/mock-out && ok "htb missing message names kmod-sched-core" || fail "htb missing message lacks kmod-sched-core"

rc=$(run_mock u32-missing)
[ "$rc" -eq 4 ] && ok "u32 missing -> exit 4" || fail "u32 missing -> exit $rc (want 4): $(cat /tmp/mock-out)"
grep -q 'kmod-sched-core' /tmp/mock-out && ok "u32 missing message names kmod-sched-core" || fail "u32 missing message lacks kmod-sched-core"

rc=$(run_mock fail)
[ "$rc" -eq 5 ] && ok "generic tc failure -> exit 5" || fail "generic tc failure -> exit $rc (want 5): $(cat /tmp/mock-out)"

# --- 7. tc binary missing ---------------------------------------------------------
# Build a PATH that has every helper dependency except tc, then expect exit 2.
mkdir -p /tmp/mock-nob/bin
for b in ubus jsonfilter uci ip sed grep cat; do
	p=$(command -v "$b" 2>/dev/null) || continue
	ln -sf "$p" /tmp/mock-nob/bin/"$b"
done
if [ -x /tmp/mock-nob/bin/ip ] && [ -x /tmp/mock-nob/bin/uci ]; then
	rc=$(PATH="/tmp/mock-nob/bin:/bin:/usr/bin" $HELPER apply 2>/tmp/mock-out; echo $?)
	[ "$rc" -eq 2 ] && ok "tc missing -> exit 2" || fail "tc missing -> exit $rc (want 2): $(cat /tmp/mock-out)"
	grep -q 'tc-full' /tmp/mock-out && ok "tc missing message names tc-full" || fail "tc missing message lacks tc-full"
else
	say "skip tc-missing test (could not assemble a tc-less PATH)"
fi

# cleanup trap restores the original config and qdisc state
say "failures: $FAILURES"
[ "$FAILURES" -eq 0 ] && exit 0 || exit 1
