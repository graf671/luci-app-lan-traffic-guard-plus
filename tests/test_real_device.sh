#!/bin/sh
# Real-device block/unblock test (BE:94:23:58:34:9A / 192.168.2.167).
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/test.uc
cat >> /tmp/test.uc <<'EOF'

printf("=== block real device ===\n%J\n", block({ mac: "BE:94:23:58:34:9A", ip: "192.168.2.167" }));
printf("=== list (device should be blocked:true) ===\n");
for (let c in list().clients)
	if (c.mac == "be:94:23:58:34:9a")
		printf("  %J\n", c);
printf("=== block again (idempotent) ===\n%J\n", block({ mac: "BE:94:23:58:34:9A", ip: "192.168.2.167" }));
EOF
ucode /tmp/test.uc
echo "=== my rules after block ==="
uci show firewall | grep 'lan_device_guard' 2>&1
echo "=== nftables (my rules) ==="
nft -a list chain inet fw4 forward_lan 2>/dev/null | grep 'lan_device_guard'
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/test.uc
cat >> /tmp/test.uc <<'EOF'

printf("=== unblock real device ===\n%J\n", unblock({ mac: "BE:94:23:58:34:9A" }));
printf("=== list (device should be blocked:false) ===\n");
for (let c in list().clients)
	if (c.mac == "be:94:23:58:34:9a")
		printf("  %J\n", c);
EOF
ucode /tmp/test.uc
echo "=== my rules after unblock (should be empty) ==="
uci show firewall | grep 'lan_device_guard' 2>&1
echo "=== manual redmi rules still intact ==="
uci show firewall | grep -i 'redmi' 2>&1
