#!/bin/sh
# Standalone rate-limit test: exercise set_limit (tc/HTB) with a throwaway IP.
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/test.uc
cat >> /tmp/test.uc <<'EOF'

printf("=== status (tc now available?) ===\n%J\n", status());
printf("=== set_limit 64 ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", ip: "192.168.2.250", rate: 64 }));
printf("=== set_limit invalid rate ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", ip: "192.168.2.250", rate: -5 }));
printf("=== set_limit 0 (cleanup) ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", ip: "192.168.2.250", rate: 0 }));
EOF
ucode /tmp/test.uc
echo "=== tc class show ==="
tc -s class show dev br-lan 2>&1 | head -30
echo "=== config after cleanup ==="
uci show lan_device_guard 2>&1
