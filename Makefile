include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-yamabiko
PKG_VERSION:=1.9.6
PKG_RELEASE:=1
PKG_LICENSE:=MIT
PKG_MAINTAINER:=Yangrixiao

include $(INCLUDE_DIR)/package.mk

define Package/$(PKG_NAME)
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI support for Yamabiko (tsubasa client)
  PKGARCH:=all
  DEPENDS:=+luci-base +curl +ca-bundle +kmod-tun +ip-full +nftables-json
endef

define Package/$(PKG_NAME)/description
  LuCI management UI for yamabiko (tsubasa): multi-instance SOCKS5, optional TUN gateway with split routing, Mesh networking, core updater and live logs
endef

define Package/$(PKG_NAME)/conffiles
/etc/config/yamabiko
endef

define Build/Prepare
endef

define Build/Configure
endef

define Build/Compile
endef

define Package/$(PKG_NAME)/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d $(1)/etc/uci-defaults $(1)/lib/upgrade/keep.d \
		$(1)/usr/bin $(1)/usr/libexec/rpcd \
		$(1)/usr/share/luci/menu.d $(1)/usr/share/rpcd/acl.d \
		$(1)/www/luci-static/resources/view/yamabiko

	$(INSTALL_CONF) ./files/etc/config/yamabiko $(1)/etc/config/yamabiko
	chmod 0600 $(1)/etc/config/yamabiko
	$(INSTALL_BIN) ./files/etc/init.d/yamabiko $(1)/etc/init.d/yamabiko
	$(INSTALL_BIN) ./files/etc/uci-defaults/40_luci-yamabiko $(1)/etc/uci-defaults/40_luci-yamabiko
	$(INSTALL_DATA) ./files/lib/upgrade/keep.d/luci-app-yamabiko $(1)/lib/upgrade/keep.d/luci-app-yamabiko
	$(INSTALL_BIN) ./files/usr/bin/yamabiko-watchdog $(1)/usr/bin/yamabiko-watchdog
	$(INSTALL_BIN) ./files/usr/libexec/yamabiko-update $(1)/usr/libexec/yamabiko-update
	$(INSTALL_BIN) ./files/usr/libexec/rpcd/luci.yamabiko $(1)/usr/libexec/rpcd/luci.yamabiko
	$(INSTALL_DATA) ./files/usr/share/luci/menu.d/luci-app-yamabiko.json $(1)/usr/share/luci/menu.d/luci-app-yamabiko.json
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/luci-app-yamabiko.json $(1)/usr/share/rpcd/acl.d/luci-app-yamabiko.json
	$(INSTALL_DATA) ./files/www/luci-static/resources/view/yamabiko/*.js $(1)/www/luci-static/resources/view/yamabiko/
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	chmod 600 /etc/config/yamabiko 2>/dev/null || true
	/etc/init.d/yamabiko enable 2>/dev/null || true
	/etc/init.d/rpcd restart 2>/dev/null || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache
}
exit 0
endef

define Package/$(PKG_NAME)/prerm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	/etc/init.d/yamabiko stop 2>/dev/null || true
	/etc/init.d/yamabiko disable 2>/dev/null || true
}
exit 0
endef

$(eval $(call BuildPackage,$(PKG_NAME)))
