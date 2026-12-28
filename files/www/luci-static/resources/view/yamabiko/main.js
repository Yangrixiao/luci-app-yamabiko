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

var callCheckUpdate = rpc.declare({
	object: 'luci.yamabiko',
	method: 'check_update'
});

var callDoUpdate = rpc.declare({
	object: 'luci.yamabiko',
	method: 'do_update'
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

function handleCheckCoreUpdate() {
	ui.showModal('检查 Yamabiko 核心更新', [
		E('p', { 'class': 'spinning' }, '正在通过 GitHub API 检查最新版本…')
	]);

	return callCheckUpdate().then(function(res) {
		if (!res || !res.ok) {
			ui.showModal('检查更新失败', [
				E('p', { 'style': 'color:#d32f2f;' }, (res && res.error) || '未知错误'),
				E('div', { 'class': 'right' }, [
					E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, '关闭')
				])
			]);
			return;
		}

		var rows = [
			E('p', {}, [ '当前版本：', E('strong', {}, res.current || '未安装'), '（架构：' + res.arch + '）' ]),
			E('p', {}, [ '最新版本：', E('strong', {}, res.latest), res.published_at ? (' · 发布于 ' + res.published_at) : '' ])
		];
		if (res.proxy) {
			rows.push(E('p', { 'style': 'font-size:12px;opacity:0.75;' }, '下载通道：' + res.proxy + '（不可用时自动回落直连）'));
		}

		var btns = [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '关闭')
		];

		if (res.has_update) {
			rows.push(E('p', { 'style': 'color:#2e7d32;font-weight:600;' }, '发现新版本！更新将自动校验 SHA256、备份旧版为 .bak 并重启服务。'));
			btns.push(E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					ui.showModal('正在更新核心', [
						E('p', { 'class': 'spinning' }, '正在下载并校验 yamabiko ' + res.latest + '，请稍候（约 10～30 秒）…')
					]);
					callDoUpdate().then(function(ures) {
						ui.hideModal();
						if (ures && ures.ok) {
							ui.addNotification(null, E('p', ures.message || ('已更新至 ' + ures.current)), 'info');
							setTimeout(function() { window.location.reload(); }, 1500);
						} else {
							ui.addNotification(null, E('p', '核心更新失败: ' + ((ures && ures.error) || '未知错误')), 'error');
						}
					}).catch(function(err) {
						ui.hideModal();
						ui.addNotification(null, E('p', '核心更新异常: ' + (err.message || err)), 'error');
					});
				}
			}, '立即更新至 ' + res.latest));
		} else {
			rows.push(E('p', { 'style': 'color:#2e7d32;' }, '当前已是最新版本，无需更新。'));
		}

		rows.push(E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, btns));
		ui.showModal('Yamabiko 核心版本检查', rows);
	}).catch(function(err) {
		ui.hideModal();
		ui.addNotification(null, E('p', '检查更新异常: ' + (err.message || err)), 'error');
	});
}

function renderStatusHeader(statusData, onRestart) {
	var running = statusData.running_count || 0;
	var enabled = statusData.enabled_count || 0;
	var binOk = statusData.binary_ok !== false;

	var badges = [];
	if (!binOk) {
		badges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else {
		if (statusData.version) {
			badges.push(renderBadge('核心 v' + statusData.version, '#37474f'));
		}
		if (running > 0) {
			badges.push(renderBadge('运行中 (' + running + '/' + enabled + ')', '#2e7d32'));
		} else {
			badges.push(renderBadge('已停止 (0/' + enabled + ')', '#9e9e9e'));
		}
	}
	badges.push(renderBadge('总内存: ' + formatMem(statusData.total_rss_kb || 0), '#1565c0'));

	var updateBtn = E('button', {
		'class': 'btn cbi-button',
		'style': 'margin-right:8px;',
		'click': ui.createHandlerFn(this, handleCheckCoreUpdate)
	}, '检查核心更新');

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
			E('div', {}, [ updateBtn, restartBtn ])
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
				return { enabled: false, binary_ok: false, version: '', running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] };
			})
		]);
	},

	render: function(data) {
		var statusData = data[1] || {};
		var statusMap = buildStatusMap(statusData);

		var m = new form.Map('yamabiko', 'Yamabiko (tsubasa) 隧道客户端',
			'在路由器本机管理多个 yamabiko SOCKS5 / HTTP 隧道实例（支持 FEC 前向纠错、多路径选优、混淆与 QUIC 伪装），可直接对接 honk / dae / mihomo；内置 GOMEMLIMIT 内存保护与 DDNS 自愈看门狗。');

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

		o = s.option(form.Flag, 'verbose', '详细日志 (-v)');
		o.default = '0';
		o.rmempty = false;
		o.description = '排障时可临时开启，在「运行日志」标签页查看详细握手与选路信息。';

		s = m.section(form.GridSection, 'instance', '隧道实例列表');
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

		o = s.taboption('transport', form.Flag, 'obfs', '开启混淆 (obfs)');
		o.default = '1';
		o.rmempty = false;
		o.modalonly = true;

		o = s.taboption('transport', form.ListValue, 'look', '流量伪装 (可选)');
		o.value('', '无（使用 obfs）');
		o.value('quic', 'Chrome QUIC Initial');
		o.default = '';
		o.modalonly = true;

		o = s.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名');
		o.placeholder = 'v313.33+ 可留空自动挑选，或如 www.cloudflare.com';
		o.modalonly = true;
		o.rmempty = true;

		o = s.taboption('advanced', form.Value, 'extra_exits', '备用出口列表 (可选)');
		o.placeholder = '逗号分隔，如: bak1=b1.example.com:15300,bak2=b2.example.com:15300';
		o.modalonly = true;
		o.rmempty = true;
		o.description = '同一实例共享密码下的备用服务端，主节点不可用时自动故障转移。';

		o = s.taboption('advanced', form.Flag, 'streams_udp', '启用 UDP 流模式 (streams.udp)');
		o.default = '0';
		o.rmempty = false;
		o.modalonly = true;
		o.description = '需服务端 312.25+ 支持，对 HTTP/3 / QUIC 传输有加速与保护效果。';

		o = s.taboption('advanced', form.Value, 'max_rate', '上行限速 max-rate (可选)');
		o.placeholder = '如: 50M（留空不限）';
		o.modalonly = true;
		o.rmempty = true;

		o = s.taboption('advanced', form.Value, 'conn_window', '流窗口 conn-window (可选)');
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
