#!/bin/sh
# Standalone backend logic test: strips the rpcd "return" line and exercises
# the real functions against the live config (with a throwaway MAC/IP).
sed '$d' /usr/share/rpcd/ucode/lan-device-guard.uc > /tmp/test.uc
cat >> /tmp/test.uc <<'EOF'

printf("=== list ===\n%J\n", list());
printf("=== block throwaway ===\n%J\n", block({ mac: "00:11:22:33:44:55", ip: "192.168.2.250" }));
printf("=== list (should contain 00:11:22:33:44:55 blocked) ===\n");
for (let c in list().clients)
	if (c.mac == "00:11:22:33:44:55")
		printf("  %J\n", c);
printf("=== unblock ===\n%J\n", unblock({ mac: "00:11:22:33:44:55" }));
printf("=== block invalid mac ===\n%J\n", block({ mac: "zz:zz:zz:zz:zz:zz", ip: "192.168.2.250" }));
printf("=== block invalid ip ===\n%J\n", block({ mac: "00:11:22:33:44:55", ip: "999.1.2.3" }));
printf("=== set_limit rate 0 (cleanup) ===\n%J\n", set_limit({ mac: "00:11:22:33:44:55", ip: "192.168.2.250", rate: 0 }));
printf("=== status ===\n%J\n", status());
EOF
ucode /tmp/test.uc
