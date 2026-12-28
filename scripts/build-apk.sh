#!/usr/bin/env sh
# Build an OpenWrt .apk package (for OpenWrt 25.12+ / SNAPSHOT apk).
# Requires apk-tools 3.x (apk mkpkg), e.g. Alpine edge/3.22+ or apk-tools-static.
# Usage: ./scripts/build-apk.sh [version] [out_dir]
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-1.2.0}"
OUT_DIR="${2:-$ROOT_DIR/dist}"
APK="${APK_BIN:-apk}"
mkdir -p "$OUT_DIR"
OUT_ABS="$(cd "$OUT_DIR" && pwd)"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/data"
cp -a "$ROOT_DIR/files/." "$STAGE/data/"

chmod 755 \
  "$STAGE/data/etc/init.d/yamabiko" \
  "$STAGE/data/usr/bin/yamabiko-watchdog" \
  "$STAGE/data/usr/libexec/yamabiko-update" \
  "$STAGE/data/usr/libexec/rpcd/luci.yamabiko"
chmod 600 "$STAGE/data/etc/config/yamabiko"
chmod 644 \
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
	--info "description:LuCI management UI for yamabiko (tsubasa): multi-instance SOCKS5, optional TUN gateway, Mesh networking, core updater and live logs" \
	--info "license:MIT" \
	--info "maintainer:Yangrixiao" \
	--info "url:https://github.com/Yangrixiao/luci-app-yamabiko" \
	--info "depends:libc luci-base curl ca-bundle" \
	--files "$STAGE/data" \
	--script "post-install:$STAGE/post-install" \
	--output "$OUT_FILE"

echo "Built: $OUT_FILE"
