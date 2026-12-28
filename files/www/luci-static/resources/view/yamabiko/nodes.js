'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callStatus = rpc.declare({ object: 'luci.yamabiko', method: 'status' });
var callGatewayStatus = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_status' });
var callGatewaySwitch = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_switch', params: [ 'exit', 'lane' ] });
var callRestartRender = rpc.declare({ object: 'luci.yamabiko', method: 'restart_render' });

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
	if (!name) name = server.split(':')[0].replace(/[^A-Za-z0-9_.-]/g, '_');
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
		E('p', {}, '粘贴一条或多条 tsubasa:// 链接，导入后可在节点列表中随时修改保存：'),
		ta,
		E('div', { 'class': 'right' }, [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var lines = (ta.value || '').split(/\r?\n/);
					var added = 0;
					for (var i = 0; i < lines.length; i++) {
						var parsed = parseTsubasaUri(lines[i]);
						if (!parsed) continue;
						var sid = uci.add('yamabiko', 'gw_node');
						uci.set('yamabiko', sid, 'enabled', '1');
						uci.set('yamabiko', sid, 'name', parsed.name);
						uci.set('yamabiko', sid, 'server', parsed.server);
						uci.set('yamabiko', sid, 'password', parsed.password);
						if (parsed.query) uci.set('yamabiko', sid, 'query', parsed.query);
						added++;
					}
					if (!added) {
						ui.addNotification(null, E('p', '未解析到有效的 tsubasa:// 链接'), 'warning');
						return;
					}
					return uci.save().then(function() {
						ui.hideModal();
						ui.addNotification(null, E('p', '已导入 ' + added + ' 个节点，请点击底部「保存并应用」生效'), 'info');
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
	for (var i = 0; i < gws.length; i++) existing[gws[i].name || ''] = true;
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
	if (!added) {
		ui.addNotification(null, E('p', 'SOCKS5 实例中的所有节点均已在节点列表中'), 'info');
		return;
	}
	return uci.save().then(function() {
		ui.addNotification(null, E('p', '已从 SOCKS5 实例导入 ' + added + ' 个节点，请点击「保存并应用」生效'), 'info');
		window.location.reload();
	});
}

function openImportRulesModal() {
	var ta = E('textarea', {
		'rows': 6,
		'class': 'cbi-input-textarea',
		'placeholder': '每行一条原生规则（类型,值,动作），例如：\nsuffix,openai.com,ai\ndomain,www.example.org,proxy\nlist,https://lists.example.org/ads.txt,block\ncidr,10.9.1.1/32,emby',
		'style': 'width:100%;font-family:monospace;font-size:12px;box-sizing:border-box;margin:8px 0;'
	});
	ui.showModal('批量导入分流规则', [
		E('p', {}, '格式：kind,value,way（类型支持 suffix / domain / keyword / cidr / list；动作支持 direct / proxy / block 或通道名）：'),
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
					if (!added) {
						ui.addNotification(null, E('p', '未解析到有效规则行'), 'warning');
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
			E('div', { 'style': 'font-size:12px;opacity:0.8;margin-top:3px;' }, 'PID ' + st.pid + ' · 等待对端握手')
		]);
	}
	return renderBadge('未运行', '#d32f2f');
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callStatus().catch(function() { return { tunnels_enabled: true, running_count: 0, enabled_count: 0, total_rss_kb: 0, instances: [] }; }),
			callGatewayStatus().catch(function() { return { gateway_enabled: false, running: false, rss_kb: 0, detail: null }; })
		]);
	},

	render: function(data) {
		var statusData = data[1] || {};
		var gwStatus = data[2] || {};
		var statusMap = buildStatusMap(statusData);

		if (!uci.get('yamabiko', 'gateway')) {
			uci.add('yamabiko', 'gateway', 'gateway');
			uci.set('yamabiko', 'gateway', 'enabled', '0');
			uci.set('yamabiko', 'gateway', 'tun_addr', '10.9.99.2/24');
			uci.set('yamabiko', 'gateway', 'domestic', 'cn');
			uci.set('yamabiko', 'gateway', 'ipv6', 'block');
			uci.set('yamabiko', 'gateway', 'dns', '1.1.1.1,8.8.8.8');
			uci.set('yamabiko', 'gateway', 'domestic_dns', '223.5.5.5,119.29.29.29');
			uci.set('yamabiko', 'gateway', 'auto_probe', '1');
			uci.set('yamabiko', 'gateway', 'paths', '4');
			uci.set('yamabiko', 'gateway', 'transport', 'udp');
			uci.set('yamabiko', 'gateway', 'fec', '1');
			uci.set('yamabiko', 'gateway', 'obfs', '1');
		}

		var nodeNames = collectAvailableNodeNames();
		var m = new form.Map('yamabiko', 'Yamabiko 节点与分流',
			'统一管理多实例 SOCKS5 隧道、TUN 网关节点与通道、以及分流规则。点击下方分组标签可快速切换。');

		var s, o;

		// ── Group 1: SOCKS5 Instances ──
		var sInst = m.section(form.GridSection, 'instance', 'SOCKS5 隧道实例列表');
		sInst.addremove = true;
		sInst.anonymous = true;
		sInst.sortable = true;
		sInst.nodescriptions = true;
		sInst.tab('basic', '基本配置');
		sInst.tab('transport', '传输与伪装');
		sInst.tab('advanced', '高级参数');

		o = sInst.taboption('basic', form.Flag, 'enabled', '启用'); o.rmempty = false; o.default = '1'; o.editable = true;
		o = sInst.taboption('basic', form.Value, 'name', '名称'); o.placeholder = '如: node-a'; o.rmempty = false;
		o = sInst.taboption('basic', form.Value, 'server', '服务端地址:端口'); o.placeholder = '如: example.com:15300'; o.rmempty = false;
		o = sInst.taboption('basic', form.Value, 'password', '预共享密码'); o.password = true; o.modalonly = true; o.rmempty = false;
		o = sInst.taboption('basic', form.Value, 'socks_listen', 'SOCKS5 监听'); o.default = nextAvailableListen(); o.rmempty = false;
		o = sInst.taboption('basic', form.Value, 'paths', '并发路径'); o.datatype = 'range(1,16)'; o.default = '4'; o.rmempty = false;

		o = sInst.taboption('transport', form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）'); o.value('faketcp-auto', 'Fake-TCP 自动回落'); o.value('faketcp', 'Fake-TCP'); o.value('auto', 'UDP / TCP 自动');
		o.default = 'udp'; o.modalonly = true;
		o = sInst.taboption('transport', form.Flag, 'fec', '开启 FEC 纠错'); o.default = '1'; o.rmempty = false; o.modalonly = true;
		o = sInst.taboption('transport', form.Flag, 'obfs', '开启混淆'); o.default = '1'; o.rmempty = false; o.modalonly = true;
		o = sInst.taboption('transport', form.ListValue, 'look', '流量伪装');
		o.value('', '无（使用 obfs）'); o.value('quic', 'Chrome QUIC Initial'); o.default = ''; o.modalonly = true;
		o = sInst.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名'); o.placeholder = 'v313.33+ 可留空自动挑选'; o.modalonly = true; o.rmempty = true;

		o = sInst.taboption('advanced', form.Value, 'extra_exits', '备用出口列表'); o.placeholder = '逗号分隔，如 bak1=b1.example.com:15300'; o.modalonly = true; o.rmempty = true;
		o = sInst.taboption('advanced', form.Flag, 'streams_udp', '启用 UDP 流模式'); o.default = '0'; o.rmempty = false; o.modalonly = true;
		o = sInst.taboption('advanced', form.Value, 'max_rate', '上行限速'); o.placeholder = '如: 50M'; o.modalonly = true; o.rmempty = true;
		o = sInst.taboption('advanced', form.Value, 'conn_window', '流窗口大小'); o.placeholder = '默认 32M'; o.modalonly = true; o.rmempty = true;

		o = sInst.option(form.DummyValue, '_status', '实时状态');
		o.modalonly = false;
		o.textvalue = function(sid) { return formatInstStatus(statusMap[sid]); };
		o.renderWidget = function(sid) { return formatInstStatus(statusMap[sid]); };

		// ── Group 2: TUN Gateway Settings + Nodes + Lanes ──
		var sGw = m.section(form.NamedSection, 'gateway', 'gateway', 'TUN 网关与默认分流');
		sGw.addremove = false;
		sGw.anonymous = false;
		sGw.tab('basic', '基本与默认分流');
		sGw.tab('transport', '传输与高级');

		o = sGw.taboption('basic', form.Flag, 'enabled', '启用单实例 TUN 网关'); o.rmempty = false; o.default = '0';
		o.description = '⚠️ 若同时使用 honk / dae / nikki 等透明代理，请保持此处关闭。';
		o = sGw.taboption('basic', form.Value, 'active', '默认主出口节点'); o.placeholder = '留空自动选择首个可用节点'; o.rmempty = true;
		for (var i = 0; i < nodeNames.length; i++) o.value(nodeNames[i], nodeNames[i]);
		o = sGw.taboption('basic', form.Value, 'tun_addr', 'TUN 内网地址'); o.default = '10.9.99.2/24'; o.rmempty = false;
		o = sGw.taboption('basic', form.ListValue, 'domestic', '默认分流模式');
		o.value('cn', '中国大陆直连 + 其余代理（cn，推荐）'); o.value('', '全局代理（所有流量走隧道）'); o.default = 'cn';
		o = sGw.taboption('basic', form.Flag, 'auto_probe', '未命中规则的域名自动探测分流'); o.default = '1'; o.rmempty = false;
		o = sGw.taboption('basic', form.ListValue, 'ipv6', 'IPv6 策略');
		o.value('block', '阻止泄露（推荐，回落 IPv4）'); o.value('direct', '直连物理口'); o.value('tunnel', '走隧道'); o.default = 'block';
		o = sGw.taboption('basic', form.Value, 'dns', '境外 DNS'); o.default = '1.1.1.1,8.8.8.8'; o.rmempty = true;
		o = sGw.taboption('basic', form.Value, 'domestic_dns', '国内直连 DNS'); o.default = '223.5.5.5,119.29.29.29'; o.rmempty = true;
		o = sGw.taboption('basic', form.Value, 'direct', '额外直连网段'); o.placeholder = '如: 100.64.0.0/10'; o.rmempty = true;

		o = sGw.taboption('transport', form.Value, 'paths', '并发路径'); o.datatype = 'range(1,16)'; o.default = '4'; o.rmempty = false;
		o = sGw.taboption('transport', form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）'); o.value('faketcp-auto', 'Fake-TCP 自动回落'); o.value('faketcp', 'Fake-TCP'); o.value('auto', 'UDP / TCP 自动'); o.default = 'udp';
		o = sGw.taboption('transport', form.Flag, 'fec', '开启 FEC 纠错'); o.default = '1'; o.rmempty = false;
		o = sGw.taboption('transport', form.Flag, 'obfs', '开启混淆'); o.default = '1'; o.rmempty = false;
		o = sGw.taboption('transport', form.Flag, 'streams_udp', '启用 UDP 流模式'); o.default = '0'; o.rmempty = false;
		o = sGw.taboption('transport', form.ListValue, 'look', '默认流量伪装'); o.value('', '无（使用 obfs）'); o.value('quic', 'Chrome QUIC Initial'); o.default = '';
		o = sGw.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名'); o.placeholder = 'v313.33+ 可留空自动挑选'; o.rmempty = true;
		o = sGw.taboption('transport', form.Value, 'max_rate', '上行限速'); o.placeholder = '如: 50M'; o.rmempty = true;
		o = sGw.taboption('transport', form.Value, 'conn_window', '流窗口大小'); o.placeholder = '默认 32M'; o.rmempty = true;

		var sNode = m.section(form.GridSection, 'gw_node', '节点列表',
			'TUN 网关仅使用此列表中的已启用节点；支持粘贴 tsubasa:// 链接导入或从 SOCKS5 实例一键导入。');
		sNode.addremove = true; sNode.anonymous = true; sNode.sortable = true; sNode.nodescriptions = true;
		var origNodeAdd = sNode.renderSectionAdd;
		sNode.renderSectionAdd = function(extra_class) {
			var el = origNodeAdd.call(this, extra_class);
			el.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-positive', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, openImportLinksModal) }, '粘贴 tsubasa:// 链接导入节点'));
			el.appendChild(E('button', { 'class': 'btn cbi-button', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, importFromSocksInstances) }, '从 SOCKS5 实例导入节点'));
			return el;
		};
		o = sNode.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = sNode.option(form.Value, 'name', '节点名称'); o.placeholder = '如: hk'; o.rmempty = false;
		o = sNode.option(form.Value, 'server', '服务端地址:端口'); o.placeholder = '如: hk.example.com:15300'; o.rmempty = false;
		o = sNode.option(form.Value, 'password', '预共享密码'); o.password = true; o.modalonly = true; o.rmempty = false;
		o = sNode.option(form.Value, 'query', '链接附加参数'); o.placeholder = '如: look=quic 或 also=...'; o.rmempty = true;

		var sLane = m.section(form.GridSection, 'gw_lane', '分流通道',
			'将通道名绑定到指定出口节点（如 ai → aks、emby → aks），在「分流规则」动作列填写通道名即可多出口并行分流。');
		sLane.addremove = true; sLane.anonymous = true; sLane.nodescriptions = true;
		o = sLane.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = sLane.option(form.Value, 'name', '通道名'); o.placeholder = '如: ai / emby'; o.rmempty = false;
		o = sLane.option(form.Value, 'node', '绑定节点'); o.placeholder = '填写节点名称'; o.rmempty = false;
		for (var k = 0; k < nodeNames.length; k++) o.value(nodeNames[k], nodeNames[k]);

		// ── Group 3: Routing Rules ──
		var sRule = m.section(form.GridSection, 'gw_rule', '分流规则',
			'在默认分流模式之上生效，优先级：domain > 最长 suffix > keyword；支持外部规则集 URL。');
		sRule.addremove = true; sRule.anonymous = true; sRule.sortable = true; sRule.nodescriptions = true;
		var origRuleAdd = sRule.renderSectionAdd;
		sRule.renderSectionAdd = function(extra_class) {
			var el = origRuleAdd.call(this, extra_class);
			el.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-positive', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, openImportRulesModal) }, '批量导入分流规则'));
			return el;
		};
		o = sRule.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = sRule.option(form.ListValue, 'kind', '规则类型');
		o.value('suffix', 'suffix（域名后缀）'); o.value('domain', 'domain（精确域名）'); o.value('keyword', 'keyword（关键字）'); o.value('cidr', 'cidr（IP 网段）'); o.value('list', 'list（外部规则集 URL 或文件）');
		o.default = 'suffix'; o.rmempty = false;
		o = sRule.option(form.Value, 'value', '匹配值'); o.placeholder = '如: openai.com / 10.9.1.1/32 / https://...'; o.rmempty = false;
		o = sRule.option(form.Value, 'way', '分流动作 / 通道');
		o.value('direct', 'direct（直连）'); o.value('proxy', 'proxy（主出口代理）'); o.value('block', 'block（拦截）');
		o.default = 'proxy'; o.rmempty = false;

		return m.render().then(function(mapEl) {
			// Partition the 5 rendered cbi-sections into 3 clean client-side sub-tabs (passwall style)
			var secs = mapEl.querySelectorAll('.cbi-section[data-section-id], .cbi-section');
			var directSecs = [];
			for (var x = 0; x < mapEl.children.length; x++) {
				if (mapEl.children[x].classList && mapEl.children[x].classList.contains('cbi-section')) {
					directSecs.push(mapEl.children[x]);
				}
			}
			// directSecs: [0]=instance, [1]=gateway, [2]=gw_node, [3]=gw_lane, [4]=gw_rule
			var groups = {
				tun:   [ directSecs[1], directSecs[2], directSecs[3], directSecs[4] ],
				socks: [ directSecs[0] ]
			};

			var activeTab = window.sessionStorage.getItem('yamabiko_nodes_tab') || 'tun';
			if (!groups[activeTab]) activeTab = 'tun';
			var tabDefs = [
				{ id: 'tun',   label: 'TUN 网关与分流 (' + nodeNames.length + ' 节点)' },
				{ id: 'socks', label: 'SOCKS5 实例 (' + (statusData.running_count || 0) + '/' + (statusData.enabled_count || 0) + ')' }
			];

			var tabBtns = {};
			var applyTab = function(id) {
				activeTab = id;
				try { window.sessionStorage.setItem('yamabiko_nodes_tab', id); } catch (e) {}
				Object.keys(groups).forEach(function(k) {
					var show = (k === id);
					groups[k].forEach(function(el) { if (el) el.style.display = show ? '' : 'none'; });
					if (tabBtns[k]) {
						tabBtns[k].className = show ? 'btn cbi-button cbi-button-action' : 'btn cbi-button';
					}
				});
			};

			var tabBar = E('div', {
				'class': 'cbi-section',
				'style': 'padding:10px 16px;margin-bottom:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;'
			}, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;' }, tabDefs.map(function(t) {
					var b = E('button', {
						'type': 'button',
						'class': 'btn cbi-button',
						'click': function() { applyTab(t.id); }
					}, t.label);
					tabBtns[t.id] = b;
					return b;
				})),
				gwStatus.running && nodeNames.length ? (function() {
					var sel = E('select', { 'class': 'cbi-input-select', 'style': 'margin-right:6px;' },
						nodeNames.map(function(n) {
							var opt = E('option', { 'value': n }, n);
							if (gwStatus.detail && gwStatus.detail.active === n) opt.selected = true;
							return opt;
						})
					);
					return E('div', { 'style': 'display:flex;align-items:center;' }, [
						sel,
						E('button', {
							'type': 'button',
							'class': 'btn cbi-button cbi-button-positive',
							'click': ui.createHandlerFn(this, function() {
								var target = sel.value;
								return callGatewaySwitch(target, '').then(function(res) {
									if (res && res.ok) {
										ui.addNotification(null, E('p', '已无缝热切换主出口至 ' + target), 'info');
									} else {
										ui.addNotification(null, E('p', '热切换失败: ' + ((res && res.error) || '未知错误')), 'error');
									}
								});
							})
						}, '热切换出口')
					]);
				})() : ''
			]);

			applyTab(activeTab);
			return E('div', {}, [ tabBar, mapEl ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestartRender();
		}).then(function() {
			ui.addNotification(null, E('p', '节点与分流配置已写入 config.toml 并重启 Yamabiko'), 'info');
			window.location.reload();
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
