'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callStatus = rpc.declare({ object: 'luci.yamabiko', method: 'status' });
var callGatewayStatus = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_status' });
var callMeshStatus = rpc.declare({ object: 'luci.yamabiko', method: 'mesh_status' });
var callConfigList = rpc.declare({ object: 'luci.yamabiko', method: 'config_list' });
var callGatewaySwitch = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_switch', params: [ 'exit', 'lane' ] });
var callRestart = rpc.declare({ object: 'luci.yamabiko', method: 'restart' });
var callCheckUpdate = rpc.declare({ object: 'luci.yamabiko', method: 'check_update' });
var callDoUpdate = rpc.declare({ object: 'luci.yamabiko', method: 'do_update' });

function renderBadge(text, bg, fg) {
	return E('span', {
		style: 'display:inline-block;padding:3px 10px;border-radius:10px;font-size:12px;font-weight:600;margin-right:8px;margin-bottom:4px;background:' + bg + ';color:' + (fg || '#fff') + ';'
	}, text);
}

function formatMem(kb) {
	if (!kb || kb <= 0) return '0 MB';
	return (kb / 1024).toFixed(1) + ' MB';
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

function renderDashboard(st, gw, ms, cfg, onRestart) {
	var topBadges = [];
	if (!st.binary_ok) {
		topBadges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else {
		topBadges.push(renderBadge('核心 v' + (st.version || '未知'), '#37474f'));
	}

	var adapterRss = (gw && gw.running) ? (gw.rss_kb || 0) : ((ms && ms.running) ? (ms.rss_kb || 0) : 0);
	var totalRss = (st.total_rss_kb || 0) + adapterRss;
	topBadges.push(renderBadge('总内存: ' + formatMem(totalRss), '#1565c0'));

	var subBadges = [];
	if (!st.tunnels_enabled) {
		subBadges.push(renderBadge('SOCKS5 实例: 已关闭', '#757575'));
	} else if ((st.running_count || 0) > 0) {
		subBadges.push(renderBadge('SOCKS5 实例: 运行中 (' + st.running_count + '/' + (st.enabled_count || 0) + ')', '#2e7d32'));
	} else {
		subBadges.push(renderBadge('SOCKS5 实例: 未运行 (0/' + (st.enabled_count || 0) + ')', '#ed6c02'));
	}

	if (cfg && cfg.custom_enabled) {
		subBadges.push(renderBadge(cfg.custom_running ? 'config.toml 模式: 运行中' : 'config.toml 模式: 未运行', cfg.custom_running ? '#2e7d32' : '#ed6c02'));
	} else if (!gw.gateway_enabled) {
		subBadges.push(renderBadge('TUN 网关: 已关闭', '#757575'));
	} else if (gw.running) {
		var exitName = (gw.detail && gw.detail.active) ? (' · ' + gw.detail.active) : '';
		subBadges.push(renderBadge('TUN 网关: 运行中' + exitName, '#2e7d32'));
	} else {
		subBadges.push(renderBadge('TUN 网关: 未运行', '#d32f2f'));
	}

	if (!ms.mesh_enabled && !(cfg && cfg.custom_enabled)) {
		subBadges.push(renderBadge('Mesh 组网: 已关闭', '#757575'));
	} else if (ms.running && ms.mesh && ms.mesh.state === 'in') {
		var cnt = Array.isArray(ms.mesh.nodes) ? ms.mesh.nodes.length : 0;
		subBadges.push(renderBadge('Mesh 组网: 已入网 (' + cnt + ' 节点)', '#00695c'));
	} else if (ms.running) {
		subBadges.push(renderBadge('Mesh 组网: 待入网', '#ed6c02'));
	} else {
		subBadges.push(renderBadge('Mesh 组网: 未运行', '#d32f2f'));
	}

	var rightBtns = [];
	if (gw && gw.running && gw.detail && Array.isArray(gw.detail.exits) && gw.detail.exits.length > 0) {
		var swSel = E('select', { 'class': 'cbi-input-select', 'style': 'margin-right:6px;' },
			gw.detail.exits.map(function(n) {
				var opt = E('option', { 'value': n }, n);
				if (gw.detail.active === n) opt.selected = true;
				return opt;
			})
		);
		rightBtns.push(swSel);
		rightBtns.push(E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'style': 'margin-right:8px;',
			'click': ui.createHandlerFn(this, function() {
				var target = swSel.value;
				return callGatewaySwitch(target, '').then(function(res) {
					if (res && res.ok) {
						ui.addNotification(null, E('p', '已无缝热切换主出口至 ' + target), 'info');
						setTimeout(function() { window.location.reload(); }, 800);
					} else {
						ui.addNotification(null, E('p', '热切换失败: ' + ((res && res.error) || '未知错误')), 'error');
					}
				});
			})
		}, '热切换出口'));
	}

	rightBtns.push(E('button', {
		'class': 'btn cbi-button',
		'style': 'margin-right:8px;',
		'click': ui.createHandlerFn(this, handleCheckCoreUpdate)
	}, '检查核心更新'));
	rightBtns.push(E('button', {
		'class': 'btn cbi-button cbi-button-action',
		'click': ui.createHandlerFn(this, onRestart)
	}, '重启服务'));

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:14px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;'
		}, [
			E('div', {}, topBadges),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;' }, rightBtns)
		]),
		E('div', { 'style': 'padding-top:8px;border-top:1px solid rgba(128,128,128,0.2);' }, [
			E('span', { 'style': 'font-size:12px;opacity:0.75;margin-right:8px;' }, '运行状态：'),
			E('span', {}, subBadges)
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callStatus().catch(function() { return { tunnels_enabled: true, binary_ok: false, version: '', running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] }; }),
			callGatewayStatus().catch(function() { return { gateway_enabled: false, running: false, rss_kb: 0, detail: null }; }),
			callMeshStatus().catch(function() { return { mesh_enabled: false, running: false, rss_kb: 0, mesh: null }; }),
			callConfigList().catch(function() { return { custom_enabled: false, custom_running: false }; })
		]);
	},

	render: function(data) {
		var st = data[1] || {};
		var gw = data[2] || {};
		var ms = data[3] || {};
		var cfg = data[4] || {};

		var m = new form.Map('yamabiko', 'Yamabiko 基本设置',
			'在此查看服务总览、检查更新核心并控制各功能模块。SOCKS5 实例、TUN 网关、Mesh 组网与自定义 config.toml 均可按需独立启停。');

		var s = m.section(form.NamedSection, 'main', 'global', '基础与模式设置');
		s.addremove = false;
		s.anonymous = false;

		var o;
		o = s.option(form.Flag, 'tunnels_enabled', '启用 SOCKS5 隧道实例');
		o.rmempty = false;
		o.default = '1';
		o.description = '在「节点与分流 → SOCKS5 实例」中管理多个本地代理端口，可对接 honk / dae / nikki，不修改系统路由。';

		o = s.option(form.Flag, 'custom_enabled', '启用自定义配置文件 (/etc/yamabiko/config.toml)');
		o.rmempty = false;
		o.default = '0';
		o.description = '开启后直接使用「配置文件」页维护的 /etc/yamabiko/config.toml 启动主实例（替代 TUN 网关与 Mesh 的表单生成逻辑）。';

		o = s.option(form.Value, 'binary', '核心二进制路径');
		o.default = '/usr/bin/yamabiko';
		o.placeholder = '/usr/bin/yamabiko';
		o.rmempty = false;

		o = s.option(form.Flag, 'verbose', '详细日志 (-v)');
		o.default = '0';
		o.rmempty = false;
		o.description = '排障时可临时开启，在「运行日志」查看详细握手与选路信息。';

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
				renderDashboard.call(self, st, gw, ms, cfg, doRestart),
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
			ui.addNotification(null, E('p', '基本设置已保存并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1000);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
