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

function renderStatusHeader(statusData, onRestart) {
	var running = statusData.running_count || 0;
	var enabled = statusData.enabled_count || 0;
	var binOk = statusData.binary_ok !== false;

	var badges = [];
	if (!binOk) {
		badges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else if (running > 0) {
		badges.push(renderBadge('运行中 (' + running + '/' + enabled + ')', '#2e7d32'));
	} else {
		badges.push(renderBadge('已停止 (0/' + enabled + ')', '#9e9e9e'));
	}
	badges.push(renderBadge('总内存: ' + formatMem(statusData.total_rss_kb || 0), '#1565c0'));

	var restartBtn = E('button', {
		'class': 'btn cbi-button cbi-button-action',
		'click': ui.createHandlerFn(this, onRestart)
	}, '一键重启全部实例');

	return E('div', {
		'id': 'yamabiko-status-panel',
		'class': 'cbi-section',
		'style': 'padding:12px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;'
		}, [
			E('div', {}, badges),
			E('div', {}, [ restartBtn ])
		])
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
				return { enabled: false, binary_ok: false, running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] };
			})
		]);
	},

	render: function(data) {
		var statusData = data[1] || {};
		var statusMap = buildStatusMap(statusData);

		var m = new form.Map('yamabiko', 'Yamabiko (tsubasa) 隧道客户端',
			'在路由器本机管理多个 yamabiko SOCKS5 隧道实例（支持 FEC 前向纠错、多路径选优、混淆与 QUIC 伪装），可直接对接 honk / dae / mihomo。');

		var s, o;

		s = m.section(form.NamedSection, 'main', 'global', '全局设置');
		s.addremove = false;
		s.anonymous = false;

		o = s.option(form.Flag, 'enabled', '启用 Yamabiko 服务');
		o.rmempty = false;
		o.default = '1';

		o = s.option(form.Value, 'binary', '二进制路径');
		o.default = '/usr/bin/yamabiko';
		o.placeholder = '/usr/bin/yamabiko';
		o.rmempty = false;

		s = m.section(form.GridSection, 'instance', '隧道实例列表');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.nodescriptions = true;

		o = s.option(form.Flag, 'enabled', '启用');
		o.rmempty = false;
		o.default = '1';
		o.editable = true;

		o = s.option(form.Value, 'name', '名称');
		o.placeholder = '如: node-a';
		o.rmempty = false;

		o = s.option(form.Value, 'server', '服务端地址:端口');
		o.placeholder = '如: example.com:15300';
		o.rmempty = false;

		o = s.option(form.Value, 'password', '预共享密码');
		o.password = true;
		o.modalonly = true;
		o.rmempty = false;

		o = s.option(form.Value, 'socks_listen', 'SOCKS5 监听');
		o.placeholder = '127.0.0.1:10808';
		o.default = '127.0.0.1:10808';
		o.rmempty = false;

		o = s.option(form.Value, 'paths', '并发路径');
		o.datatype = 'range(1,16)';
		o.default = '4';
		o.placeholder = '4';
		o.rmempty = false;

		o = s.option(form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）');
		o.value('faketcp-auto', 'Fake-TCP 自动回落');
		o.value('faketcp', 'Fake-TCP');
		o.value('auto', 'UDP / TCP 自动');
		o.default = 'udp';
		o.modalonly = true;

		o = s.option(form.Flag, 'fec', '开启 FEC 纠错');
		o.default = '1';
		o.rmempty = false;
		o.modalonly = true;

		o = s.option(form.Flag, 'obfs', '开启混淆 (obfs)');
		o.default = '1';
		o.rmempty = false;
		o.modalonly = true;

		o = s.option(form.ListValue, 'look', '流量伪装 (可选)');
		o.value('', '无（使用 obfs）');
		o.value('quic', 'Chrome QUIC Initial');
		o.default = '';
		o.modalonly = true;

		o = s.option(form.Value, 'look_name', 'QUIC 伪装域名');
		o.placeholder = '仅 look=quic 时填写，如 www.cloudflare.com';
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

		var self = this;
		var doRestart = function() {
			return callRestart().then(function() {
				ui.addNotification(null, E('p', 'Yamabiko 全部实例已重启'), 'info');
				window.location.reload();
			}).catch(function(err) {
				ui.addNotification(null, E('p', '重启失败: ' + (err.message || err)), 'error');
			});
		};

		return m.render().then(function(mapEl) {
			var header = renderStatusHeader.call(self, statusData, doRestart);
			return E('div', {}, [ header, mapEl ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestart();
		}).then(function() {
			ui.addNotification(null, E('p', '配置已保存并重启 Yamabiko 实例'), 'info');
			window.location.reload();
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
