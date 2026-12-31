'use strict';
'require view';
'require rpc';
'require uci';
'require ui';

var callFlows = rpc.declare({ object: 'luci.yamabiko', method: 'flows' });
var callFlowsCut = rpc.declare({ object: 'luci.yamabiko', method: 'flows_cut', params: [ 'name' ] });
var callGatewayStatus = rpc.declare({ object: 'luci.yamabiko', method: 'gateway_status' });
var callNamesStatus = rpc.declare({ object: 'luci.yamabiko', method: 'names_status' });
var callNamesTry = rpc.declare({ object: 'luci.yamabiko', method: 'names_try', params: [ 'name' ] });
var callQuickRuleAdd = rpc.declare({ object: 'luci.yamabiko', method: 'quick_rule_add', params: [ 'kind', 'value', 'way' ] });

function renderBadge(text, bg, fg) {
	return E('span', {
		style: 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;margin-right:6px;background:' + bg + ';color:' + (fg || '#fff') + ';'
	}, text);
}

function fmtBytes(n) {
	n = Number(n || 0);
	if (n < 1024) return n + ' B';
	if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
	if (n < 1073741824) return (n / 1048576).toFixed(2) + ' MB';
	return (n / 1073741824).toFixed(2) + ' GB';
}

function fmtSpeed(bps) {
	bps = Number(bps || 0);
	if (bps <= 0) return '0 B/s';
	if (bps < 1024) return Math.round(bps) + ' B/s';
	if (bps < 1048576) return (bps / 1024).toFixed(1) + ' KB/s';
	if (bps < 1073741824) return (bps / 1048576).toFixed(2) + ' MB/s';
	return (bps / 1073741824).toFixed(2) + ' GB/s';
}

function fmtDuration(ms) {
	ms = Number(ms || 0);
	if (ms <= 0) return '-';
	var s = Math.floor(ms / 1000);
	if (s < 60) return s + 's';
	var m = Math.floor(s / 60);
	s = s % 60;
	if (m < 60) return m + 'm ' + s + 's';
	var h = Math.floor(m / 60);
	m = m % 60;
	return h + 'h ' + m + 'm';
}

function getUp(fl) {
	return Number(fl.up != null ? fl.up : (fl.tx_bytes || fl.bytes_up || fl.sent || 0));
}

function getDown(fl) {
	return Number(fl.down != null ? fl.down : (fl.rx_bytes || fl.bytes_down || fl.received || 0));
}

function getExit(fl) {
	return fl.exit || fl.on || fl.way || (fl.counted === false ? 'direct' : '');
}

function getSource(fl) {
	var parts = [];
	var dev = fl.device || fl.src || fl.client || '';
	if (dev) parts.push(dev);
	if (fl.app) {
		parts.push(fl.pid ? (fl.app + ' (' + fl.pid + ')') : fl.app);
	}
	return parts.length ? parts.join(' · ') : '-';
}

function stripPort(addr) {
	addr = (addr || '').trim();
	if (!addr) return '';
	if (addr.indexOf('[') === 0) {
		var end = addr.indexOf(']');
		return end > 0 ? addr.slice(1, end) : addr;
	}
	var idx = addr.lastIndexOf(':');
	return idx > 0 ? addr.slice(0, idx) : addr;
}

function collectWayChoices() {
	var opts = [
		{ v: 'direct', l: 'direct（直连）' },
		{ v: 'block',  l: 'block（拦截）' },
		{ v: 'proxy',  l: 'proxy（主出口）' }
	];
	var seen = { direct: true, block: true, proxy: true };
	var lanes = uci.sections('yamabiko', 'gw_lane');
	for (var i = 0; i < lanes.length; i++) {
		if (lanes[i].enabled === '0') continue;
		var ln = (lanes[i].name || '').trim();
		if (ln && !seen[ln]) {
			seen[ln] = true;
			opts.push({ v: ln, l: ln + '（通道）' });
		}
	}
	var nodes = uci.sections('yamabiko', 'gw_node');
	for (var j = 0; j < nodes.length; j++) {
		if (nodes[j].enabled === '0') continue;
		var nn = (nodes[j].name || '').trim();
		if (nn && !seen[nn]) {
			seen[nn] = true;
			opts.push({ v: nn, l: nn + '（节点）' });
		}
	}
	return opts;
}

function addQuickRule(kind, value, way) {
	return callQuickRuleAdd(kind, value, way).then(function(res) {
		if (res && res.ok) {
			ui.addNotification(null, E('p', '已添加规则「' + res.rule + '」并' + (res.reloaded ? '热重载生效' : '重启生效')), 'info');
		} else {
			ui.addNotification(null, E('p', '添加规则失败: ' + ((res && res.error) || '未知错误')), 'error');
		}
		return res;
	});
}

function openQuickRuleModal(targetName, targetAddr, wayChoices, preferKind) {
	var rawIp = stripPort(targetAddr);
	var ipCidr = rawIp ? (rawIp.indexOf(':') !== -1 ? rawIp + '/128' : rawIp + '/32') : '';
	var defaultKind = preferKind || (targetName ? 'suffix' : 'cidr');
	var defaultVal = (defaultKind === 'cidr') ? (ipCidr || targetName || '') : (targetName || ipCidr || '');

	var kindSel = E('select', { 'class': 'cbi-input-select', 'style': 'width:100%;margin:6px 0;' }, [
		E('option', { 'value': 'suffix', 'selected': defaultKind === 'suffix' ? 'selected' : null }, 'suffix（域名后缀）'),
		E('option', { 'value': 'domain', 'selected': defaultKind === 'domain' ? 'selected' : null }, 'domain（精确域名）'),
		E('option', { 'value': 'cidr', 'selected': defaultKind === 'cidr' ? 'selected' : null }, 'cidr（目标 IP/网段）')
	]);
	var valInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'value': defaultVal, 'style': 'width:100%;margin:6px 0;' });
	var waySel = E('select', { 'class': 'cbi-input-select', 'style': 'width:100%;margin:6px 0;' },
		wayChoices.map(function(c) { return E('option', { 'value': c.v }, c.l); })
	);

	var quickPickRow = [];
	if (targetName && ipCidr) {
		quickPickRow = [
			E('div', { 'style': 'display:flex;gap:8px;margin-bottom:8px;' }, [
				E('button', {
					'class': 'btn cbi-button',
					'style': 'font-size:12px;padding:3px 10px;',
					'click': function() { kindSel.value = 'suffix'; valInput.value = targetName; }
				}, '使用域名: ' + targetName),
				E('button', {
					'class': 'btn cbi-button',
					'style': 'font-size:12px;padding:3px 10px;',
					'click': function() { kindSel.value = 'cidr'; valInput.value = ipCidr; }
				}, '使用 IP: ' + ipCidr)
			])
		];
	}

	ui.showModal('设置分流规则', [
		E('p', {}, '选择匹配网址或 IP 以及动作，确定后立即写入 UCI 并热重载生效：')
	].concat(quickPickRow).concat([
		E('label', { 'style': 'font-size:12px;opacity:0.8;' }, '规则类型'),
		kindSel,
		E('label', { 'style': 'font-size:12px;opacity:0.8;' }, '匹配网址 / IP'),
		valInput,
		E('label', { 'style': 'font-size:12px;opacity:0.8;' }, '分流动作 / 通道 / 节点'),
		waySel,
		E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, [
			E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var v = (valInput.value || '').trim();
					if (!v) return;
					return addQuickRule(kindSel.value, v, waySel.value).then(function() {
						ui.hideModal();
					});
				}
			}, '添加并生效')
		])
	]));
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callFlows().catch(function() { return { ok: false, error: '无法连接控制接口' }; }),
			callGatewayStatus().catch(function() { return { lan_hosts: [], detail: null }; }),
			callNamesStatus().catch(function() { return { ok: false, error: 'DNS 探测接口不可用' }; })
		]);
	},

	render: function(loaded) {
		var initial = loaded[1] || {};
		var gwStatus = loaded[2] || {};
		var initialNames = loaded[3] || {};
		var wayChoices = collectWayChoices();

		var activeTab = 'flows';
		var timer = null;
		var paused = false;
		var latestFlows = (initial && initial.ok && initial.data && Array.isArray(initial.data.flows)) ? initial.data.flows : [];
		var latestErr = (initial && !initial.ok) ? (initial.error || '未运行') : '';
		var prevAtMs = (initial && initial.ok && initial.data && initial.data.at_ms) ? Number(initial.data.at_ms) : Date.now();
		var prevMap = {};
		for (var initIdx = 0; initIdx < latestFlows.length; initIdx++) {
			var f0 = latestFlows[initIdx];
			if (f0 && f0.id) prevMap[f0.id] = { up: getUp(f0), down: getDown(f0) };
		}
		var speedMap = {};
		var totalUpSpeed = 0;
		var totalDownSpeed = 0;

		// ── Tab 1: Active Flows ────────────────────────────────────────────
		var summaryEl = E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;' });
		var searchInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': '搜索域名 / IP / 进程 / 出口…',
			'style': 'width:200px;'
		});
		var exitFilter = E('select', { 'class': 'cbi-input-select', 'style': 'width:140px;' }, [
			E('option', { 'value': 'all' }, '全部出口')
		]);
		var sortSelect = E('select', { 'class': 'cbi-input-select', 'style': 'width:130px;' }, [
			E('option', { 'value': 'speed' }, '按实时网速'),
			E('option', { 'value': 'traffic' }, '按累计流量'),
			E('option', { 'value': 'newest' }, '按最新连接')
		]);
		var pauseBtn = E('button', { 'class': 'btn cbi-button' }, '暂停刷新');
		var refreshBtn = E('button', { 'class': 'btn cbi-button cbi-button-action' }, '立即刷新');
		var tbody = E('tbody', {});

		function renderFlowsTable() {
			while (summaryEl.firstChild) summaryEl.removeChild(summaryEl.firstChild);
			if (latestErr) {
				summaryEl.appendChild(renderBadge(latestErr, '#d32f2f'));
			} else {
				var totalUp = 0, totalDown = 0;
				for (var a = 0; a < latestFlows.length; a++) {
					totalUp += getUp(latestFlows[a]);
					totalDown += getDown(latestFlows[a]);
				}
				summaryEl.appendChild(renderBadge('活跃连接: ' + latestFlows.length, '#2e7d32'));
				summaryEl.appendChild(renderBadge('↑ ' + fmtSpeed(totalUpSpeed), '#1565c0'));
				summaryEl.appendChild(renderBadge('↓ ' + fmtSpeed(totalDownSpeed), '#00695c'));
				summaryEl.appendChild(renderBadge('累计 ↑' + fmtBytes(totalUp) + ' / ↓' + fmtBytes(totalDown), '#455a64'));
			}

			var curSel = exitFilter.value || 'all';
			var seenEx = {};
			var exOpts = [];
			for (var e = 0; e < latestFlows.length; e++) {
				var exName = getExit(latestFlows[e]);
				if (exName && !seenEx[exName]) {
					seenEx[exName] = true;
					exOpts.push(exName);
				}
			}
			exOpts.sort();
			while (exitFilter.firstChild) exitFilter.removeChild(exitFilter.firstChild);
			exitFilter.appendChild(E('option', { 'value': 'all' }, '全部出口 (' + latestFlows.length + ')'));
			for (var k = 0; k < exOpts.length; k++) {
				var opt = E('option', { 'value': exOpts[k] }, exOpts[k] === 'direct' ? '直连 (direct)' : exOpts[k]);
				if (exOpts[k] === curSel) opt.selected = true;
				exitFilter.appendChild(opt);
			}

			var q = (searchInput.value || '').trim().toLowerCase();
			var fExit = exitFilter.value || 'all';
			var sortBy = sortSelect.value || 'speed';
			var filtered = [];
			for (var i = 0; i < latestFlows.length; i++) {
				var fl = latestFlows[i];
				var ex = getExit(fl) || '-';
				if (fExit !== 'all' && ex !== fExit) continue;
				var name = fl.name || '';
				var addr = fl.addr || fl.dest || fl.remote || '';
				var lane = fl.lane || '';
				var proto = (fl.proto || 'tcp').toUpperCase();
				var src = getSource(fl);
				if (q) {
					var hay = (name + ' ' + addr + ' ' + ex + ' ' + lane + ' ' + proto + ' ' + src).toLowerCase();
					if (hay.indexOf(q) === -1) continue;
				}
				var sp = (fl.id && speedMap[fl.id]) ? speedMap[fl.id] : { up: 0, down: 0 };
				filtered.push({
					fl: fl, ex: ex, name: name, addr: addr, lane: lane, proto: proto, src: src,
					up: getUp(fl), down: getDown(fl), upSpeed: sp.up, downSpeed: sp.down
				});
			}

			filtered.sort(function(a, b) {
				if (sortBy === 'newest') return (a.fl.age_ms || 0) - (b.fl.age_ms || 0);
				if (sortBy === 'speed') {
					var sd = (b.upSpeed + b.downSpeed) - (a.upSpeed + a.downSpeed);
					if (sd !== 0) return sd;
				}
				var td = (b.up + b.down) - (a.up + a.down);
				if (td !== 0) return td;
				if (a.name && !b.name) return -1;
				if (!a.name && b.name) return 1;
				return (a.fl.age_ms || 0) - (b.fl.age_ms || 0);
			});

			var rows = [];
			for (var j = 0; j < filtered.length && j < 200; j++) {
				(function(item) {
					var targetNodes = [];
					if (item.name) {
						targetNodes.push(E('div', {}, [
							E('a', {
								'href': '#',
								'title': '点击为该域名设置分流规则',
								'style': 'font-weight:600;color:inherit;text-decoration:underline dotted;cursor:pointer;',
								'click': function(ev) {
									ev.preventDefault();
									openQuickRuleModal(item.name, item.addr, wayChoices, 'suffix');
								}
							}, item.name)
						]));
					}
					if (item.addr) {
						targetNodes.push(E('div', {}, [
							E('a', {
								'href': '#',
								'title': '点击为该 IP 设置分流规则',
								'style': (item.name ? 'font-size:11px;opacity:0.72;' : 'font-weight:600;') + 'color:inherit;text-decoration:underline dotted;cursor:pointer;',
								'click': function(ev) {
									ev.preventDefault();
									openQuickRuleModal(item.name, item.addr, wayChoices, 'cidr');
								}
							}, item.addr)
						]));
					}
					if (!targetNodes.length) targetNodes.push(E('div', {}, '-'));

					var exitCell = [
						renderBadge(item.ex === 'direct' ? '直连' : item.ex, item.ex === 'direct' ? '#607d8b' : '#1565c0')
					];
					if (item.lane) exitCell.push(renderBadge(item.lane, '#00695c'));

					var upCell = [
						E('div', { 'style': item.upSpeed > 0 ? 'font-weight:600;color:#42a5f5;' : 'opacity:0.6;' }, fmtSpeed(item.upSpeed)),
						E('div', { 'style': 'font-size:11px;opacity:0.65;' }, fmtBytes(item.up))
					];
					var downCell = [
						E('div', { 'style': item.downSpeed > 0 ? 'font-weight:600;color:#26a69a;' : 'opacity:0.6;' }, fmtSpeed(item.downSpeed)),
						E('div', { 'style': 'font-size:11px;opacity:0.65;' }, fmtBytes(item.down))
					];

					var actBtns = [];
					if (item.name || item.addr) {
						actBtns.push(E('button', {
							'class': 'btn cbi-button',
							'style': 'padding:2px 8px;font-size:11px;margin-right:4px;',
							'click': function() { openQuickRuleModal(item.name, item.addr, wayChoices); }
						}, '+ 规则'));
					}
					if (item.name) {
						actBtns.push(E('button', {
							'class': 'btn cbi-button cbi-button-negative',
							'style': 'padding:2px 8px;font-size:11px;',
							'click': function() {
								return callFlowsCut(item.name).then(function(res) {
									if (res && res.ok) {
										var cnt = (res.data && res.data.closed != null) ? res.data.closed : 0;
										ui.addNotification(null, E('p', '已断开 ' + item.name + ' 的 ' + cnt + ' 条连接'), 'info');
										fetchFlowsNow();
									} else {
										ui.addNotification(null, E('p', '断开失败: ' + ((res && res.error) || '未知错误')), 'error');
									}
								});
							}
						}, '断开'));
					}

					rows.push(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td' }, [ renderBadge(item.proto, item.proto === 'UDP' ? '#6a1b9a' : '#455a64') ]),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;word-break:break-all;' }, targetNodes),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;font-size:12px;opacity:0.85;' }, item.src),
						E('td', { 'class': 'td' }, exitCell),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, upCell),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, downCell),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;opacity:0.75;' }, fmtDuration(item.fl.age_ms)),
						E('td', { 'class': 'td', 'style': 'white-space:nowrap;' }, actBtns)
					]));
				})(filtered[j]);
			}

			while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
			if (!rows.length) {
				tbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': '8', 'style': 'text-align:center;opacity:0.7;padding:20px;' },
						latestErr ? latestErr : '当前没有匹配的活跃连接')
				]));
			} else {
				for (var r = 0; r < rows.length; r++) tbody.appendChild(rows[r]);
			}
		}

		function fetchFlowsNow() {
			return callFlows().then(function(res) {
				if (res && res.ok && res.data && Array.isArray(res.data.flows)) {
					var nowMs = res.data.at_ms ? Number(res.data.at_ms) : Date.now();
					var dtSec = (nowMs - prevAtMs) / 1000;
					if (dtSec < 0.3 || dtSec > 30) dtSec = 2;

					var nextMap = {};
					var nextSpeed = {};
					var sumUpSp = 0, sumDownSp = 0;
					var list = res.data.flows;
					for (var i = 0; i < list.length; i++) {
						var fl = list[i];
						var up = getUp(fl);
						var down = getDown(fl);
						var upSp = 0, downSp = 0;
						if (fl.id && prevMap[fl.id]) {
							upSp = Math.max(0, (up - prevMap[fl.id].up) / dtSec);
							downSp = Math.max(0, (down - prevMap[fl.id].down) / dtSec);
						} else if (fl.age_ms > 0 && fl.age_ms <= (dtSec * 1000 + 800)) {
							upSp = up / dtSec;
							downSp = down / dtSec;
						}
						if (fl.id) {
							nextMap[fl.id] = { up: up, down: down };
							nextSpeed[fl.id] = { up: upSp, down: downSp };
						}
						sumUpSp += upSp;
						sumDownSp += downSp;
					}

					prevAtMs = nowMs;
					prevMap = nextMap;
					speedMap = nextSpeed;
					totalUpSpeed = sumUpSp;
					totalDownSpeed = sumDownSp;
					latestFlows = list;
					latestErr = '';
				} else {
					latestFlows = [];
					speedMap = {};
					totalUpSpeed = 0;
					totalDownSpeed = 0;
					latestErr = (res && res.error) || 'TUN 网关未运行';
				}
				renderFlowsTable();
			}).catch(function(err) {
				latestErr = err.message || String(err);
				renderFlowsTable();
			});
		}

		var flowsPane = E('div', {}, [
			E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;margin-bottom:14px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;' }, [
					summaryEl,
					E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
						searchInput, exitFilter, sortSelect, pauseBtn, refreshBtn
					])
				])
			]),
			E('div', { 'class': 'cbi-section', 'style': 'padding:0;overflow-x:auto;' }, [
				E('table', { 'class': 'table cbi-section-table', 'style': 'width:100%;margin:0;border:0;' }, [
					E('thead', {}, [
						E('tr', { 'class': 'tr table-titles' }, [
							E('th', { 'class': 'th' }, '协议'),
							E('th', { 'class': 'th' }, '目标域名 / 地址'),
							E('th', { 'class': 'th' }, '来源 / 进程'),
							E('th', { 'class': 'th' }, '出口 / 通道'),
							E('th', { 'class': 'th' }, '上行速率 / 总量'),
							E('th', { 'class': 'th' }, '下行速率 / 总量'),
							E('th', { 'class': 'th' }, '持续'),
							E('th', { 'class': 'th' }, '快捷操作')
						])
					]),
					tbody
				])
			])
		]);

		// ── Tab 2: LAN Devices ─────────────────────────────────────────────
		var devTbody = E('tbody', {});
		function renderDevicesTable() {
			while (devTbody.firstChild) devTbody.removeChild(devTbody.firstChild);
			var devRules = {};
			var rules = uci.sections('yamabiko', 'gw_rule');
			for (var r = 0; r < rules.length; r++) {
				if (rules[r].enabled === '0') continue;
				if (rules[r].kind === 'device' && rules[r].value) {
					devRules[rules[r].value.trim()] = rules[r].way || 'proxy';
				}
			}
			var hosts = Array.isArray(gwStatus.lan_hosts) ? gwStatus.lan_hosts : [];
			if (!hosts.length) {
				devTbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': '4', 'style': 'text-align:center;opacity:0.7;padding:20px;' }, '未检测到在线局域网设备')
				]));
				return;
			}
			for (var h = 0; h < hosts.length; h++) {
				(function(host) {
					var curRule = devRules[host.ip] || '';
					var sel = E('select', { 'class': 'cbi-input-select', 'style': 'width:170px;margin-right:6px;' },
						wayChoices.map(function(c) {
							var o = E('option', { 'value': c.v }, c.l);
							if (c.v === curRule) o.selected = true;
							return o;
						})
					);
					var applyBtn = E('button', {
						'class': 'btn cbi-button cbi-button-positive',
						'style': 'padding:2px 10px;font-size:12px;',
						'click': function() {
							return addQuickRule('device', host.ip, sel.value).then(function(res) {
								if (res && res.ok) {
									devRules[host.ip] = sel.value;
									uci.load('yamabiko').then(renderDevicesTable);
								}
							});
						}
					}, '一键绑定分流');

					devTbody.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td', 'style': 'font-weight:600;' }, host.name || '(未命名设备)'),
						E('td', { 'class': 'td', 'style': 'font-family:monospace;' }, host.ip),
						E('td', { 'class': 'td' }, curRule ? renderBadge('已绑定: ' + curRule, curRule === 'block' ? '#c62828' : (curRule === 'direct' ? '#607d8b' : '#00695c')) : renderBadge('跟随全局默认分流', '#455a64')),
						E('td', { 'class': 'td', 'style': 'white-space:nowrap;' }, [ sel, applyBtn ])
					]));
				})(hosts[h]);
			}
		}

		var devicesPane = E('div', { 'style': 'display:none;' }, [
			E('div', { 'class': 'cbi-section', 'style': 'padding:0;overflow-x:auto;' }, [
				E('p', { 'style': 'margin:12px 16px;opacity:0.8;' }, '基于路由器 DHCP/ARP 在线设备列表，一键生成 v313.70 原生 device 分流规则（例如指定游戏机/电视走特定低延迟节点，或临时拦截某设备）。如需删除已有设备规则，请在「TUN 网关 → 分流规则」中移除。'),
				E('table', { 'class': 'table cbi-section-table', 'style': 'width:100%;margin:0;border:0;' }, [
					E('thead', {}, [
						E('tr', { 'class': 'tr table-titles' }, [
							E('th', { 'class': 'th' }, '设备主机名'),
							E('th', { 'class': 'th' }, '局域网 IP'),
							E('th', { 'class': 'th' }, '当前策略'),
							E('th', { 'class': 'th' }, '按设备分流操作')
						])
					]),
					devTbody
				])
			])
		]);

		// ── Tab 3: DNS Names Desk ──────────────────────────────────────────
		var namesSummaryEl = E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:10px;' });
		var namesSearch = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '过滤最近探测的域名…', 'style': 'width:200px;' });
		var namesTryInput = E('input', { 'type': 'text', 'class': 'cbi-input-text', 'placeholder': '输入域名测试 DNS 裁决，如 github.com', 'style': 'width:240px;' });
		var namesTryOut = E('span', { 'style': 'font-size:12.5px;margin-left:6px;' }, '');
		var namesTbody = E('tbody', {});
		var latestNamesData = (initialNames && initialNames.ok && initialNames.data) ? initialNames.data : null;

		function renderNamesPane() {
			while (namesSummaryEl.firstChild) namesSummaryEl.removeChild(namesSummaryEl.firstChild);
			while (namesTbody.firstChild) namesTbody.removeChild(namesTbody.firstChild);

			if (!latestNamesData || !latestNamesData.enabled) {
				namesSummaryEl.appendChild(renderBadge('DNS 智能探测未启用或无法读取', '#607d8b'));
				namesTbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': '4', 'style': 'text-align:center;opacity:0.7;padding:20px;' }, '暂无 DNS 探测数据')
				]));
				return;
			}

			var st = latestNamesData.stats || {};
			namesSummaryEl.appendChild(renderBadge('总查询: ' + (st.questions || 0), '#455a64'));
			namesSummaryEl.appendChild(renderBadge('直连: ' + (st.direct || 0), '#1565c0'));
			namesSummaryEl.appendChild(renderBadge('代理: ' + (st.proxy || 0), '#2e7d32'));
			namesSummaryEl.appendChild(renderBadge('拦截: ' + (st.blocked || 0), '#c62828'));
			namesSummaryEl.appendChild(renderBadge('探测国内: ' + (st.domestic || 0), '#0277bd'));
			namesSummaryEl.appendChild(renderBadge('探测境外: ' + (st.foreign || 0), '#00695c'));
			if (st.refused6) namesSummaryEl.appendChild(renderBadge('拦截 IPv6: ' + st.refused6, '#6a1b9a'));

			var recent = Array.isArray(latestNamesData.recent) ? latestNamesData.recent : [];
			var q = (namesSearch.value || '').trim().toLowerCase();
			var count = 0;
			for (var i = 0; i < recent.length && count < 150; i++) {
				var item = recent[i];
				var dom = item.name || item.domain || item.host || '';
				var verdict = item.verdict || item.way || item.action || '-';
				var by = item.by || item.source || item.reason || '-';
				if (q && (dom + ' ' + verdict + ' ' + by).toLowerCase().indexOf(q) === -1) continue;
				count++;
				(function(d, v, b) {
					var vBg = v === 'block' ? '#c62828' : (v === 'direct' ? '#607d8b' : '#2e7d32');
					namesTbody.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td', 'style': 'font-family:monospace;font-weight:600;' }, d || '-'),
						E('td', { 'class': 'td' }, renderBadge(v, vBg)),
						E('td', { 'class': 'td', 'style': 'font-size:12px;opacity:0.8;' }, b),
						E('td', { 'class': 'td', 'style': 'white-space:nowrap;' }, d ? [
							E('button', { 'class': 'btn cbi-button', 'style': 'padding:2px 8px;font-size:11px;margin-right:4px;', 'click': function() { addQuickRule('suffix', d, 'direct'); } }, '直连'),
							E('button', { 'class': 'btn cbi-button cbi-button-positive', 'style': 'padding:2px 8px;font-size:11px;margin-right:4px;', 'click': function() { addQuickRule('suffix', d, 'proxy'); } }, '代理'),
							E('button', { 'class': 'btn cbi-button cbi-button-negative', 'style': 'padding:2px 8px;font-size:11px;', 'click': function() { addQuickRule('suffix', d, 'block'); } }, '拦截')
						] : [])
					]));
				})(dom, verdict, by);
			}
			if (!count) {
				namesTbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': '4', 'style': 'text-align:center;opacity:0.7;padding:20px;' }, '暂无匹配的最近探测记录')
				]));
			}
		}

		function refreshNamesNow() {
			return callNamesStatus().then(function(res) {
				latestNamesData = (res && res.ok && res.data) ? res.data : null;
				renderNamesPane();
			});
		}

		var runNamesTry = function() {
			var dom = (namesTryInput.value || '').trim();
			if (!dom) return;
			namesTryOut.textContent = '查询中…';
			namesTryOut.style.color = '#90a4ae';
			return callNamesTry(dom).then(function(res) {
				if (res && res.ok && res.data) {
					namesTryOut.textContent = '✓ 裁决: ' + (res.data.verdict || '-') + ' · 依据: ' + (res.data.by || '-');
					namesTryOut.style.color = res.data.verdict === 'block' ? '#ef5350' : (res.data.verdict === 'direct' ? '#42a5f5' : '#4caf50');
				} else {
					namesTryOut.textContent = '✗ ' + ((res && res.error) || '查询失败');
					namesTryOut.style.color = '#ef5350';
				}
			});
		};

		var namesPane = E('div', { 'style': 'display:none;' }, [
			E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;margin-bottom:14px;' }, [
				namesSummaryEl,
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
					namesTryInput,
					E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': runNamesTry }, '测试域名'),
					namesTryOut,
					E('span', { 'style': 'flex:1;' }),
					namesSearch,
					E('button', { 'class': 'btn cbi-button', 'click': refreshNamesNow }, '刷新记录')
				])
			]),
			E('div', { 'class': 'cbi-section', 'style': 'padding:0;overflow-x:auto;' }, [
				E('table', { 'class': 'table cbi-section-table', 'style': 'width:100%;margin:0;border:0;' }, [
					E('thead', {}, [
						E('tr', { 'class': 'tr table-titles' }, [
							E('th', { 'class': 'th' }, '域名'),
							E('th', { 'class': 'th' }, '裁决'),
							E('th', { 'class': 'th' }, '依据 / 规则'),
							E('th', { 'class': 'th' }, '一键覆盖')
						])
					]),
					namesTbody
				])
			])
		]);

		// ── Sub-tab switcher ───────────────────────────────────────────────
		var tabBtns = {};
		function switchTab(name) {
			activeTab = name;
			flowsPane.style.display = (name === 'flows') ? '' : 'none';
			devicesPane.style.display = (name === 'devices') ? '' : 'none';
			namesPane.style.display = (name === 'names') ? '' : 'none';
			for (var t in tabBtns) {
				tabBtns[t].className = (t === name) ? 'btn cbi-button cbi-button-action' : 'btn cbi-button';
			}
			if (name === 'devices') renderDevicesTable();
			if (name === 'names') refreshNamesNow();
		}

		tabBtns.flows = E('button', { 'class': 'btn cbi-button cbi-button-action', 'click': function() { switchTab('flows'); } }, '活跃连接与网速');
		tabBtns.devices = E('button', { 'class': 'btn cbi-button', 'click': function() { switchTab('devices'); } }, '局域网设备分流');
		tabBtns.names = E('button', { 'class': 'btn cbi-button', 'click': function() { switchTab('names'); } }, 'DNS 智能探测');

		searchInput.addEventListener('input', renderFlowsTable);
		exitFilter.addEventListener('change', renderFlowsTable);
		sortSelect.addEventListener('change', renderFlowsTable);
		refreshBtn.addEventListener('click', fetchFlowsNow);
		namesSearch.addEventListener('input', renderNamesPane);
		namesTryInput.addEventListener('keydown', function(ev) { if (ev.key === 'Enter') { ev.preventDefault(); runNamesTry(); } });
		pauseBtn.addEventListener('click', function() {
			paused = !paused;
			pauseBtn.textContent = paused ? '继续刷新' : '暂停刷新';
		});

		renderFlowsTable();
		renderDevicesTable();
		renderNamesPane();
		timer = window.setInterval(function() {
			if (!paused && activeTab === 'flows') fetchFlowsNow();
		}, 2000);
		window.addEventListener('beforeunload', function() {
			if (timer) window.clearInterval(timer);
		});

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Yamabiko 实时监控与诊断'),
			E('div', { 'class': 'cbi-map-descr' }, '实时查看活跃连接与网速、一键添加分流规则或断开连接、按局域网设备分流，以及查看 DNS 智能探测缓存。'),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px;' }, [
				tabBtns.flows,
				tabBtns.devices,
				tabBtns.names
			]),
			flowsPane,
			devicesPane,
			namesPane
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
