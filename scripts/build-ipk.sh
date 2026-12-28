#!/usr/bin/env bash
# Build an OpenWrt .ipk package (for OpenWrt 23.05 / 24.10 opkg) without OpenWrt SDK.
# Usage: ./scripts/build-ipk.sh [version] [out_dir]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${1:-1.2.0}"
OUT_DIR="${2:-$ROOT_DIR/dist}"
mkdir -p "$OUT_DIR"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/data" "$STAGE/control" "$STAGE/pkg"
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

SIZE="$(du -sk "$STAGE/data" | awk '{print $1}')"

cat > "$STAGE/control/control" <<EOF
Package: luci-app-yamabiko
Version: ${VERSION}-1
Depends: libc, luci-base, curl, ca-bundle
Section: luci
Architecture: all
Installed-Size: ${SIZE}
Maintainer: Yangrixiao
Description: LuCI management UI for yamabiko (tsubasa): multi-instance SOCKS5, optional TUN gateway, Mesh networking, core updater and live logs
EOF

cat > "$STAGE/control/conffiles" <<'EOF'
/etc/config/yamabiko
EOF

cat > "$STAGE/control/postinst" <<'EOF'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	chmod 600 /etc/config/yamabiko 2>/dev/null || true
	/etc/init.d/yamabiko enable 2>/dev/null || true
	/etc/init.d/rpcd restart 2>/dev/null || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
}
exit 0
EOF
chmod 755 "$STAGE/control/postinst"

cat > "$STAGE/control/prerm" <<'EOF'
#!/bin/sh
[ -n "$IPKG_INSTROOT" ] || {
	/etc/init.d/yamabiko stop 2>/dev/null || true
	/etc/init.d/yamabiko disable 2>/dev/null || true
}
exit 0
EOF
chmod 755 "$STAGE/control/prerm"

printf '2.0\n' > "$STAGE/pkg/debian-binary"
COPYFILE_DISABLE=1 tar --numeric-owner -C "$STAGE/control" -czf "$STAGE/pkg/control.tar.gz" .
COPYFILE_DISABLE=1 tar --numeric-owner -C "$STAGE/data" -czf "$STAGE/pkg/data.tar.gz" .

OUT_FILE="$OUT_DIR/luci-app-yamabiko_${VERSION}-1_all.ipk"
COPYFILE_DISABLE=1 tar --numeric-owner -C "$STAGE/pkg" -czf "$OUT_FILE" ./debian-binary ./data.tar.gz ./control.tar.gz
echo "Built: $OUT_FILE"
