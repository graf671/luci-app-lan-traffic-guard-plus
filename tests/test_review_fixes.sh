#!/bin/sh
# Verify the review fixes: set_limit clear without IP, and teardown non-destructive.
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/f.uc
cat >> /tmp/f.uc <<'EOF'

printf("=== clear limit without IP (rate 0, no ip) ===\n%J\n", set_limit({ mac: "BE:94:23:58:34:9A", rate: 0 }));
printf("=== set limit still needs IP ===\n%J\n", set_limit({ mac: "BE:94:23:58:34:9A", rate: 64 }));
EOF
ucode /tmp/f.uc
rm -f /tmp/f.uc
