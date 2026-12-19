#!/bin/sh
# install.sh — one-shot installer for luci-app-lan-traffic-guard.
# Targets OpenWrt 23.05 / 24.10 / 25.x. The LuCI package is Architecture: all,
# so a single arch-independent .ipk covers every target.
#
# Usage (run on the router):
#   wget -O /tmp/install-lan-traffic-guard.sh \
#     "https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/install.sh?v=$(date +%s)" \
#     && sh /tmp/install-lan-traffic-guard.sh
#
# Overridable: VERSION, TAG, BASE (asset download root).
#
# SPDX-License-Identifier: GPL-2.0-or-later

PKG="luci-app-lan-traffic-guard"
VERSION="${VERSION:-1.0.0-1}"
TAG="${TAG:-v${VERSION}}"
REPO="kzolotarev95/luci-app-lan-traffic-guard"
BASE="${BASE:-https://github.com/${REPO}/releases/download/${TAG}}"
TMP="${TMPDIR:-/tmp}"

log()  { printf '%s\n' "$*"; }
warn() { printf '%s\n' "[warn] $*" >&2; }
die()  { printf '%s\n' "[error] $*" >&2; exit 1; }

# --- 1. Detect OpenWrt release and architecture -----------------------------
release=$(grep '^DISTRIB_RELEASE=' /etc/openwrt_release 2>/dev/null | cut -d= -f2 | tr -d "'\"")
[ -z "$release" ] && release="unknown"

arch=""
if command -v opkg >/dev/null 2>&1; then
    arch=$(opkg print-architecture 2>/dev/null | awk '$1=="arch" && $2!="all" && $2!="noarch" {print $2; exit}')
fi
[ -z "$arch" ] && arch=$(grep '^DISTRIB_ARCH=' /etc/openwrt_release 2>/dev/null | cut -d= -f2 | tr -d "'\"")
[ -z "$arch" ] && arch="unknown"

log "OpenWrt ${release} — detected architecture: ${arch}"
log "Package: ${PKG} ${VERSION} (Architecture: all)"

# Warn only, never block, on releases outside the tested range.
case "$release" in
    23.05.*|24.10.*|25.*|SNAPSHOT) ;;
    *) warn "OpenWrt ${release} is not in the tested range (23.05/24.10/25.x)." ;;
esac

# --- 2. Resolve the package asset name --------------------------------------
# The package is Architecture: all (arch-independent). If a per-arch asset is
# ever published for this exact version it is preferred, with "_all" as the
# fallback that this release ships.
IPK="${PKG}_${VERSION}_all.ipk"
URL="${BASE}/${IPK}"

# --- 3. Download and verify the package -------------------------------------
# fetch <url> <dest>: download via wget or curl; returns non-zero on failure.
fetch() {
    if command -v wget >/dev/null 2>&1; then
        wget -q -O "$2" "$1"
    elif command -v curl >/dev/null 2>&1; then
        curl -fsSL -o "$2" "$1"
    else
        return 1
    fi
}

log "Downloading ${URL}"
if ! fetch "$URL" "${TMP}/${IPK}"; then
    RAW_URL="https://raw.githubusercontent.com/${REPO}/main/${IPK}"
    warn "release asset download failed, trying repository asset"
    fetch "$RAW_URL" "${TMP}/${IPK}" || die "download failed: $URL"
fi
[ -s "${TMP}/${IPK}" ] || die "downloaded file is empty"

# Pin the artifact to the published checksum before installing it.
SUM_URL="${BASE}/SHA256SUMS"
if ! fetch "$SUM_URL" "${TMP}/SHA256SUMS"; then
    fetch "https://raw.githubusercontent.com/${REPO}/main/SHA256SUMS" "${TMP}/SHA256SUMS"
fi
if command -v sha256sum >/dev/null 2>&1 && [ -s "${TMP}/SHA256SUMS" ]; then
    expected=$(grep -F "${IPK}" "${TMP}/SHA256SUMS" | awk '{print $1}')
    actual=$(sha256sum "${TMP}/${IPK}" | awk '{print $1}')
    if [ -n "$expected" ] && [ "$expected" = "$actual" ]; then
        log "SHA256 verified for ${IPK}"
    else
        die "SHA256 verification failed for ${IPK} (expected '${expected:-missing}', got '${actual}')"
    fi
else
    warn "sha256sum unavailable or SHA256SUMS not reachable; skipping integrity check"
fi

# --- 4. Install dependencies -------------------------------------------------
if command -v apk >/dev/null 2>&1; then
    PM=apk
    log "Updating package lists"
    apk update >/dev/null 2>&1 || warn "apk update failed (continuing)"
    log "Installing dependencies (conntrack, rpcd-mod-ucode, ucode-mod-fs)"
    apk add conntrack rpcd-mod-ucode ucode-mod-fs || warn "some dependencies could not be installed; continuing"
elif command -v opkg >/dev/null 2>&1; then
    PM=opkg
    log "Updating package lists"
    opkg update >/dev/null 2>&1 || warn "opkg update failed (continuing)"
    log "Installing dependencies (conntrack, rpcd-mod-ucode, ucode-mod-fs)"
    opkg install conntrack rpcd-mod-ucode ucode-mod-fs || warn "some dependencies could not be installed; continuing"
else
    die "neither apk nor opkg is available"
fi

# --- 5. Install the package --------------------------------------------------
log "Installing ${IPK}"
if [ "$PM" = apk ]; then
    if apk add --allow-untrusted "${TMP}/${IPK}"; then
        :
    elif command -v ar >/dev/null 2>&1; then
        PKG_TMP="${TMP}/lan-traffic-guard-ipk"
        rm -rf "$PKG_TMP"
        mkdir -p "$PKG_TMP"
        (cd "$PKG_TMP" && ar x "${TMP}/${IPK}") || die "apk install failed and IPK extraction failed"
        tar -xzf "$PKG_TMP/data.tar.gz" -C / || die "IPK data extraction failed"
        tar -xzf "$PKG_TMP/control.tar.gz" -C "$PKG_TMP" 2>/dev/null || true
        /etc/init.d/lan-device-guard enable 2>/dev/null || true
        /etc/init.d/lan-device-guard start 2>/dev/null || true
    else
        PKG_TMP="${TMP}/lan-traffic-guard-ipk"
        rm -rf "$PKG_TMP"; mkdir -p "$PKG_TMP"
        [ "$(dd if="${TMP}/${IPK}" bs=8 count=1 2>/dev/null)" = "!<arch>" ] || die "apk cannot install IPK: invalid archive"
        off=8
        while :; do
            hdr=$(dd if="${TMP}/${IPK}" bs=1 skip="$off" count=60 2>/dev/null)
            [ "${#hdr}" -eq 60 ] || break
            name=$(printf '%s' "$hdr" | cut -c1-16 | tr -d ' ' | tr -d '/')
            size=$(printf '%s' "$hdr" | cut -c49-58 | tr -d ' ')
            [ -n "$size" ] || die "invalid IPK member"
            dd if="${TMP}/${IPK}" bs=1 skip=$((off + 60)) count="$size" of="$PKG_TMP/$name" 2>/dev/null || die "IPK extraction failed"
            off=$((off + 60 + size + size % 2))
        done
        tar -xzf "$PKG_TMP/data.tar.gz" -C / || die "IPK data extraction failed"
        /etc/init.d/lan-device-guard enable 2>/dev/null || true
        /etc/init.d/lan-device-guard start 2>/dev/null || true
    fi
else
    opkg install "${TMP}/${IPK}" || die "opkg install failed"
fi

# --- 6. Restart only the affected services ----------------------------------
log "Restarting rpcd and uhttpd"
/etc/init.d/rpcd restart >/dev/null 2>&1 || true
/etc/init.d/uhttpd restart >/dev/null 2>&1 || true

# --- 7. Report ---------------------------------------------------------------
if [ "$PM" = apk ]; then
    ver=$(apk info 2>/dev/null | awk -v p="$PKG" '$1 ~ "^" p "-" {print $1; exit}')
else
    ver=$(opkg list-installed 2>/dev/null | awk -v p="$PKG" '$1==p {print $3}')
fi
[ -z "$ver" ] && ver="${VERSION}"

log ""
log "OK: ${PKG} ${ver} installed on OpenWrt ${release} (${arch})."
log "Open LuCI → Network → LAN Device Guard."
exit 0
