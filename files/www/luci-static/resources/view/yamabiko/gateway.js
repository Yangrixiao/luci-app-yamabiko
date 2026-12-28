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

var callRestart = rpc.declare({
	object: 'luci.yamabiko',
	method: 'restart'
});

function renderBadge(text, bg, fg) {
	return E('span', {
		style: 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;margin-right:6px;background:' + bg + ';color:' + (fg || '#fff') + ';'
	}, text);
}

function formatMem(kb) {
	if (!kb || kb <= 0) return '0 MB';
	return (kb / 1024).toFixed(1) + ' MB';
}

function renderHeader(st, onRestart) {
	var badges = [];
	if (!st.binary_ok) {
		badges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else if (!st.main_enabled || !st.gateway_enabled) {
		badges.push(renderBadge('TUN 网关未启用（默认）', '#607d8b'));
	} else if (st.running) {
		badges.push(renderBadge('TUN 网关运行中 (PID ' + st.pid + ')', '#2e7d32'));
		badges.push(renderBadge('内存: ' + formatMem(st.rss_kb), '#1565c0'));
		if (st.detail && st.detail.active) {
			badges.push(renderBadge('当前出口: ' + st.detail.active, '#00695c'));
		}
	} else {
		badges.push(renderBadge('已启用但未运行（请检查 exits 与密码）', '#d32f2f'));
	}

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:12px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;'
		}, [
			E('div', {}, badges),
			E('div', {}, [
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'click': ui.createHandlerFn(this, onRestart)
				}, '重启 Yamabiko')
			])
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callGatewayStatus().catch(function() {
				return { main_enabled: false, gateway_enabled: false, binary_ok: false, running: false, detail: null };
			})
		]);
	},

	render: function(data) {
		var st = data[1] || {};

		if (!uci.get('yamabiko', 'gateway')) {
			uci.add('yamabiko', 'gateway', 'gateway');
			uci.set('yamabiko', 'gateway', 'enabled', '0');
			uci.set('yamabiko', 'gateway', 'tun_addr', '10.9.0.2/24');
			uci.set('yamabiko', 'gateway', 'domestic', 'cn');
			uci.set('yamabiko', 'gateway', 'dns', '1.1.1.1,8.8.8.8');
			uci.set('yamabiko', 'gateway', 'paths', '4');
			uci.set('yamabiko', 'gateway', 'transport', 'udp');
			uci.set('yamabiko', 'gateway', 'fec', '1');
			uci.set('yamabiko', 'gateway', 'obfs', '1');
		}

		var m = new form.Map('yamabiko', '单实例 TUN 网关 + 国内外分流（可选）',
			'直接由 yamabiko 接管路由器全局 TUN 流量并内置国内直连分流（gateway = true + route.domestic）。⚠️ 如果你已在路由器上使用 honk / dae / mihomo 等透明代理，请保持此处关闭，改用「隧道实例」的 SOCKS5 模式！若同时启用了「Mesh 组网」，TUN 网关会自动复用同一适配器承载 Mesh。');

		var s = m.section(form.NamedSection, 'gateway', 'gateway', 'TUN 网关配置');
		s.addremove = false;
		s.anonymous = false;

		s.tab('basic', '基本与分流');
		s.tab('transport', '传输与高级');

		var o;
		o = s.taboption('basic', form.Flag, 'enabled', '启用单实例 TUN 网关');
		o.rmempty = false;
		o.default = '0';

		o = s.taboption('basic', form.Value, 'exits', '服务端出口列表 (exits)');
		o.placeholder = '如: hk=hk.example.com:15300,jp=jp.example.com:15300';
		o.rmempty = true;
		o.description = '逗号分隔，格式 name=host:port，多节点自动故障转移。';

		o = s.taboption('basic', form.Value, 'password', '预共享密码');
		o.password = true;
		o.rmempty = true;

		o = s.taboption('basic', form.Value, 'tun_addr', 'TUN 内网地址');
		o.default = '10.9.0.2/24';
		o.placeholder = '10.9.0.2/24';
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'domestic', '国内外分流模式 (route.domestic)');
		o.value('cn', '中国大陆直连分流（cn，推荐）');
		o.value('', '全局代理（不分流）');
		o.default = 'cn';

		o = s.taboption('basic', form.Value, 'dns', '上游 DNS（逗号分隔）');
		o.default = '1.1.1.1,8.8.8.8';
		o.placeholder = '1.1.1.1,8.8.8.8';
		o.rmempty = true;

		o = s.taboption('basic', form.Value, 'direct', '额外直连网段 (可选)');
		o.placeholder = '如: 192.168.0.0/16,10.0.0.0/8';
		o.rmempty = true;

		o = s.taboption('transport', form.Value, 'paths', '并发路径');
		o.datatype = 'range(1,16)';
		o.default = '4';
		o.rmempty = false;

		o = s.taboption('transport', form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）');
		o.value('faketcp-auto', 'Fake-TCP 自动回落');
		o.value('faketcp', 'Fake-TCP');
		o.value('auto', 'UDP / TCP 自动');
		o.default = 'udp';

		o = s.taboption('transport', form.Flag, 'fec', '开启 FEC 纠错');
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('transport', form.Flag, 'obfs', '开启混淆 (obfs)');
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('transport', form.Flag, 'streams_udp', '启用 UDP 流模式 (streams.udp)');
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('transport', form.ListValue, 'look', '流量伪装 (可选)');
		o.value('', '无（使用 obfs）');
		o.value('quic', 'Chrome QUIC Initial');
		o.default = '';

		o = s.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名');
		o.placeholder = 'v313.33+ 可留空自动挑选';
		o.rmempty = true;

		o = s.taboption('transport', form.Value, 'max_rate', '上行限速 max-rate (可选)');
		o.placeholder = '如: 50M';
		o.rmempty = true;

		o = s.taboption('transport', form.Value, 'conn_window', '流窗口 conn-window (可选)');
		o.placeholder = '默认 32M';
		o.rmempty = true;

		var self = this;
		var doRestart = function() {
			return callRestart().then(function() {
				ui.addNotification(null, E('p', 'Yamabiko 服务已重启'), 'info');
				setTimeout(function() { window.location.reload(); }, 1000);
			}).catch(function(err) {
				ui.addNotification(null, E('p', '重启失败: ' + (err.message || err)), 'error');
			});
		};

		return m.render().then(function(mapEl) {
			return E('div', {}, [
				renderHeader.call(self, st, doRestart),
				mapEl
			]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestart();
		}).then(function() {
			ui.addNotification(null, E('p', 'TUN 网关设置已保存并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1200);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
