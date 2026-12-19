#!/bin/sh
# Final smoke test after review fixes.
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/f.uc
cat >> /tmp/f.uc <<'EOF'

printf("=== status ===\n%J\n", status());
printf("=== block throwaway ===\n%J\n", block({ mac: "00:11:22:33:44:55", ip: "192.168.2.250" }));
printf("=== set_limit throwaway 64 ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", ip: "192.168.2.250", rate: 64 }));
printf("=== unblock ===\n%J\n", unblock({ mac: "00:11:22:33:44:55" }));
printf("=== clear limit ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", rate: 0 }));
EOF
ucode /tmp/f.uc
rm -f /tmp/f.uc
echo "=== final firewall clean check ==="
uci show firewall | grep -c 'lan_device_guard' 2>&1
echo "=== frontend fix present ==="
grep -c 'client.limit > 0' /www/luci-static/resources/view/lan-device-guard/devices.js
