#!/usr/bin/env bash
# Build OpenWrt .ipk packages (for OpenWrt 23.05 / 24.10 opkg) without OpenWrt SDK.
# Usage: ./scripts/build-ipk.sh [plugin_version] [out_dir]
# Optional env: CORE_VERSION, YAMABIKO_X64, YAMABIKO_ARM64 to also package yamabiko core .ipk
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-1.3.0}"
OUT_DIR="${2:-$ROOT_DIR/dist}"
CORE_VER="${CORE_VERSION:-}"
mkdir -p "$OUT_DIR"

pack_ipk() {
  local pkg="$1" ver="$2" arch="$3" depends="$4" section="$5" desc="$6" data_dir="$7" conffiles="$8" postinst="$9" prerm="${10}"
  local tmp
  tmp="$(mktemp -d)"
  mkdir -p "$tmp/control" "$tmp/pkg"
  local size
  size="$(du -sk "$data_dir" | awk '{print $1}')"

  cat > "$tmp/control/control" <<EOF
Package: ${pkg}
Version: ${ver}-1
Depends: ${depends}
Section: ${section}
Architecture: ${arch}
Installed-Size: ${size}
Maintainer: Yangrixiao
Description: ${desc}
EOF
  [ -n "$conffiles" ] && printf '%s\n' "$conffiles" > "$tmp/control/conffiles"
  if [ -n "$postinst" ]; then
    printf '%s\n' "$postinst" > "$tmp/control/postinst"
    chmod 755 "$tmp/control/postinst"
  fi
  if [ -n "$prerm" ]; then
    printf '%s\n' "$prerm" > "$tmp/control/prerm"
    chmod 755 "$tmp/control/prerm"
  fi

  printf '2.0\n' > "$tmp/pkg/debian-binary"
  COPYFILE_DISABLE=1 tar --numeric-owner -C "$tmp/control" -czf "$tmp/pkg/control.tar.gz" .
  COPYFILE_DISABLE=1 tar --numeric-owner -C "$data_dir" -czf "$tmp/pkg/data.tar.gz" .

  local out_file="$OUT_DIR/${pkg}_${ver}-1_${arch}.ipk"
  COPYFILE_DISABLE=1 tar --numeric-owner -C "$tmp/pkg" -czf "$out_file" ./debian-binary ./data.tar.gz ./control.tar.gz
  rm -rf "$tmp"
  echo "Built: $out_file"
}

# 1. luci-app-yamabiko (all)
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/data"
cp -a "$ROOT_DIR/files/." "$STAGE/data/"
chmod 755 \
  "$STAGE/data/etc/init.d/yamabiko" \
  "$STAGE/data/etc/uci-defaults/40_luci-yamabiko" \
  "$STAGE/data/usr/bin/yamabiko-watchdog" \
  "$STAGE/data/usr/libexec/yamabiko-update" \
  "$STAGE/data/usr/libexec/rpcd/luci.yamabiko"
chmod 600 "$STAGE/data/etc/config/yamabiko"
chmod 644 \
  "$STAGE/data/lib/upgrade/keep.d/luci-app-yamabiko" \
  "$STAGE/data/usr/share/luci/menu.d/luci-app-yamabiko.json" \
  "$STAGE/data/usr/share/rpcd/acl.d/luci-app-yamabiko.json" \
  "$STAGE/data/www/luci-static/resources/view/yamabiko/"*.js

POSTINST='#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	chmod 600 /etc/config/yamabiko 2>/dev/null || true
	/etc/init.d/yamabiko enable 2>/dev/null || true
	/etc/init.d/rpcd restart 2>/dev/null || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
}
exit 0'

PRERM='#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	/etc/init.d/yamabiko stop 2>/dev/null || true
	/etc/init.d/yamabiko disable 2>/dev/null || true
}
exit 0'

pack_ipk \
  "luci-app-yamabiko" "$VERSION" "all" \
  "libc, luci-base, curl, ca-bundle, kmod-tun, ip-full, nftables-json" "luci" \
  "LuCI management UI for yamabiko (tsubasa): multi-instance SOCKS5, optional TUN gateway with split routing, Mesh networking, core updater and live logs" \
  "$STAGE/data" "/etc/config/yamabiko" "$POSTINST" "$PRERM"

# 2. Optional yamabiko core packages (x86_64 / aarch64_generic)
build_core_ipk() {
  local arch="$1" bin="$2"
  [ -n "$bin" ] && [ -f "$bin" ] && [ -n "$CORE_VER" ] || return 0
  local cstage
  cstage="$(mktemp -d)"
  mkdir -p "$cstage/usr/bin"
  install -m 0755 "$bin" "$cstage/usr/bin/yamabiko"
  pack_ipk \
    "yamabiko" "$CORE_VER" "$arch" \
    "libc, kmod-tun, ip-full, curl, ca-bundle" "net" \
    "Yamabiko client for tsubasa: TCP stream mode, multi-path FEC, split routing and Mesh" \
    "$cstage" "" "" ""
  rm -rf "$cstage"
}

build_core_ipk "x86_64" "${YAMABIKO_X64:-}"
build_core_ipk "aarch64_generic" "${YAMABIKO_ARM64:-}"
