'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callGatewayStatus = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_status' });
var callGatewaySwitch = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_switch', params: [ 'exit', 'lane' ] });
var callNodesProbe = rpc.declare({ object: 'luci.yamabiko', method: 'nodes_probe' });
var callRouteTry = rpc.declare({ object: 'luci.yamabiko', method: 'route_try', params: [ 'host', 'addr', 'port', 'udp', 'device' ] });
var callFetchUrl = rpc.declare({ object: 'luci.yamabiko', method: 'fetch_url', params: [ 'url' ] });
var callRestartRender = rpc.declare({ object: 'luci.yamabiko', method: 'restart_render' });

var DEFAULT_RECOMMENDED_RULES = [
	{ kind: 'cidr',   value: '192.168.0.0/16', way: 'block' },
	{ kind: 'cidr',   value: '172.16.0.0/12',  way: 'block' },
	{ kind: 'suffix', value: 'mcdn.bilivideo.cn',  way: 'block' },
	{ kind: 'suffix', value: 'mcdn.bilivideo.com', way: 'block' },
	{ kind: 'list',   value: 'https://raw.githubusercontent.com/privacy-protection-tools/anti-AD/master/discretion/pcdn.txt', way: 'block' },
	{ kind: 'list',   value: 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.list', way: 'block' },
	{ kind: 'list',   value: 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/microsoft@cn.list', way: 'direct' },
	{ kind: 'list',   value: 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/apple@cn.list', way: 'direct' }
];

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

function openImportUrlModal() {
	var urlInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': 'https://example.com/sub.txt 或远程 config.toml 链接',
		'style': 'width:100%;box-sizing:border-box;margin:8px 0;'
	});
	var statusEl = E('div', { 'style': 'font-size:12px;margin-top:4px;opacity:0.8;' }, '');
	ui.showModal('从 URL 导入节点 / 订阅', [
		E('p', {}, '填写包含 tsubasa:// 节点链接的 URL（支持纯文本、Base64 订阅或远程 config.toml 文件，路由器端自动拉取解析）：'),
		urlInput,
		statusEl,
		E('div', { 'class': 'right', 'style': 'margin-top:10px;' }, [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var u = (urlInput.value || '').trim();
					if (!u) return;
					statusEl.textContent = '正在拉取 URL…';
					return callFetchUrl(u).then(function(res) {
						if (!res || !res.ok || !res.content) {
							statusEl.textContent = '拉取失败: ' + ((res && res.error) || '内容为空');
							return;
						}
						var raw = res.content;
						if (raw.indexOf('tsubasa://') === -1) {
							try {
								var dec = window.atob(raw.replace(/\s+/g, ''));
								if (dec.indexOf('tsubasa://') !== -1) raw = dec;
							} catch (e) {}
						}
						var matches = raw.match(/tsubasa:\/\/[^\s"'<>]+/g) || [];
						var existing = {};
						var gws = uci.sections('yamabiko', 'gw_node');
						for (var g = 0; g < gws.length; g++) existing[gws[g].name || ''] = true;
						var added = 0;
						for (var i = 0; i < matches.length; i++) {
							var parsed = parseTsubasaUri(matches[i]);
							if (!parsed || existing[parsed.name]) continue;
							existing[parsed.name] = true;
							var sid = uci.add('yamabiko', 'gw_node');
							uci.set('yamabiko', sid, 'enabled', '1');
							uci.set('yamabiko', sid, 'name', parsed.name);
							uci.set('yamabiko', sid, 'server', parsed.server);
							uci.set('yamabiko', sid, 'password', parsed.password);
							if (parsed.query) uci.set('yamabiko', sid, 'query', parsed.query);
							added++;
						}
						if (!added) {
							statusEl.textContent = matches.length ? '链接中的所有节点均已存在' : '未在返回内容中解析到有效的 tsubasa:// 节点链接';
							return;
						}
						return uci.save().then(function() {
							ui.hideModal();
							ui.addNotification(null, E('p', '已从 URL 导入 ' + added + ' 个节点，请点击底部「保存并应用」生效'), 'info');
							window.location.reload();
						});
					});
				}
			}, '拉取并导入')
		])
	]);
}

function loadDefaultRulesPreset() {
	var existing = {};
	var cur = uci.sections('yamabiko', 'gw_rule');
	for (var i = 0; i < cur.length; i++) {
		existing[(cur[i].kind || '') + '|' + (cur[i].value || '')] = true;
	}
	var added = 0;
	for (var j = 0; j < DEFAULT_RECOMMENDED_RULES.length; j++) {
		var r = DEFAULT_RECOMMENDED_RULES[j];
		if (existing[r.kind + '|' + r.value]) continue;
		var sid = uci.add('yamabiko', 'gw_rule');
		uci.set('yamabiko', sid, 'enabled', '1');
		uci.set('yamabiko', sid, 'kind', r.kind);
		uci.set('yamabiko', sid, 'value', r.value);
		uci.set('yamabiko', sid, 'way', r.way);
		added++;
	}
	if (!added) {
		ui.addNotification(null, E('p', '推荐默认规则均已存在，无需重复导入'), 'info');
		return;
	}
	return uci.save().then(function() {
		ui.addNotification(null, E('p', '已载入 ' + added + ' 条推荐默认分流规则（去广告 / PCDN 拦截 / 微软苹果国内直连），请点击「保存并应用」生效'), 'info');
		window.location.reload();
	});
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
		uci.set('yamabiko', sid, 'enabled', '1');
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

function renderHeader(st, nodeNames) {
	var badges = [];
	if (!st.binary_ok) {
		badges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else if (!st.gateway_enabled) {
		badges.push(renderBadge('TUN 网关已关闭', '#607d8b'));
	} else if (st.running) {
		badges.push(renderBadge('TUN 网关运行中 (PID ' + st.pid + ')', '#2e7d32'));
		badges.push(renderBadge('内存: ' + formatMem(st.rss_kb), '#1565c0'));
		if (st.detail && st.detail.active) {
			badges.push(renderBadge('当前出口: ' + st.detail.active, '#00695c'));
		}
	} else {
		badges.push(renderBadge('已启用但未运行（请确保节点列表至少有 1 个启用节点）', '#d32f2f'));
	}

	var rightEls = [];
	if (st.running && nodeNames.length > 0) {
		var sel = E('select', { 'class': 'cbi-input-select', 'style': 'width:auto;min-width:96px;max-width:160px;margin:0;' },
			nodeNames.map(function(n) {
				var opt = E('option', { 'value': n }, n);
				if (st.detail && st.detail.active === n) opt.selected = true;
				return opt;
			})
		);
		rightEls.push(sel);
		rightEls.push(E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'style': 'white-space:nowrap;flex-shrink:0;',
			'click': ui.createHandlerFn(this, function() {
				var target = sel.value;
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

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:12px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;'
		}, [
			E('div', {}, badges),
			rightEls.length ? E('div', { 'style': 'display:inline-flex;flex-wrap:nowrap;align-items:center;gap:8px;white-space:nowrap;' }, rightEls) : ''
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callGatewayStatus().catch(function() { return { gateway_enabled: false, binary_ok: false, running: false, rss_kb: 0, detail: null }; })
		]);
	},

	render: function(data) {
		var gwStatus = data[1] || {};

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
		var m = new form.Map('yamabiko', 'TUN 网关',
			'直接由 yamabiko 接管路由器全局 TUN 流量，内置默认分流与多通道分流，保存后自动写入 config.toml。⚠️ 若同时使用 honk / dae / nikki 等透明代理，请保持此处关闭。');

		var s, o;

		s = m.section(form.NamedSection, 'gateway', 'gateway', 'TUN 网关与默认分流');
		s.addremove = false;
		s.anonymous = false;
		s.tab('basic', '基本与默认分流');
		s.tab('failover', '自动切换');
		s.tab('transport', '传输与高级');

		o = s.taboption('basic', form.Flag, 'enabled', '启用单实例 TUN 网关'); o.rmempty = false; o.default = '0';
		o = s.taboption('basic', form.Value, 'active', '默认主出口节点'); o.placeholder = '留空自动选择首个可用节点'; o.rmempty = true;
		for (var i = 0; i < nodeNames.length; i++) o.value(nodeNames[i], nodeNames[i]);
		o = s.taboption('basic', form.Value, 'tun_addr', 'TUN 内网地址'); o.default = '10.9.99.2/24'; o.rmempty = false;

		o = s.taboption('basic', form.Value, 'lan', '透明网关服务网段');
		o.value('', '自动探测所有内网段（默认）');
		o.value('10.0.0.0/24', '10.0.0.0/24');
		o.value('192.168.1.0/24', '192.168.1.0/24');
		o.value('192.168.0.0/24', '192.168.0.0/24');
		o.placeholder = '留空自动探测，多个网段用逗号分隔（如 10.0.0.0/24）';
		o.rmempty = true;
		o.description = '指定写入 [gateway].lan 的局域网 CIDR（避免误把多 WAN 的私网/CGNAT 地址纳入网关）；若在「访问控制」开启白名单则优先使用白名单。';

		o = s.taboption('basic', form.ListValue, 'domestic', '默认分流模式');
		o.value('cn', '中国大陆直连 + 其余代理（cn，推荐）');
		o.value('off', '关闭（全靠分流规则，未命中走主出口）');
		o.default = 'cn';
		o.rmempty = false;
		o = s.taboption('basic', form.Flag, 'auto_probe', '未命中规则的域名自动探测分流'); o.default = '1'; o.rmempty = false;
		o = s.taboption('basic', form.ListValue, 'ipv6', 'IPv6 策略');
		o.value('block', '阻止泄露（推荐，回落 IPv4）'); o.value('direct', '直连物理口'); o.value('tunnel', '走隧道（需在 TUN 内网地址附带 IPv6，如 10.9.99.2/24,fd09::2/64）'); o.default = 'block';
		o = s.taboption('basic', form.Value, 'dns', '境外 DNS'); o.default = '1.1.1.1,8.8.8.8'; o.rmempty = true;
		o = s.taboption('basic', form.Value, 'domestic_dns', '国内直连 DNS');
		o.value('auto', '自动使用 WAN 口 DNS（推荐，跟随拨号获取）');
		o.value('223.5.5.5,119.29.29.29', '阿里 + 腾讯 DNS (223.5.5.5,119.29.29.29)');
		o.default = 'auto';
		o.placeholder = '填 auto 自动读取 WAN DNS，或手动填写多个 IP（逗号分隔）';
		o.rmempty = true;
		o = s.taboption('basic', form.Value, 'direct', '额外直连网段'); o.placeholder = '如: 100.64.0.0/10'; o.rmempty = true;
		o = s.taboption('basic', form.ListValue, 'ads_level', '原生广告与追踪拦截');
		o.value('off', '关闭（默认）');
		o.value('standard', '标准（Standard：网页广告与常见追踪器）');
		o.value('ultra', '强力（Ultra：额外拦截系统/电视/App 遥测）');
		o.default = 'off';
		o.rmempty = false;
		o.description = 'yamabiko v314.72+ 原生支持，自动经隧道拉取 HaGeZi / AdGuard / anti-AD / EasyList 规则并每日更新，对全屋网关设备生效。';
		o = s.taboption('basic', form.Value, 'ads_allow', '广告拦截放行白名单');
		o.depends('ads_level', 'standard');
		o.depends('ads_level', 'ultra');
		o.placeholder = '如: example.com, tracker.example.org（逗号分隔，自动含子域名）';
		o.rmempty = true;

		o = s.taboption('failover', form.Flag, 'auto_switch', '启用自动故障切换与择优');
		o.default = '0';
		o.rmempty = false;
		o.description = '每分钟巡检主出口与各分流通道；遇到节点掉线、高丢包或高延迟时自动无缝热切换至健康候选节点。';

		o = s.taboption('failover', form.MultiValue, 'auto_switch_nodes', '主出口候选节点（多选）');
		o.depends('auto_switch', '1');
		o.rmempty = true;
		o.display_size = 10;
		o.description = '按点击先后顺序决定故障切换优先级；留空则默认使用「节点列表」中全部已启用节点。';
		for (var mIdx = 0; mIdx < nodeNames.length; mIdx++) o.value(nodeNames[mIdx], nodeNames[mIdx]);
		o.cfgvalue = function(section_id) {
			var v = uci.get('yamabiko', section_id, 'auto_switch_nodes');
			if (Array.isArray(v)) return v;
			return (v || '').trim() ? (v || '').trim().split(/[\s,]+/) : [];
		};
		o.renderWidget = function(section_id, option_index, cfgvalue) {
			var saved = L.toArray(cfgvalue != null ? cfgvalue : this.default).filter(function(x) {
				return nodeNames.indexOf(x) !== -1;
			});
			var ordered = saved.slice();
			var initSort = saved.slice();
			for (var i = 0; i < nodeNames.length; i++) {
				if (initSort.indexOf(nodeNames[i]) === -1) initSort.push(nodeNames[i]);
			}

			var choices = (typeof this.transformChoices === 'function' && this.transformChoices()) || {};
			var ddOpts = {
				id: this.cbid(section_id),
				sort: initSort,
				multiple: true,
				optional: true,
				select_placeholder: this.placeholder || '请先在下方节点列表添加节点',
				display_items: this.display_size || 10,
				dropdown_items: -1,
				disabled: (this.readonly != null) ? this.readonly : this.map.readonly
			};
			if (typeof this.getValidator === 'function') {
				ddOpts.validate = this.getValidator(section_id);
			}
			var widget = new ui.Dropdown(saved, choices, ddOpts);

			var el = widget.render();
			el.addEventListener('cbi-dropdown-change', function() {
				var ul = el.querySelector('ul');
				if (!ul) return;
				var selLis = ul.querySelectorAll('li[data-value][selected]');
				var curSet = {};
				for (var j = 0; j < selLis.length; j++) {
					curSet[selLis[j].getAttribute('data-value')] = true;
				}
				ordered = ordered.filter(function(v) { return !!curSet[v]; });
				for (var k = 0; k < selLis.length; k++) {
					var val = selLis[k].getAttribute('data-value');
					if (ordered.indexOf(val) === -1) ordered.push(val);
				}

				var byVal = {};
				var allLis = ul.querySelectorAll('li[data-value]');
				for (var a = 0; a < allLis.length; a++) {
					byVal[allLis[a].getAttribute('data-value')] = allLis[a];
				}
				var finalOrder = ordered.slice();
				for (var b = 0; b < nodeNames.length; b++) {
					if (finalOrder.indexOf(nodeNames[b]) === -1) finalOrder.push(nodeNames[b]);
				}
				for (var c = 0; c < finalOrder.length; c++) {
					var li = byVal[finalOrder[c]];
					if (li) ul.appendChild(li);
				}
			});
			return el;
		};

		o = s.taboption('failover', form.Value, 'auto_switch_loss', '丢包触发阈值 (%)');
		o.depends('auto_switch', '1');
		o.datatype = 'range(1,100)';
		o.default = '15';
		o.placeholder = '15';
		o.rmempty = false;

		o = s.taboption('failover', form.Value, 'auto_switch_rtt', '延迟触发阈值 (ms)');
		o.depends('auto_switch', '1');
		o.datatype = 'range(50,5000)';
		o.default = '300';
		o.placeholder = '300';
		o.rmempty = false;

		o = s.taboption('failover', form.Flag, 'auto_failback', '主节点恢复后自动切回');
		o.depends('auto_switch', '1');
		o.default = '1';
		o.rmempty = false;
		o.description = '当前运行在备用节点时，若默认主出口或分流通道主节点恢复健康，自动无缝切回主节点。';

		o = s.taboption('transport', form.Value, 'paths', '并发路径'); o.datatype = 'range(1,16)'; o.default = '4'; o.rmempty = false;
		o = s.taboption('transport', form.ListValue, 'transport', '传输模式');
		o.value('udp', 'UDP（推荐）'); o.value('faketcp-auto', 'Fake-TCP 自动回落'); o.value('faketcp', 'Fake-TCP'); o.value('auto', 'UDP / TCP 自动'); o.default = 'udp';
		o = s.taboption('transport', form.Flag, 'fec', '开启 FEC 纠错'); o.default = '1'; o.rmempty = false;
		o = s.taboption('transport', form.Flag, 'obfs', '开启混淆'); o.default = '1'; o.rmempty = false;
		o = s.taboption('transport', form.Flag, 'streams_udp', '启用 UDP 流模式'); o.default = '0'; o.rmempty = false;
		o = s.taboption('transport', form.ListValue, 'look', '默认流量伪装'); o.value('', '无（使用 obfs）'); o.value('quic', 'Chrome QUIC Initial'); o.default = '';
		o = s.taboption('transport', form.Value, 'look_name', 'QUIC 伪装域名'); o.placeholder = 'v313.33+ 可留空自动挑选'; o.rmempty = true;
		o = s.taboption('transport', form.Value, 'max_rate', '上行限速'); o.placeholder = '如: 50M'; o.rmempty = true;
		o = s.taboption('transport', form.Value, 'conn_window', '流窗口大小'); o.placeholder = '默认 32M'; o.rmempty = true;

		s = m.section(form.GridSection, 'gw_node', '节点列表',
			'TUN 网关仅使用此列表中的已启用节点；支持粘贴 tsubasa:// 链接导入或从 SOCKS5 实例一键导入。');
		s.addremove = true; s.anonymous = true; s.sortable = true; s.nodescriptions = true;
		var nodeRttCells = {};
		var origNodeAdd = s.renderSectionAdd;
		s.renderSectionAdd = function(extra_class) {
			var el = origNodeAdd.call(this, extra_class);
			el.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-positive', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, openImportLinksModal) }, '粘贴 tsubasa:// 链接导入节点'));
			el.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-action', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, openImportUrlModal) }, '从 URL 导入节点'));
			el.appendChild(E('button', { 'class': 'btn cbi-button', 'style': 'margin-left:8px;', 'click': ui.createHandlerFn(this, importFromSocksInstances) }, '从 SOCKS5 实例导入节点'));
			return el;
		};
		o = s.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = s.option(form.Value, 'name', '节点名称'); o.placeholder = '如: hk'; o.rmempty = false;
		o = s.option(form.Value, 'server', '服务端地址:端口'); o.placeholder = '如: hk.example.com:15300'; o.rmempty = false;
		o = s.option(form.Value, 'password', '预共享密码'); o.password = true; o.modalonly = true; o.rmempty = false;
		o = s.option(form.Value, 'via', '中转节点 (via)');
		o.value('', '直连（不中转）');
		for (var vIdx = 0; vIdx < nodeNames.length; vIdx++) o.value(nodeNames[vIdx], '经由 ' + nodeNames[vIdx] + ' 中转');
		o.placeholder = '留空直连，或选同网 Mesh 节点中转 (v313.70+)';
		o.rmempty = true;
		o = s.option(form.Value, 'query', '链接附加参数'); o.placeholder = '如: look=quic 或 also=...'; o.rmempty = true;
		o = s.option(form.DummyValue, '_rtt', '实时状态');
		o.modalonly = false;
		o.rawhtml = false;
		o.textvalue = function(section_id) {
			var en = uci.get('yamabiko', section_id, 'enabled');
			var n = (uci.get('yamabiko', section_id, 'name') || '').trim();
			if (en === '0') return renderBadge('已禁用', '#607d8b');
			if (!gwStatus.running) return renderBadge('未运行', '#607d8b');
			var isActive = (gwStatus.detail && gwStatus.detail.active === n);
			var sp = renderBadge(isActive ? '当前 · 探测中' : '探测中…', isActive ? '#00695c' : '#455a64');
			if (n) nodeRttCells[n] = { el: sp, active: isActive };
			return sp;
		};

		var laneRuntimeMap = {};
		var rtLanes = (gwStatus.running && gwStatus.detail && Array.isArray(gwStatus.detail.lanes)) ? gwStatus.detail.lanes : [];
		for (var rli = 0; rli < rtLanes.length; rli++) {
			if (rtLanes[rli] && rtLanes[rli].name) laneRuntimeMap[rtLanes[rli].name] = rtLanes[rli];
		}

		s = m.section(form.GridSection, 'gw_lane', '分流通道',
			'将通道名绑定到主出口节点，并可多选备用节点（v314.67+ 支持 by:site / by:connection 并发聚合、goes:last 低优先级让路及 country:xx 按国家选优）。');
		s.addremove = true; s.anonymous = true; s.nodescriptions = true;
		o = s.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = s.option(form.Value, 'name', '通道名'); o.placeholder = '如: ai / emby / gdrive'; o.rmempty = false;
		o = s.option(form.Value, 'node', '主绑定节点'); o.placeholder = '节点名，或 country:jp 等国家匹配'; o.rmempty = false;
		for (var k = 0; k < nodeNames.length; k++) o.value(nodeNames[k], nodeNames[k]);
		o.value('country:jp', 'country:jp（日本最快节点）');
		o.value('country:us', 'country:us（美国最快节点）');
		o.value('country:hk', 'country:hk（香港最快节点）');
		o.value('country:sg', 'country:sg（新加坡最快节点）');
		o = s.option(form.MultiValue, 'fallback_nodes', '备用 / 聚合节点');
		o.rmempty = true;
		for (var k2 = 0; k2 < nodeNames.length; k2++) o.value(nodeNames[k2], nodeNames[k2]);
		o = s.option(form.ListValue, 'balance', '调度模式');
		o.value('', '主备择优（默认）');
		o.value('by:site', '按域名并发 (by:site)');
		o.value('by:connection', '按连接聚合 (by:connection)');
		o.default = '';
		o.rmempty = true;
		o = s.option(form.Flag, 'goes_last', '低优先级 (goes:last)');
		o.default = '0';
		o.editable = true;
		o.rmempty = false;
		o = s.option(form.DummyValue, '_lane_status', '实时状态');
		o.modalonly = false;
		o.textvalue = function(section_id) {
			var lname = (uci.get('yamabiko', section_id, 'name') || '').trim();
			var ln = laneRuntimeMap[lname];
			if (!gwStatus.running || !ln) return renderBadge('未运行', '#607d8b');
			var curOn = ln.on || ln.exit || '-';
			var rtt = (ln.rtt_ms != null && ln.rtt_ms > 0) ? (ln.rtt_ms + 'ms') : '-';
			var lossPct = (ln.loss != null) ? (Math.round(ln.loss * 100) + '%') : '0%';
			var dotColor = ln.closed ? '#e53935' : ((ln.loss > 0.05 || (ln.rtt_ms || 0) > 250) ? '#fb8c00' : '#43a047');
			return E('span', { 'style': 'display:inline-flex;align-items:center;gap:5px;font-family:monospace;font-size:12px;white-space:nowrap;' }, [
				E('span', { 'style': 'display:inline-block;width:8px;height:8px;border-radius:50%;background:' + dotColor + ';' }),
				curOn + ' · ' + rtt + ' · 丢包 ' + lossPct
			]);
		};
		o = s.option(form.DummyValue, '_lane_switch', '热切换');
		o.modalonly = false;
		o.textvalue = function(section_id) {
			var lname = (uci.get('yamabiko', section_id, 'name') || '').trim();
			var ln = laneRuntimeMap[lname];
			if (!gwStatus.running || !ln || !nodeNames.length) return '-';
			var curOn = ln.on || ln.exit || '';
			var lSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:82px;padding:1px 4px;height:26px;font-size:12px;margin-right:4px;' },
				nodeNames.map(function(n) {
					var opt = E('option', { 'value': n }, n);
					if (n === curOn) opt.selected = true;
					return opt;
				})
			);
			var lBtn = E('button', {
				'class': 'btn cbi-button',
				'style': 'padding:1px 8px;height:26px;font-size:12px;',
				'click': ui.createHandlerFn(this, function() {
					var target = lSel.value;
					return callGatewaySwitch(target, lname).then(function(res) {
						if (res && res.ok) {
							ui.addNotification(null, E('p', '通道「' + lname + '」已无缝热切换至 ' + target), 'info');
							setTimeout(function() { window.location.reload(); }, 700);
						} else {
							ui.addNotification(null, E('p', '通道切换失败: ' + ((res && res.error) || '未知错误')), 'error');
						}
					});
				})
			}, '热切');
			return E('div', { 'style': 'display:inline-flex;align-items:center;white-space:nowrap;' }, [ lSel, lBtn ]);
		};

		var laneNames = [];
		var laneSections = uci.sections('yamabiko', 'gw_lane');
		for (var ls = 0; ls < laneSections.length; ls++) {
			if (laneSections[ls].enabled === '0') continue;
			var ln = (laneSections[ls].name || '').trim();
			if (ln && laneNames.indexOf(ln) === -1) laneNames.push(ln);
		}

		s = m.section(form.GridSection, 'gw_rule', '分流规则',
			'自上而下匹配，支持 v313.70 全量规则（域名 / geosite / 国家 / 局域网设备 / 端口 / Lua / 外部规则集），动作可直接指向通道名或节点名。');
		s.addremove = true; s.anonymous = true; s.sortable = true; s.nodescriptions = true;
		var origRuleAdd = s.renderSectionAdd;
		s.renderSectionAdd = function(extra_class) {
			var el = origRuleAdd.call(this, extra_class);
			el.style.display = 'flex';
			el.style.flexWrap = 'wrap';
			el.style.alignItems = 'center';
			el.style.gap = '8px';
			el.appendChild(E('button', { 'class': 'btn cbi-button cbi-button-positive', 'click': ui.createHandlerFn(this, openImportRulesModal) }, '批量导入分流规则'));
			el.appendChild(E('button', { 'class': 'btn cbi-button', 'click': ui.createHandlerFn(this, loadDefaultRulesPreset) }, '载入默认推荐规则'));
			if (gwStatus.running) {
				var testTarget = E('input', {
					'type': 'text',
					'class': 'cbi-input-text',
					'placeholder': '域名或 IP，如 openai.com',
					'style': 'width:220px;margin:0;'
				});
				var testPort = E('input', {
					'type': 'text',
					'class': 'cbi-input-text',
					'placeholder': '端口',
					'style': 'width:76px;margin:0;'
				});
				var testProto = E('select', { 'class': 'cbi-input-select', 'style': 'width:82px;margin:0;' }, [
					E('option', { 'value': '' }, 'TCP'),
					E('option', { 'value': '1' }, 'UDP')
				]);
				var lanHosts = Array.isArray(gwStatus.lan_hosts) ? gwStatus.lan_hosts : [];
				var testDev = E('select', { 'class': 'cbi-input-select', 'style': 'width:150px;margin:0;' }, [
					E('option', { 'value': '' }, '任意设备')
				].concat(lanHosts.map(function(h) {
					return E('option', { 'value': h.ip }, (h.name ? (h.name + ' (' + h.ip + ')') : h.ip));
				})));
				var testOut = E('span', { 'style': 'font-size:12.5px;margin-left:4px;' }, '');
				var runTest = function() {
					var raw = (testTarget.value || '').trim();
					var port = (testPort.value || '').trim();
					var udp = testProto.value || '';
					var dev = testDev.value || '';
					if (!raw && !port && !dev) {
						testOut.textContent = '请输入域名、IP、端口或设备';
						testOut.style.color = '#fb8c00';
						return;
					}
					var isIp = /^[0-9.]+$/.test(raw) || raw.indexOf(':') !== -1;
					testOut.textContent = '测试中…';
					testOut.style.color = '#90a4ae';
					return callRouteTry(isIp ? '' : raw, isIp ? raw : '', port, udp, dev).then(function(res) {
						if (res && res.ok && res.data) {
							var d = res.data;
							var parts = [ '动作: ' + (d.way || '-') ];
							if (d.exit) parts.push('出口: ' + d.exit);
							if (d.by) parts.push('命中: ' + d.by);
							if (d.problem) parts.push('提示: ' + d.problem);
							testOut.textContent = '✓ ' + parts.join(' · ');
							testOut.style.color = d.way === 'block' ? '#ef5350' : (d.way === 'direct' ? '#42a5f5' : '#4caf50');
						} else {
							testOut.textContent = '✗ ' + ((res && res.error) || '测试失败');
							testOut.style.color = '#ef5350';
						}
					});
				};
				testTarget.addEventListener('keydown', function(ev) { if (ev.key === 'Enter') { ev.preventDefault(); runTest(); } });
				el.appendChild(E('div', {
					'style': 'flex:1 0 100%;width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:6px;padding-top:10px;border-top:1px solid rgba(128,128,128,0.2);'
				}, [
					E('span', { 'style': 'font-size:12.5px;font-weight:600;opacity:0.8;white-space:nowrap;' }, '规则测试：'),
					testTarget, testPort, testProto, testDev,
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'style': 'margin:0;white-space:nowrap;', 'click': ui.createHandlerFn(this, runTest) }, '测试命中'),
					testOut
				]));
			}
			return el;
		};
		o = s.option(form.Flag, 'enabled', '启用'); o.default = '1'; o.editable = true; o.rmempty = false;
		o = s.option(form.ListValue, 'kind', '规则类型');
		o.value('suffix',  'suffix（域名后缀）');
		o.value('domain',  'domain（精确域名）');
		o.value('keyword', 'keyword（域名关键字）');
		o.value('geosite', 'geosite（内置分类，如 netflix / openai）');
		o.value('country', 'country（国家 IP 段，如 cn / jp）');
		o.value('device',  'device（局域网设备 IP/网段，如 10.0.0.50）');
		o.value('cidr',    'cidr（目标 IP 网段）');
		o.value('port',    'port（目标端口，如 22 / 6881-6999）');
		o.value('tcp',     'tcp（仅 TCP 端口）');
		o.value('udp',     'udp（仅 UDP 端口，如 443）');
		o.value('app',     'app（进程名）');
		o.value('lua',     'lua（Lua 条件表达式）');
		o.value('list',    'list（外部规则集 URL 或文件）');
		o.default = 'suffix'; o.rmempty = false;
		o = s.option(form.Value, 'value', '匹配值'); o.placeholder = '如: openai.com / netflix / cn / 10.0.0.50 / 443 / https://...'; o.rmempty = false;
		o = s.option(form.Value, 'way', '分流动作 / 通道 / 节点');
		o.value('direct', 'direct（直连）');
		o.value('proxy',  'proxy（主出口代理）');
		o.value('block',  'block（拦截）');
		for (var lni = 0; lni < laneNames.length; lni++) o.value(laneNames[lni], laneNames[lni] + '（分流通道）');
		for (var nni = 0; nni < nodeNames.length; nni++) o.value(nodeNames[nni], nodeNames[nni] + '（指定节点）');
		o.default = 'proxy'; o.rmempty = false;

		var self = this;
		return m.render().then(function(mapEl) {
			if (gwStatus.running) {
				var liveRtt = {};
				if (gwStatus.detail && Array.isArray(gwStatus.detail.lanes)) {
					for (var li = 0; li < gwStatus.detail.lanes.length; li++) {
						var litem = gwStatus.detail.lanes[li];
						var lnode = litem && (litem.on || litem.exit);
						if (lnode && !litem.closed && litem.rtt_ms > 0) liveRtt[lnode] = litem.rtt_ms;
					}
				}
				callNodesProbe().then(function(res) {
					if (res && res.ok && Array.isArray(res.data)) {
						var byName = {};
						for (var p = 0; p < res.data.length; p++) {
							var nd = res.data[p];
							if (nd && nd.name) byName[nd.name] = nd;
						}
						for (var name in nodeRttCells) {
							var cell = nodeRttCells[name];
							var rec = byName[name];
							var meshRec = byName[name + '.internal'];
							var ok = false, rtt = 0;
							if (rec && rec.ok) {
								ok = true; rtt = rec.rtt_ms;
							} else if (liveRtt[name]) {
								ok = true; rtt = liveRtt[name];
							} else if (meshRec && meshRec.ok) {
								ok = true; rtt = meshRec.rtt_ms;
							}
							var prefix = cell.active ? '当前 · ' : '';
							cell.el.textContent = ok ? (prefix + rtt + ' ms') : (prefix + '不可达');
							cell.el.style.background = !ok ? '#c62828' : (cell.active ? '#00695c' : (rtt < 120 ? '#2e7d32' : (rtt < 250 ? '#ef6c00' : '#d84315')));
						}
					}
				}).catch(function() {});
			}
			return E('div', {}, [ renderHeader.call(self, gwStatus, nodeNames), mapEl ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestartRender();
		}).then(function() {
			ui.addNotification(null, E('p', 'TUN 网关配置已写入 config.toml 并重启 Yamabiko'), 'info');
			window.location.reload();
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
