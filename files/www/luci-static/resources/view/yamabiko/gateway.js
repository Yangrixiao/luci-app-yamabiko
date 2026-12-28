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

var callGatewaySwitch = rpc.declare({
	object: 'luci.yamabiko',
	method: 'gateway_switch',
	params: [ 'exit', 'lane' ]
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

function collectAvailableNodeNames() {
	var seen = {};
	var names = [];
	var list = uci.sections('yamabiko', 'gw_node');
	for (var i = 0; i < list.length; i++) {
		var s = list[i];
		if (s.enabled === '0') continue;
		var n = (s.name || s['.name'] || '').trim();
		if (n && !seen[n]) {
			seen[n] = true;
			names.push(n);
		}
	}
	return names;
}

function parseTsubasaUri(line) {
	line = (line || '').trim();
	if (!line || line.indexOf('tsubasa://') !== 0) return null;
	var rest = line.slice('tsubasa://'.length);
	var name = '';
	var hashIdx = rest.indexOf('#');
	if (hashIdx !== -1) {
		name = decodeURIComponent(rest.slice(hashIdx + 1)).trim();
		rest = rest.slice(0, hashIdx);
	}
	var query = '';
	var qIdx = rest.indexOf('?');
	if (qIdx !== -1) {
		query = rest.slice(qIdx + 1).trim();
		rest = rest.slice(0, qIdx);
	}
	var atIdx = rest.lastIndexOf('@');
	if (atIdx === -1) return null;
	var password = decodeURIComponent(rest.slice(0, atIdx));
	var server = rest.slice(atIdx + 1).trim();
	if (!password || !server) return null;
	if (!name) {
		name = server.split(':')[0].replace(/[^A-Za-z0-9_.-]/g, '_');
	}
	return { name: name, server: server, password: password, query: query };
}

function openImportLinksModal() {
	var ta = E('textarea', {
		'rows': 6,
		'class': 'cbi-input-textarea',
		'placeholder': '每行一条 tsubasa:// 链接，例如：\ntsubasa://password@hk.example.com:15300?obfs=tls#hk\ntsubasa://password@jp.example.com:15300?look=quic#jp',
		'style': 'width:100%;font-family:monospace;font-size:12px;box-sizing:border-box;margin:8px 0;'
	});

	ui.showModal('批量导入 tsubasa:// 节点链接', [
		E('p', {}, '粘贴一条或多条 tsubasa:// 链接（支持 #名称 与 ?look=quic / ?also= / ?via= 参数），导入后可在下方节点表中随时修改并保存：'),
		ta,
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var lines = (ta.value || '').split(/\r?\n/);
					var added = 0, skipped = 0;
					for (var i = 0; i < lines.length; i++) {
						var l = lines[i].trim();
						if (!l || l.indexOf('#') === 0) continue;
						var parsed = parseTsubasaUri(l);
						if (!parsed) { skipped++; continue; }
						var sid = uci.add('yamabiko', 'gw_node');
						uci.set('yamabiko', sid, 'enabled', '1');
						uci.set('yamabiko', sid, 'name', parsed.name);
						uci.set('yamabiko', sid, 'server', parsed.server);
						uci.set('yamabiko', sid, 'password', parsed.password);
						if (parsed.query) uci.set('yamabiko', sid, 'query', parsed.query);
						added++;
					}
					if (added === 0) {
						ui.addNotification(null, E('p', '未解析到有效的 tsubasa:// 链接'), 'warning');
						return;
					}
					return uci.save().then(function() {
						ui.hideModal();
						ui.addNotification(null, E('p', '已导入 ' + added + ' 个节点' + (skipped ? ('（跳过 ' + skipped + ' 条无效行）') : '') + '，请点击底部「保存并应用」生效。'), 'info');
						window.location.reload();
					});
				}
			}, '解析并导入')
		])
	]);
}

function importFromSocksInstances() {
	var insts = uci.sections('yamabiko', 'instance');
	var existing = {};
	var gws = uci.sections('yamabiko', 'gw_node');
	for (var i = 0; i < gws.length; i++) {
		existing[gws[i].name || ''] = true;
	}
	var added = 0;
	for (var j = 0; j < insts.length; j++) {
		var s = insts[j];
		if (!s.server || !s.password) continue;
		var n = s.name || s['.name'];
		if (existing[n]) continue;
		var sid = uci.add('yamabiko', 'gw_node');
		uci.set('yamabiko', sid, 'enabled', s.enabled || '1');
		uci.set('yamabiko', sid, 'name', n);
		uci.set('yamabiko', sid, 'server', s.server);
		uci.set('yamabiko', sid, 'password', s.password);
		if (s.look === 'quic') {
			uci.set('yamabiko', sid, 'query', s.look_name ? ('look=quic&look-name=' + s.look_name) : 'look=quic');
		}
		added++;
	}
	if (added === 0) {
		ui.addNotification(null, E('p', '隧道实例中的所有节点均已在 TUN 节点列表中'), 'info');
		return;
	}
	return uci.save().then(function() {
		ui.addNotification(null, E('p', '已从隧道实例复制 ' + added + ' 个节点，可自由编辑后点击「保存并应用」'), 'info');
		window.location.reload();
	});
}

function openImportRulesModal() {
	var ta = E('textarea', {
		'rows': 6,
		'class': 'cbi-input-textarea',
		'placeholder': '每行一条 yamabiko 原生规则（类型,值,动作），例如：\nsuffix,openai.com,ai\nkeyword,dmm,avjp\ndomain,www.example.org,proxy\nlist,https://lists.example.org/video.txt,proxy\ncidr,203.0.113.0/24,direct',
		'style': 'width:100%;font-family:monospace;font-size:12px;box-sizing:border-box;margin:8px 0;'
	});

	ui.showModal('批量导入分流规则', [
		E('p', {}, '遵循 yamabiko 官方规则格式 kind,value,way（类型支持 suffix / domain / keyword / cidr / list；动作支持 direct / proxy / block 或通道名）：'),
		ta,
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var lines = (ta.value || '').split(/\r?\n/);
					var added = 0;
					for (var i = 0; i < lines.length; i++) {
						var l = lines[i].trim();
						if (!l || l.indexOf('#') === 0) continue;
						var parts = l.split(',');
						if (parts.length < 3) continue;
						var kind = parts[0].trim().toLowerCase();
						var val = parts[1].trim();
						var way = parts[2].trim();
						if (!kind || !val || !way) continue;
						var sid = uci.add('yamabiko', 'gw_rule');
						uci.set('yamabiko', sid, 'enabled', '1');
						uci.set('yamabiko', sid, 'kind', kind);
						uci.set('yamabiko', sid, 'value', val);
						uci.set('yamabiko', sid, 'way', way);
						added++;
					}
					if (added === 0) {
						ui.addNotification(null, E('p', '未解析到有效规则行（格式：类型,值,动作）'), 'warning');
						return;
					}
					return uci.save().then(function() {
						ui.hideModal();
						ui.addNotification(null, E('p', '已导入 ' + added + ' 条分流规则，请点击「保存并应用」生效'), 'info');
						window.location.reload();
					});
				}
			}, '导入规则')
		])
	]);
}

function renderHeader(st, nodeNames, onRestart) {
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
		badges.push(renderBadge('已启用但未运行（请确保至少配置 1 个节点）', '#d32f2f'));
	}

	var rightEls = [];
	if (st.running && nodeNames.length > 0) {
		var swSel = E('select', { 'class': 'cbi-input-select', 'style': 'margin-right:6px;' },
			nodeNames.map(function(n) {
				var opt = E('option', { 'value': n }, n);
				if (st.detail && st.detail.active === n) opt.selected = true;
				return opt;
			})
		);
		rightEls.push(swSel);
		rightEls.push(E('button', {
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

	rightEls.push(E('button', {
		'class': 'btn cbi-button cbi-button-action',
		'click': ui.createHandlerFn(this, onRestart)
	}, '重启 Yamabiko'));

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:12px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;'
		}, [
			E('div', {}, badges),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;' }, rightEls)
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
			uci.set('yamabiko', 'gateway', 'ipv6', 'block');
			uci.set('yamabiko', 'gateway', 'dns', '1.1.1.1,8.8.8.8');
			uci.set('yamabiko', 'gateway', 'domestic_dns', '223.5.5.5,119.29.29.29');
			uci.set('yamabiko', 'gateway', 'auto_probe', '1');
			uci.set('yamabiko', 'gateway', 'open_firewall', '1');
			uci.set('yamabiko', 'gateway', 'paths', '4');
			uci.set('yamabiko', 'gateway', 'transport', 'udp');
			uci.set('yamabiko', 'gateway', 'fec', '1');
			uci.set('yamabiko', 'gateway', 'obfs', '1');
		}

		var nodeNames = collectAvailableNodeNames();

		var m = new form.Map('yamabiko', '单实例 TUN 网关 + 分流（可选）',
			'直接由 yamabiko 接管路由器全局 TUN 流量，内置默认国内外分流底盘，并支持在此基础上做自定义例外覆盖与多通道（lanes）分流。⚠️ 若你已在路由器上使用 honk / dae / mihomo 等透明代理，请保持此处关闭！');

		var s, o;

		s = m.section(form.NamedSection, 'gateway', 'gateway', 'TUN 网关基础设置');
		s.addremove = false;
		s.anonymous = false;
		s.tab('basic', '基本与默认分流');
		s.tab('acl', '内网 IP 控制');
		s.tab('transport', '传输与高级');

		o = s.taboption('basic', form.Flag, 'enabled', '启用单实例 TUN 网关');
		o.rmempty = false;
		o.default = '0';

		o = s.taboption('basic', form.Value, 'active', '默认主出口节点 (active)');
		o.placeholder = '留空则自动选择下方列表中的首个可用节点';
		o.rmempty = true;
		for (var i = 0; i < nodeNames.length; i++) {
			o.value(nodeNames[i], nodeNames[i]);
		}

		o = s.taboption('basic', form.Value, 'tun_addr', 'TUN 内网地址');
		o.default = '10.9.0.2/24';
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'domestic', '默认分流模式（底盘）');
		o.value('cn', '中国大陆直连 + 其余代理（cn，推荐）');
		o.value('', '全局代理（所有流量走隧道）');
		o.default = 'cn';
		o.description = '决定整体默认走向（内置大陆 IP 段库）；如需对个别域名/IP 做例外覆盖、拦截或指定通道，请在下方「分流规则」添加。';

		o = s.taboption('basic', form.Flag, 'auto_probe', '未命中规则的域名自动探测分流 (names.auto)');
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'ipv6', 'IPv6 策略 (route.ipv6)');
		o.value('block', '阻止泄露（推荐，回落 IPv4）');
		o.value('direct', '直连物理口');
		o.value('tunnel', '走隧道（需在 tun_addr 配置 IPv6）');
		o.default = 'block';

		o = s.taboption('basic', form.Value, 'dns', '境外 DNS（逗号分隔）');
		o.default = '1.1.1.1,8.8.8.8';
		o.rmempty = true;

		o = s.taboption('basic', form.Value, 'domestic_dns', '国内直连 DNS（逗号分隔）');
		o.default = '223.5.5.5,119.29.29.29';
		o.rmempty = true;

		o = s.taboption('basic', form.Value, 'direct', '额外直连网段 (route.direct)');
		o.placeholder = '如: 192.168.0.0/16,10.0.0.0/8';
		o.rmempty = true;

		o = s.taboption('basic', form.Flag, 'open_firewall', '自动配置防火墙转发 / NAT / MSS 钳制');
		o.default = '1';
		o.rmempty = false;
		o.description = '仅在 TUN 网关启动时挂载独立 nftables 表 yamabiko_gw，停止时自动清理。';

		o = s.taboption('acl', form.ListValue, 'lan_acl_mode', '内网 IP 访问控制模式');
		o.value('off', '不限制（全部内网设备均可经过服务）');
		o.value('allow', '白名单模式（仅下方列表 IP 走代理，其余直连 WAN）');
		o.value('deny', '黑名单模式（下方列表 IP 绕过直连 WAN，其余走代理）');
		o.default = 'off';
		o.rmempty = false;

		o = s.taboption('acl', form.DynamicList, 'lan_acl_ips', '内网 IP / 网段列表');
		o.placeholder = '如: 10.0.0.2 或 192.168.1.0/24';
		o.datatype = 'ip4addr';
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '支持单个 IPv4（如 10.0.0.2）或 CIDR 网段（如 10.0.0.128/25），也可直接从下拉列表选择当前局域网设备。';
		var lanHosts = (st && Array.isArray(st.lan_hosts)) ? st.lan_hosts : [];
		for (var h = 0; h < lanHosts.length; h++) {
			var label = lanHosts[h].ip + (lanHosts[h].name ? (' (' + lanHosts[h].name + ')') : '');
			o.value(lanHosts[h].ip, label);
		}

		o = s.taboption('acl', form.Flag, 'lan_acl_socks', '同步限制局域网 SOCKS5 端口访问');
		o.default = '0';
		o.rmempty = false;
		o.depends('lan_acl_mode', 'allow');
		o.depends('lan_acl_mode', 'deny');
		o.description = '若「隧道实例」中有监听非 127.0.0.1（如 0.0.0.0:10808）的端口，同时按此黑白名单放行/拦截（始终放行本机 127.0.0.1）。';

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

		o = s.taboption('transport', form.ListValue, 'look', '默认流量伪装');
		o.value('', '无（使用 obfs）');
		o.value('quic', 'Chrome QUIC Initial');
		o.default = '';

		o = s.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名');
		o.placeholder = 'v313.33+ 可留空自动挑选';
		o.rmempty = true;

		o = s.taboption('transport', form.Value, 'max_rate', '上行限速 max-rate');
		o.placeholder = '如: 50M';
		o.rmempty = true;

		o = s.taboption('transport', form.Value, 'conn_window', '流窗口 conn-window');
		o.placeholder = '默认 32M';
		o.rmempty = true;

		// ── TUN Nodes (editable, link-importable) ──
		s = m.section(form.GridSection, 'gw_node', '节点列表',
			'TUN 网关仅使用此列表中的已启用节点；可直接点击下方按钮粘贴 tsubasa:// 链接导入，或从「隧道实例」一键导入后独立修改与保存。');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.nodescriptions = true;

		var origNodeAdd = s.renderSectionAdd;
		s.renderSectionAdd = function(extra_class) {
			var el = origNodeAdd.call(this, extra_class);
			el.appendChild(E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'style': 'margin-left:8px;',
				'click': ui.createHandlerFn(this, openImportLinksModal)
			}, '粘贴 tsubasa:// 链接导入节点'));
			el.appendChild(E('button', {
				'class': 'btn cbi-button',
				'style': 'margin-left:8px;',
				'click': ui.createHandlerFn(this, importFromSocksInstances)
			}, '从「隧道实例」导入节点'));
			return el;
		};

		o = s.option(form.Flag, 'enabled', '启用');
		o.default = '1';
		o.editable = true;
		o.rmempty = false;

		o = s.option(form.Value, 'name', '节点名称');
		o.placeholder = '如: hk';
		o.rmempty = false;

		o = s.option(form.Value, 'server', '服务端地址:端口');
		o.placeholder = '如: hk.example.com:15300';
		o.rmempty = false;

		o = s.option(form.Value, 'password', '预共享密码');
		o.password = true;
		o.modalonly = true;
		o.rmempty = false;

		o = s.option(form.Value, 'query', '链接附加参数 (可选)');
		o.placeholder = '如: look=quic 或 also=2001:db8::1';
		o.rmempty = true;

		// ── Lanes (multi-exit split channels) ──
		s = m.section(form.GridSection, 'gw_lane', '分流通道',
			'将通道名绑定到指定出口节点（如 ai → aks、emby → aks），随后在下方「分流规则」的动作列填写通道名即可实现多出口并行分流。');
		s.addremove = true;
		s.anonymous = true;
		s.nodescriptions = true;

		o = s.option(form.Flag, 'enabled', '启用');
		o.default = '1';
		o.editable = true;
		o.rmempty = false;

		o = s.option(form.Value, 'name', '通道名 (lane)');
		o.placeholder = '如: ai / media / jp';
		o.rmempty = false;

		o = s.option(form.Value, 'node', '绑定节点');
		o.placeholder = '填写节点名称，如 aks';
		o.rmempty = false;
		for (var k = 0; k < nodeNames.length; k++) {
			o.value(nodeNames[k], nodeNames[k]);
		}

		// ── Custom Route Rules ──
		s = m.section(form.GridSection, 'gw_rule', '分流规则',
			'在上方「默认分流模式」底盘之上生效：用于例外修正（强制直连/代理）、广告拦截（block）或分流至指定通道（lanes）。优先级：domain > 最长 suffix > keyword；支持外部规则集 URL。');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.nodescriptions = true;

		var origRuleAdd = s.renderSectionAdd;
		s.renderSectionAdd = function(extra_class) {
			var el = origRuleAdd.call(this, extra_class);
			el.appendChild(E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'style': 'margin-left:8px;',
				'click': ui.createHandlerFn(this, openImportRulesModal)
			}, '批量导入分流规则'));
			return el;
		};

		o = s.option(form.Flag, 'enabled', '启用');
		o.default = '1';
		o.editable = true;
		o.rmempty = false;

		o = s.option(form.ListValue, 'kind', '规则类型');
		o.value('suffix', 'suffix（域名后缀）');
		o.value('domain', 'domain（精确域名）');
		o.value('keyword', 'keyword（关键字）');
		o.value('cidr', 'cidr（IP 网段）');
		o.value('list', 'list（外部规则集 URL 或文件）');
		o.default = 'suffix';
		o.rmempty = false;

		o = s.option(form.Value, 'value', '匹配值');
		o.placeholder = '如: openai.com / 203.0.113.0/24 / https://...';
		o.rmempty = false;

		o = s.option(form.Value, 'way', '分流动作 / 通道');
		o.value('direct', 'direct（直连）');
		o.value('proxy', 'proxy（主出口代理）');
		o.value('block', 'block（拦截）');
		o.placeholder = 'direct / proxy / block 或自定义 lane 名';
		o.default = 'proxy';
		o.rmempty = false;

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
				renderHeader.call(self, st, nodeNames, doRestart),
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
			ui.addNotification(null, E('p', 'TUN 网关与分流规则已保存并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1200);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
