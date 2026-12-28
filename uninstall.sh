#!/usr/bin/env bash
# Uninstall luci-app-yamabiko from an OpenWrt / ImmortalWrt router
# Usage: ./uninstall.sh [root@192.168.1.1]
set -euo pipefail

TARGET="${1:-root@192.168.1.1}"
ssh -o StrictHostKeyChecking=accept-new "$TARGET" '
  /etc/init.d/yamabiko stop 2>/dev/null || true
  /etc/init.d/yamabiko disable 2>/dev/null || true
  rm -f /etc/init.d/yamabiko \
        /usr/bin/yamabiko-watchdog \
        /usr/libexec/yamabiko-update \
        /usr/libexec/rpcd/luci.yamabiko \
        /usr/share/luci/menu.d/luci-app-yamabiko.json \
        /usr/share/rpcd/acl.d/luci-app-yamabiko.json
  rm -rf /www/luci-static/resources/view/yamabiko /var/etc/yamabiko
  /etc/init.d/rpcd restart
  rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
  echo "Uninstalled luci-app-yamabiko (kept /usr/bin/yamabiko and /etc/config/yamabiko)."
'
