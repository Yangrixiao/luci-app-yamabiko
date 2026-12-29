#!/usr/bin/env sh
# Build OpenWrt .apk packages (for OpenWrt 25.12+ / SNAPSHOT apk).
# Requires apk-tools 3.x (apk mkpkg), e.g. Alpine edge.
# Usage: ./scripts/build-apk.sh [plugin_version] [out_dir]
# Optional env: CORE_VERSION, YAMABIKO_X64, YAMABIKO_ARM64 to also package yamabiko core .apk
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-1.3.0}"
OUT_DIR="${2:-$ROOT_DIR/dist}"
CORE_VER="${CORE_VERSION:-}"
APK="${APK_BIN:-apk}"
mkdir -p "$OUT_DIR"
OUT_ABS="$(cd "$OUT_DIR" && pwd)"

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

cat > "$STAGE/post-install" <<'EOF'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	chmod 600 /etc/config/yamabiko 2>/dev/null || true
	/etc/init.d/yamabiko enable 2>/dev/null || true
	/etc/init.d/rpcd restart 2>/dev/null || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
}
exit 0
EOF
chmod 755 "$STAGE/post-install"

OUT_FILE="${OUT_ABS}/luci-app-yamabiko-${VERSION}-r1.apk"
"$APK" mkpkg \
	--info "name:luci-app-yamabiko" \
	--info "version:${VERSION}-r1" \
	--info "arch:noarch" \
	--info "description:LuCI management UI for yamabiko (tsubasa): multi-instance SOCKS5, optional TUN gateway with split routing, Mesh networking, core updater and live logs" \
	--info "license:MIT" \
	--info "maintainer:Yangrixiao" \
	--info "url:https://github.com/Yangrixiao/luci-app-yamabiko" \
	--info "depends:libc luci-base curl ca-bundle kmod-tun ip-full nftables-json" \
	--files "$STAGE/data" \
	--script "post-install:$STAGE/post-install" \
	--output "$OUT_FILE"
echo "Built: $OUT_FILE"

build_core_apk() {
	arch="$1"; bin="$2"
	[ -n "$bin" ] && [ -f "$bin" ] && [ -n "$CORE_VER" ] || return 0
	cstage="$(mktemp -d)"
	mkdir -p "$cstage/usr/bin"
	install -m 0755 "$bin" "$cstage/usr/bin/yamabiko"
	out_c="${OUT_ABS}/yamabiko-${CORE_VER}-r1-${arch}.apk"
	"$APK" mkpkg \
		--info "name:yamabiko" \
		--info "version:${CORE_VER}-r1" \
		--info "arch:${arch}" \
		--info "description:Yamabiko client for tsubasa: TCP stream mode, multi-path FEC, split routing and Mesh" \
		--info "license:PolyForm-Noncommercial-1.0.0" \
		--info "maintainer:Yangrixiao" \
		--info "url:https://github.com/AFK-in-RL/yamabiko" \
		--info "depends:libc kmod-tun ip-full curl ca-bundle" \
		--files "$cstage" \
		--output "$out_c"
	rm -rf "$cstage"
	echo "Built: $out_c"
}

build_core_apk "x86_64" "${YAMABIKO_X64:-}"
build_core_apk "aarch64_generic" "${YAMABIKO_ARM64:-}"
