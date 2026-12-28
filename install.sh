#!/usr/bin/env bash
# Deploy luci-app-yamabiko to an OpenWrt / ImmortalWrt router
# Usage: ./install.sh [root@192.168.1.1]
set -euo pipefail

TARGET="${1:-root@192.168.1.1}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

COPYFILE_DISABLE=1 tar -C "$SCRIPT_DIR/files" -czf /tmp/luci-app-yamabiko.tar.gz .
scp -O -o StrictHostKeyChecking=accept-new /tmp/luci-app-yamabiko.tar.gz "$TARGET:/tmp/luci-app-yamabiko.tar.gz"
ssh -o StrictHostKeyChecking=accept-new "$TARGET" '
  set -e
  [ -f /etc/config/yamabiko ] && cp /etc/config/yamabiko /tmp/yamabiko.cfg.bak
  tar -xzf /tmp/luci-app-yamabiko.tar.gz -C /
  [ -f /tmp/yamabiko.cfg.bak ] && mv /tmp/yamabiko.cfg.bak /etc/config/yamabiko
  rm -f /tmp/luci-app-yamabiko.tar.gz
  chmod 755 /etc/init.d/yamabiko \
            /usr/bin/yamabiko-watchdog \
            /usr/libexec/yamabiko-update \
            /usr/libexec/rpcd/luci.yamabiko
  chmod 600 /etc/config/yamabiko
  chmod 644 /lib/upgrade/keep.d/luci-app-yamabiko \
            /usr/share/luci/menu.d/luci-app-yamabiko.json \
            /usr/share/rpcd/acl.d/luci-app-yamabiko.json \
            /www/luci-static/resources/view/yamabiko/*.js
  /etc/init.d/yamabiko enable
  /etc/init.d/rpcd restart
  rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
  echo "Installed luci-app-yamabiko."
'
rm -f /tmp/luci-app-yamabiko.tar.gz
