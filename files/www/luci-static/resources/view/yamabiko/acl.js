'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callGatewayStatus = rpc.declare({
	object: 'luci.yamabiko',
	method: 'gateway_status'
});

var callRestartRender = rpc.declare({
	object: 'luci.yamabiko',
	method: 'restart_render'
});

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callGatewayStatus().catch(function() {
				return { lan_hosts: [] };
			})
		]);
	},

	render: function(data) {
		var gw = data[1] || {};
		var lanHosts = (gw && Array.isArray(gw.lan_hosts)) ? gw.lan_hosts : [];

		if (!uci.get('yamabiko', 'gateway')) {
			uci.add('yamabiko', 'gateway', 'gateway');
			uci.set('yamabiko', 'gateway', 'enabled', '0');
			uci.set('yamabiko', 'gateway', 'open_firewall', '1');
		}

		var m = new form.Map('yamabiko', 'Yamabiko 访问控制',
			'统一管理哪些局域网设备可以经过 Yamabiko 服务（白名单或黑名单），以及 TUN 网关的防火墙转发、NAT 与 MSS 钳制策略。');

		var s = m.section(form.NamedSection, 'main', 'global', '内网 IP 访问控制');
		s.addremove = false;
		s.anonymous = false;

		var o;
		o = s.option(form.ListValue, 'lan_acl_mode', '访问控制模式');
		o.value('off', '不限制（全部内网设备均可经过服务）');
		o.value('allow', '白名单模式（仅列表内 IP 经过服务，其余直连 WAN）');
		o.value('deny', '黑名单模式（列表内 IP 绕过直连 WAN，其余经过服务）');
		o.default = 'off';
		o.rmempty = false;

		o = s.option(form.DynamicList, 'lan_acl_ips', '内网 IP / 网段列表');
		o.placeholder = '如: 10.0.0.2 或 192.168.1.0/24';
		o.datatype = 'ip4addr';
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '支持单个 IPv4 或 CIDR 网段，也可直接从下拉列表选择当前路由器 DHCP 租约中的设备。';
		for (var h = 0; h < lanHosts.length; h++) {
			var label = lanHosts[h].ip + (lanHosts[h].name ? (' (' + lanHosts[h].name + ')') : '');
			o.value(lanHosts[h].ip, label);
		}

		o = s.option(form.Flag, 'lan_acl_gateway', '作用于 TUN 网关');
		o.default = '1';
		o.rmempty = false;
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');

		o = s.option(form.Flag, 'lan_acl_socks', '作用于局域网 SOCKS5 端口');
		o.default = '0';
		o.rmempty = false;
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '仅限制监听非 127.0.0.1（如 0.0.0.0:10808）的 SOCKS5 端口入站访问，始终放行本机 127.0.0.1。';

		var s2 = m.section(form.NamedSection, 'gateway', 'gateway', 'TUN 网关防火墙');
		s2.addremove = false;
		s2.anonymous = false;

		o = s2.option(form.Flag, 'open_firewall', '自动配置防火墙转发 / NAT / MSS 钳制');
		o.default = '1';
		o.rmempty = false;
		o.description = '仅在 TUN 网关启动时挂载独立 nftables 表（并放行 fw4 forward），停止时自动清理。';

		return m.render();
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestartRender();
		}).then(function() {
			ui.addNotification(null, E('p', '访问控制规则已写入 config.toml 并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1000);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
