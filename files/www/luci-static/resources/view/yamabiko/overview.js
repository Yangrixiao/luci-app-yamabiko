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

var callGatewayStatus = rpc.declare({
	object: 'luci.yamabiko',
	method: 'gateway_status'
});

var callMeshStatus = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_status'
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

function renderOverviewCard(st, gw, ms, onRestart) {
	var topBadges = [];
	if (!st.binary_ok) {
		topBadges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else {
		topBadges.push(renderBadge('核心 v' + (st.version || '未知'), '#37474f'));
		topBadges.push(renderBadge(st.enabled ? '总服务: 已启用' : '总服务: 已停用', st.enabled ? '#2e7d32' : '#9e9e9e'));
	}

	// Calculate total memory without double-counting shared TUN/Mesh process
	var adapterRss = (gw && gw.running) ? (gw.rss_kb || 0) : ((ms && ms.running) ? (ms.rss_kb || 0) : 0);
	var totalRss = (st.total_rss_kb || 0) + adapterRss;
	topBadges.push(renderBadge('总内存: ' + formatMem(totalRss), '#1565c0'));

	// 3 submodule status cards
	var subBadges = [];
	if (!st.enabled || !st.tunnels_enabled) {
		subBadges.push(renderBadge('隧道实例: 已关闭', '#757575'));
	} else if ((st.running_count || 0) > 0) {
		subBadges.push(renderBadge('隧道实例: 运行中 (' + st.running_count + '/' + (st.enabled_count || 0) + ')', '#2e7d32'));
	} else {
		subBadges.push(renderBadge('隧道实例: 未运行 (0/' + (st.enabled_count || 0) + ')', '#ed6c02'));
	}

	if (!st.enabled || !gw.gateway_enabled) {
		subBadges.push(renderBadge('TUN 网关: 已关闭', '#757575'));
	} else if (gw.running) {
		var exitName = (gw.detail && gw.detail.active) ? (' · ' + gw.detail.active) : '';
		subBadges.push(renderBadge('TUN 网关: 运行中' + exitName, '#2e7d32'));
	} else {
		subBadges.push(renderBadge('TUN 网关: 未运行', '#d32f2f'));
	}

	if (!st.enabled || !ms.mesh_enabled) {
		subBadges.push(renderBadge('Mesh 组网: 已关闭', '#757575'));
	} else if (ms.running && ms.mesh && ms.mesh.state === 'in') {
		var cnt = Array.isArray(ms.mesh.nodes) ? ms.mesh.nodes.length : 0;
		subBadges.push(renderBadge('Mesh 组网: 已入网 (' + cnt + ' 节点)', '#00695c'));
	} else if (ms.running) {
		subBadges.push(renderBadge('Mesh 组网: 待入网', '#ed6c02'));
	} else {
		subBadges.push(renderBadge('Mesh 组网: 未运行', '#d32f2f'));
	}

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:14px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;'
		}, [
			E('div', {}, topBadges),
			E('div', {}, [
				E('button', {
					'class': 'btn cbi-button',
					'style': 'margin-right:8px;',
					'click': ui.createHandlerFn(this, handleCheckCoreUpdate)
				}, '检查核心更新'),
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'click': ui.createHandlerFn(this, onRestart)
				}, '重启服务')
			])
		]),
		E('div', { 'style': 'padding-top:8px;border-top:1px solid rgba(128,128,128,0.2);' }, [
			E('span', { 'style': 'font-size:12px;opacity:0.75;margin-right:8px;' }, '子模块状态：'),
			E('span', {}, subBadges)
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callStatus().catch(function() {
				return { enabled: false, tunnels_enabled: true, binary_ok: false, version: '', running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] };
			}),
			callGatewayStatus().catch(function() {
				return { gateway_enabled: false, running: false, rss_kb: 0, lan_hosts: [] };
			}),
			callMeshStatus().catch(function() {
				return { mesh_enabled: false, running: false, rss_kb: 0, mesh: null };
			})
		]);
	},

	render: function(data) {
		var st = data[1] || {};
		var gw = data[2] || {};
		var ms = data[3] || {};

		var m = new form.Map('yamabiko', 'Yamabiko 概览与全局设置',
			'在此统一控制服务总开关、核心升级与内网 IP 访问控制。「隧道实例」「TUN 网关」「Mesh 组网」三个子模块各自拥有独立开关，可任选单个启用或自由组合。');

		var s = m.section(form.NamedSection, 'main', 'global', '全局配置');
		s.addremove = false;
		s.anonymous = false;

		s.tab('general', '全局参数');
		s.tab('acl', '内网 IP 控制');

		var o;
		o = s.taboption('general', form.Flag, 'enabled', '启用 Yamabiko 服务（总开关）');
		o.rmempty = false;
		o.default = '1';
		o.description = '关闭总开关将停止全部子模块（隧道实例、TUN 网关、Mesh 组网）。';

		o = s.taboption('general', form.Value, 'binary', '核心二进制路径');
		o.default = '/usr/bin/yamabiko';
		o.placeholder = '/usr/bin/yamabiko';
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'verbose', '详细日志 (-v)');
		o.default = '0';
		o.rmempty = false;
		o.description = '排障时可临时开启，在「运行日志」标签页查看详细握手与选路信息。';

		o = s.taboption('acl', form.ListValue, 'lan_acl_mode', '内网 IP 访问控制模式');
		o.value('off', '不限制（全部内网设备均可经过服务）');
		o.value('allow', '白名单模式（仅下方列表 IP 经过服务，其余直连 WAN）');
		o.value('deny', '黑名单模式（下方列表 IP 绕过直连 WAN，其余经过服务）');
		o.default = 'off';
		o.rmempty = false;

		o = s.taboption('acl', form.DynamicList, 'lan_acl_ips', '内网 IP / 网段列表');
		o.placeholder = '如: 10.0.0.2 或 192.168.1.0/24';
		o.datatype = 'ip4addr';
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '支持单个 IPv4 或 CIDR 网段，也可直接从下拉列表选择当前局域网设备。';
		var lanHosts = (gw && Array.isArray(gw.lan_hosts)) ? gw.lan_hosts : [];
		for (var h = 0; h < lanHosts.length; h++) {
			var label = lanHosts[h].ip + (lanHosts[h].name ? (' (' + lanHosts[h].name + ')') : '');
			o.value(lanHosts[h].ip, label);
		}

		o = s.taboption('acl', form.Flag, 'lan_acl_gateway', '作用于 TUN 网关');
		o.default = '1';
		o.rmempty = false;
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');

		o = s.taboption('acl', form.Flag, 'lan_acl_socks', '作用于局域网 SOCKS5 端口');
		o.default = '0';
		o.rmempty = false;
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '仅限制监听非 127.0.0.1（如 0.0.0.0:10808）的 SOCKS5 端口入站访问，始终放行本机 127.0.0.1。';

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
				renderOverviewCard.call(self, st, gw, ms, doRestart),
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
			ui.addNotification(null, E('p', '全局配置已保存并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1000);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
