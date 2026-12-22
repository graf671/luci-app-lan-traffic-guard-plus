#!/usr/bin/env python3
"""Build a native OpenWrt 25.12 APK v3 from the same scripts as the IPK."""
# SPDX-License-Identifier: GPL-2.0-or-later
import hashlib
import io
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import build

ROOT = Path(__file__).resolve().parent
NAME = build.PKG
VERSION = build.VERSION + "-r" + build.RELEASE
OUTPUT = ROOT / f"{NAME}-{VERSION}.apk"
APK = os.environ.get("APK", "apk")
POST = """#!/bin/sh
[ "${IPKG_NO_SCRIPT:-0}" = 1 ] && exit 0
[ -s "${IPKG_INSTROOT}/lib/functions.sh" ] || exit 0
. "${IPKG_INSTROOT}/lib/functions.sh"
export root="${IPKG_INSTROOT}"
export pkgname=luci-app-lan-traffic-guard
add_group_and_user
default_postinst
if [ -z "${IPKG_INSTROOT}" ]; then
    /etc/init.d/lan-device-guard enable
    /etc/init.d/lan-device-guard start
    /etc/init.d/rpcd restart
fi
exit 0
"""
REMOVE = """#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/lan-device-guard stop 2>/dev/null || true
/etc/init.d/lan-device-guard disable 2>/dev/null || true
/usr/libexec/lan-device-guard uninstall 2>/dev/null || true
exit 0
"""

def main():
    build.build_ipk()
    with tempfile.TemporaryDirectory() as d:
        work = Path(d)
        payload = work / "payload"
        payload.mkdir()
        with tarfile.open(build.OUT, "r:gz") as outer:
            data = outer.extractfile("./data.tar.gz").read()
        with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
            # Payload is generated locally by build.py; disallow traversal/links.
            for member in tar.getmembers():
                assert not Path(member.name).is_absolute() and ".." not in Path(member.name).parts
                assert member.isfile() or member.isdir()
            tar.extractall(payload, filter="data")
        meta = payload / "lib/apk/packages"
        meta.mkdir(parents=True)
        config = "/etc/config/lan_device_guard"
        (meta / (NAME + ".list")).write_text("".join("/" + str(p.relative_to(payload)) + "\n" for p in sorted(payload.rglob("*")) if p.is_file()))
        (meta / (NAME + ".conffiles")).write_text(config + "\n")
        digest = hashlib.sha256((payload / config.lstrip("/")).read_bytes()).hexdigest()
        (meta / (NAME + ".conffiles_static")).write_text(f"{config} {digest}\n")
        post = work / "post-install"
        up = work / "post-upgrade"
        remove = work / "pre-deinstall"
        post.write_text(POST)
        up.write_text(POST.replace("#!/bin/sh\n", "#!/bin/sh\nexport PKG_UPGRADE=1\n", 1))
        remove.write_text(REMOVE)
        for script in (post, up, remove):
            script.chmod(0o755)
            subprocess.run(["sh", "-n", str(script)], check=True)
        info = {
            "name": NAME, "version": VERSION, "arch": "noarch",
            "description": "LAN Traffic Guard Plus: per-device download limits and RX/TX counters",
            "license": "GPL-2.0-or-later",
            "origin": NAME,
            "url": "https://github.com/graf671/luci-app-lan-traffic-guard-plus",
            "maintainer": "LAN Traffic Guard Authors",
            "depends": "libc rpcd-mod-ucode ucode-mod-fs conntrack nftables-json tc-full kmod-sched-core",
            "tags": "openwrt:section=luci",
        }
        cmd = [APK, "mkpkg"]
        for key, value in info.items():
            cmd += ["--info", f"{key}:{value}"]
        for kind, script in [("post-install", post), ("post-upgrade", up), ("pre-deinstall", remove)]:
            cmd += ["--script", f"{kind}:{script}"]
        cmd += ["--files", str(payload), "--output", str(OUTPUT)]
        subprocess.run(cmd, check=True, env=dict(os.environ, SOURCE_DATE_EPOCH="0"))
        subprocess.run([APK, "--allow-untrusted", "verify", str(OUTPUT)], check=True)
        print(f"Built {OUTPUT.name}: {OUTPUT.stat().st_size} bytes")
        (ROOT / "SHA256SUMS.apk").write_text(hashlib.sha256(OUTPUT.read_bytes()).hexdigest() + "  " + OUTPUT.name + "\n")

if __name__ == "__main__":
    main()
