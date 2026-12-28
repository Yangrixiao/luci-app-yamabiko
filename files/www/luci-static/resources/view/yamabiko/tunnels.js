'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.yamabiko',
	method: 'status'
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

function buildStatusMap(statusData) {
	var map = {};
	var list = (statusData && Array.isArray(statusData.instances)) ? statusData.instances : [];
	for (var i = 0; i < list.length; i++) {
		map[list[i].section] = list[i];
	}
	return map;
}

function nextAvailableListen() {
	var maxPort = 10807;
	var sections = uci.sections('yamabiko', 'instance');
	for (var i = 0; i < sections.length; i++) {
		var listen = sections[i].socks_listen || '';
		var idx = listen.lastIndexOf(':');
		if (idx !== -1) {
			var p = parseInt(listen.slice(idx + 1), 10);
			if (!isNaN(p) && p > maxPort) maxPort = p;
		}
	}
	return '127.0.0.1:' + (maxPort + 1);
}

function renderStatusHeader(statusData) {
	var running = statusData.running_count || 0;
	var enabled = statusData.enabled_count || 0;
	var badges = [];

	if (!statusData.enabled) {
		badges.push(renderBadge('总服务已停用（请前往「概览与全局」开启）', '#d32f2f'));
	} else if (!statusData.tunnels_enabled) {
		badges.push(renderBadge('隧道实例模块已关闭', '#757575'));
	} else if (running > 0) {
		badges.push(renderBadge('运行中 (' + running + '/' + enabled + ')', '#2e7d32'));
		badges.push(renderBadge('SOCKS5 内存: ' + formatMem(statusData.total_rss_kb || 0), '#1565c0'));
	} else {
		badges.push(renderBadge('未运行 (0/' + enabled + ')', '#9e9e9e'));
	}

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:10px 16px;margin-bottom:14px;'
	}, [
		E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;' }, badges)
	]);
}

function formatInstStatus(st) {
	if (!st) return E('span', { 'style': 'color:#888;' }, '待启动');
	if (!st.enabled) return renderBadge('已禁用', '#9e9e9e');
	if (st.running && st.listening) {
		return E('div', {}, [
			renderBadge('已就绪', '#2e7d32'),
			E('div', { 'style': 'font-size:12px;opacity:0.8;margin-top:3px;' },
				'PID ' + st.pid + ' · ' + formatMem(st.rss_kb) + ' · ' + (st.paths || 1) + ' 路径')
		]);
	}
	if (st.running && !st.listening) {
		return E('div', {}, [
			renderBadge('握手中…', '#ed6c02'),
			E('div', { 'style': 'font-size:12px;opacity:0.8;margin-top:3px;' },
				'PID ' + st.pid + ' · 等待对端握手')
		]);
	}
	return renderBadge('未运行', '#d32f2f');
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callStatus().catch(function() {
				return { enabled: false, tunnels_enabled: true, binary_ok: false, running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] };
			})
		]);
	},

	render: function(data) {
		var statusData = data[1] || {};
		var statusMap = buildStatusMap(statusData);

		var m = new form.Map('yamabiko', '隧道实例（SOCKS5 / HTTP 模式）',
			'独立子模块：在路由器本机运行多个 yamabiko SOCKS5/HTTP 代理实例（不建 TUN、不改路由与 DNS），可直接对接 honk / dae / mihomo 等代理内核。');

		var s, o;

		s = m.section(form.NamedSection, 'main', 'global', '模块开关');
		s.addremove = false;
		s.anonymous = false;

		o = s.option(form.Flag, 'tunnels_enabled', '启用隧道实例模块');
		o.rmempty = false;
		o.default = '1';
		o.description = '关闭后将停止下方全部 SOCKS5 实例，不影响「TUN 网关」或「Mesh 组网」独立运行。';

		s = m.section(form.GridSection, 'instance', '实例列表');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.nodescriptions = true;

		s.tab('basic', '基本配置');
		s.tab('transport', '传输与伪装');
		s.tab('advanced', '高级参数');

		o = s.taboption('basic', form.Flag, 'enabled', '启用');
		o.rmempty = false;
		o.default = '1';
		o.editable = true;

		o = s.taboption('basic', form.Value, 'name', '名称');
		o.placeholder = '如: node-a';
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'server', '服务端地址:端口');
		o.placeholder = '如: example.com:15300';
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'password', '预共享密码');
		o.password = true;
		o.modalonly = true;
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'socks_listen', 'SOCKS5 监听');
		o.placeholder = '127.0.0.1:10808';
		o.default = nextAvailableListen();
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'paths', '并发路径');
		o.datatype = 'range(1,16)';
		o.default = '4';
		o.placeholder = '4';
		o.rmempty = false;

		o = s.taboption('transport', form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）');
		o.value('faketcp-auto', 'Fake-TCP 自动回落');
		o.value('faketcp', 'Fake-TCP');
		o.value('auto', 'UDP / TCP 自动');
		o.default = 'udp';
		o.modalonly = true;

		o = s.taboption('transport', form.Flag, 'fec', '开启 FEC 纠错');
		o.default = '1';
		o.rmempty = false;
		o.modalonly = true;

		o = s.taboption('transport', form.Flag, 'obfs', '开启混淆');
		o.default = '1';
		o.rmempty = false;
		o.modalonly = true;

		o = s.taboption('transport', form.ListValue, 'look', '流量伪装');
		o.value('', '无（使用 obfs）');
		o.value('quic', 'Chrome QUIC Initial');
		o.default = '';
		o.modalonly = true;

		o = s.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名');
		o.placeholder = 'v313.33+ 可留空自动挑选，或如 www.cloudflare.com';
		o.modalonly = true;
		o.rmempty = true;

		o = s.taboption('advanced', form.Value, 'extra_exits', '备用出口列表');
		o.placeholder = '逗号分隔，如: bak1=b1.example.com:15300,bak2=b2.example.com:15300';
		o.modalonly = true;
		o.rmempty = true;
		o.description = '同一实例共享密码下的备用服务端，主节点不可用时自动故障转移。';

		o = s.taboption('advanced', form.Flag, 'streams_udp', '启用 UDP 流模式');
		o.default = '0';
		o.rmempty = false;
		o.modalonly = true;
		o.description = '需服务端 312.25+ 支持，对 HTTP/3 / QUIC 传输有加速与保护效果。';

		o = s.taboption('advanced', form.Value, 'max_rate', '上行限速');
		o.placeholder = '如: 50M（留空不限）';
		o.modalonly = true;
		o.rmempty = true;

		o = s.taboption('advanced', form.Value, 'conn_window', '流窗口大小');
		o.placeholder = '默认 32M，低内存设备可设 8M 或 16M';
		o.modalonly = true;
		o.rmempty = true;

		o = s.option(form.DummyValue, '_status', '实时状态');
		o.modalonly = false;
		o.textvalue = function(section_id) {
			return formatInstStatus(statusMap[section_id]);
		};
		o.renderWidget = function(section_id) {
			return formatInstStatus(statusMap[section_id]);
		};

		return m.render().then(function(mapEl) {
			return E('div', {}, [ renderStatusHeader(statusData), mapEl ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestart();
		}).then(function() {
			ui.addNotification(null, E('p', '隧道实例配置已保存并应用'), 'info');
			window.location.reload();
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
