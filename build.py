#!/usr/bin/env python3
# Build luci-app-lan-traffic-guard.ipk (Architecture: all) and its .lmo
# translation, without an OpenWrt SDK. Pure-script package, so this is
# equivalent to the SDK output for this package type.

import io
import os
import struct
import tarfile
import gzip

ROOT = os.path.dirname(os.path.abspath(__file__))
PKG = "luci-app-lan-traffic-guard"
VERSION = "1.1.0"
RELEASE = "4"
OUT = os.path.join(ROOT, f"{PKG}_{VERSION}-{RELEASE}_all.ipk")

PLURAL_HEADER = ("nplurals=3; plural=(n%10==1 && n%100!=11 ? 0 : "
                 "n%10>=2 && n%10<=4 && (n%100<10 || n%100>=20) ? 1 : 2);")


def sfh_hash(data, initval):
    data = bytes(data)
    length = len(data)
    if length <= 0:
        return 0
    h = initval & 0xffffffff
    rem = length & 3
    n = length >> 2
    pos = 0
    for _ in range(n):
        h = (h + (data[pos] | (data[pos + 1] << 8))) & 0xffffffff
        tmp = ((data[pos + 2] | (data[pos + 3] << 8)) << 11) ^ h
        h = ((h << 16) ^ tmp) & 0xffffffff
        pos += 4
        h = (h + (h >> 11)) & 0xffffffff
    if rem == 3:
        h = (h + (data[pos] | (data[pos + 1] << 8))) & 0xffffffff
        h ^= (h << 16) & 0xffffffff
        b = data[pos + 2] if data[pos + 2] < 128 else data[pos + 2] - 256
        h ^= (b << 18) & 0xffffffff
        h = (h + (h >> 11)) & 0xffffffff
    elif rem == 2:
        h = (h + (data[pos] | (data[pos + 1] << 8))) & 0xffffffff
        h ^= (h << 11) & 0xffffffff
        h = (h + (h >> 17)) & 0xffffffff
    elif rem == 1:
        b = data[pos] if data[pos] < 128 else data[pos] - 256
        h = (h + b) & 0xffffffff
        h ^= (h << 10) & 0xffffffff
        h = (h + (h >> 1)) & 0xffffffff
    h ^= (h << 3) & 0xffffffff
    h = (h + (h >> 5)) & 0xffffffff
    h ^= (h << 4) & 0xffffffff
    h = (h + (h >> 17)) & 0xffffffff
    h ^= (h << 25) & 0xffffffff
    h = (h + (h >> 6)) & 0xffffffff
    return h & 0xffffffff


def unescape_po(s):
    out = []
    i = 0
    while i < len(s):
        c = s[i]
        if c == "\\" and i + 1 < len(s):
            n = s[i + 1]
            mapping = {"n": "\n", "t": "\t", '"': '"', "\\": "\\", "r": "\r"}
            out.append(mapping.get(n, n))
            i += 2
        else:
            out.append(c)
            i += 1
    return "".join(out)


def parse_po(path):
    entries = []
    with open(path, "r", encoding="utf-8") as f:
        content = f.read()
    blocks = content.split("\nmsgid ")
    for block in blocks:
        if "msgstr" not in block:
            continue
        id_part, str_part = block.split("msgstr", 1)
        mid = _extract_quoted(id_part)
        mstr = _extract_quoted("msgstr" + str_part)
        if mid is None or mstr is None:
            continue
        if mid == "":
            continue  # header entry, handled separately
        entries.append((mid, mstr))
    return entries


def _extract_quoted(s):
    # concatenate all "..." quoted strings
    out = []
    import re
    for m in re.finditer(r'"((?:[^"\\]|\\.)*)"', s):
        out.append(unescape_po(m.group(1)))
    if not out:
        return None
    return "".join(out)


def build_lmo(po_path, out_path):
    entries = parse_po(po_path)
    # data section
    data = bytearray()
    index = []
    # header entry: key_id 0, val_id 0
    header_bytes = PLURAL_HEADER.encode("utf-8")
    _add_value(data, index, 0, 0, header_bytes)
    for mid, mstr in entries:
        key_b = mid.encode("utf-8")
        val_b = mstr.encode("utf-8")
        key_id = sfh_hash(key_b, len(key_b))
        _add_value(data, index, key_id, 1, val_b)

    index.sort(key=lambda e: e[0])

    out = bytearray(data)
    for key_id, val_id, off, length in index:
        out += struct.pack(">IIII", key_id, val_id, off, length)
    out += struct.pack(">I", len(data))

    with open(out_path, "wb") as f:
        f.write(out)
    return len(entries)


def _add_value(data, index, key_id, val_id, val_bytes):
    offset = len(data)
    data += val_bytes
    pad = (4 - (len(val_bytes) % 4)) % 4
    data += b"\x00" * pad
    index.append((key_id, val_id, offset, len(val_bytes)))


CONTROL = f"""Package: {PKG}
Version: {VERSION}-{RELEASE}
Depends: libc, rpcd-mod-ucode, ucode-mod-fs, conntrack, nftables-json, tc-full, kmod-sched-core
Section: luci
Priority: optional
Architecture: all
Maintainer: LAN Traffic Guard Authors
Description: LAN Traffic Guard Plus: device limits and volatile RX/TX counters
"""

# /etc/config/lan_device_guard must survive opkg upgrade unchanged, so it is
# declared as a conffile. opkg then keeps the admin's local edits and only
# writes a .opkg-new copy when the packaged default diverges.
CONFFILES = """/etc/config/lan_device_guard
"""

POSTINST = """#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] || {
	/etc/init.d/lan-device-guard enable 2>/dev/null
	/etc/init.d/lan-device-guard start 2>/dev/null
}
exit 0
"""

PRERM = """#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] || {
	[ "$1" = "upgrade" ] && exit 0
	/etc/init.d/lan-device-guard stop 2>/dev/null
	/etc/init.d/lan-device-guard disable 2>/dev/null
	/usr/libexec/lan-device-guard uninstall 2>/dev/null
}
exit 0
"""


def _gzip(data):
    """Gzip with a fixed mtime so the package is byte-identical on every build.

    tarfile's ``w:gz`` mode stamps the current wall-clock time into the gzip
    header, so a plain rebuild changes the SHA256 of the .ipk and breaks the
    published checksum. Pinning mtime=0 makes the build reproducible.
    """
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0) as gz:
        gz.write(data)
    return out.getvalue()


def _targz(files, base=ROOT):
    """files: list of (src_abs_path, arcname, mode)"""
    # add explicit directory entries so opkg creates parent dirs
    dirs = {}
    for src, arc, mode in files:
        parts = arc.split("/")[:-1]
        for i in range(1, len(parts) + 1):
            d = "/".join(parts[:i]) + "/"
            dirs[d] = 0o755

    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w", format=tarfile.GNU_FORMAT) as tf:
        for d in sorted(dirs):
            info = tarfile.TarInfo(name=d)
            info.type = tarfile.DIRTYPE
            info.mode = 0o755
            info.mtime = 0
            tf.addfile(info)
        for src, arc, mode in files:
            info = tarfile.TarInfo(name=arc)
            info.mode = mode
            info.mtime = 0
            with open(src, "rb") as f:
                data = f.read()
            # Normalize EVERY text file to LF inside the package, regardless of
            # the host checkout's line endings. A Windows CRLF checkout must
            # never leak `\r` into runtime files: a `#!/bin/sh\r` shebang makes
            # the kernel report the script as "not found", which is the exact
            # failure this build guards against. Only known-binary files are
            # left untouched (the compiled .lmo translation, and any image).
            if not arc.endswith(('.lmo', '.jpg', '.jpeg', '.png', '.gif')):
                data = data.replace(b'\r\n', b'\n').replace(b'\r', b'')
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
    return _gzip(buf.getvalue())


def build_ipk():
    lmo_path = os.path.join(ROOT, "lan-device-guard.ru.lmo")
    po_path = os.path.join(ROOT, "po", "ru", "lan-device-guard.po")
    n = build_lmo(po_path, lmo_path)
    print(f"lmo: {n} entries -> {os.path.getsize(lmo_path)} bytes")

    files = [
        (os.path.join(ROOT, "LICENSE"), "./usr/share/doc/lan-traffic-guard/LICENSE", 0o644),
        (os.path.join(ROOT, "root/etc/init.d/lan-traffic-accounting"),
         "./etc/init.d/lan-traffic-accounting", 0o755),
        (os.path.join(ROOT, "root/usr/libexec/lan-traffic-accounting"),
         "./usr/libexec/lan-traffic-accounting", 0o755),
        (os.path.join(ROOT, "root/etc/config/lan_device_guard"),
         "./etc/config/lan_device_guard", 0o644),
        (os.path.join(ROOT, "root/etc/init.d/lan-device-guard"),
         "./etc/init.d/lan-device-guard", 0o755),
        (os.path.join(ROOT, "root/usr/libexec/lan-device-guard"),
         "./usr/libexec/lan-device-guard", 0o755),
        (os.path.join(ROOT, "root/usr/share/luci/menu.d/luci-app-lan-traffic-guard.json"),
         "./usr/share/luci/menu.d/luci-app-lan-traffic-guard.json", 0o644),
        (os.path.join(ROOT, "root/usr/share/rpcd/acl.d/luci-app-lan-traffic-guard.json"),
         "./usr/share/rpcd/acl.d/luci-app-lan-traffic-guard.json", 0o644),
        (os.path.join(ROOT, "root/usr/share/rpcd/ucode/lan-device-guard.uc"),
         "./usr/share/rpcd/ucode/lan-device-guard.uc", 0o644),
        (os.path.join(ROOT, "htdocs/luci-static/resources/view/lan-device-guard/devices.js"),
         "./www/luci-static/resources/view/lan-device-guard/devices.js", 0o644),
        (lmo_path, "./usr/lib/lua/luci/i18n/lan-device-guard.ru.lmo", 0o644),
    ]

    data_tgz = _targz(files)

    # control.tar.gz
    control_dir = os.path.join(ROOT, ".build-control")
    os.makedirs(control_dir, exist_ok=True)
    for name, content, mode in [
        ("control", CONTROL, 0o644),
        ("conffiles", CONFFILES, 0o644),
        ("postinst", POSTINST, 0o755),
        ("prerm", PRERM, 0o755),
    ]:
        p = os.path.join(control_dir, name)
        with open(p, "w", encoding="utf-8", newline="\n") as f:
            f.write(content)
        os.chmod(p, mode)
    control_tgz = _targz([
        (os.path.join(control_dir, "control"), "./control", 0o644),
        (os.path.join(control_dir, "conffiles"), "./conffiles", 0o644),
        (os.path.join(control_dir, "postinst"), "./postinst", 0o755),
        (os.path.join(control_dir, "prerm"), "./prerm", 0o755),
    ])

    # outer ipk: gzip'd tar containing debian-binary, control.tar.gz, data.tar.gz
    outer = io.BytesIO()
    with tarfile.open(fileobj=outer, mode="w", format=tarfile.GNU_FORMAT) as tf:
        def add_bytes(name, data, mode):
            info = tarfile.TarInfo(name=name)
            info.size = len(data)
            info.mode = mode
            info.mtime = 0
            tf.addfile(info, io.BytesIO(data))

        add_bytes("./debian-binary", b"2.0\n", 0o644)
        add_bytes("./control.tar.gz", control_tgz, 0o644)
        add_bytes("./data.tar.gz", data_tgz, 0o644)

    with open(OUT, "wb") as f:
        f.write(_gzip(outer.getvalue()))

    print(f"ipk: {OUT} ({os.path.getsize(OUT)} bytes)")

    import shutil
    shutil.rmtree(control_dir, ignore_errors=True)


if __name__ == "__main__":
    build_ipk()
