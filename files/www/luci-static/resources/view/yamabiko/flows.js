'use strict';
'require view';
'require rpc';
'require ui';

var callFlows = rpc.declare({
	object: 'luci.yamabiko',
	method: 'flows'
});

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

return view.extend({
	load: function() {
		return callFlows().catch(function() {
			return { ok: false, error: '无法连接控制接口' };
		});
	},

	render: function(initial) {
		var timer = null;
		var paused = false;
		var latestFlows = (initial && initial.ok && initial.data && Array.isArray(initial.data.flows)) ? initial.data.flows : [];
		var latestErr = (initial && !initial.ok) ? (initial.error || '未运行') : '';
		var prevAtMs = (initial && initial.ok && initial.data && initial.data.at_ms) ? Number(initial.data.at_ms) : Date.now();
		var prevMap = {};
		for (var initIdx = 0; initIdx < latestFlows.length; initIdx++) {
			var f0 = latestFlows[initIdx];
			if (f0 && f0.id) {
				prevMap[f0.id] = { up: getUp(f0), down: getDown(f0) };
			}
		}
		var speedMap = {};
		var totalUpSpeed = 0;
		var totalDownSpeed = 0;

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

		function renderTable() {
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
					fl: fl,
					ex: ex,
					name: name,
					addr: addr,
					lane: lane,
					proto: proto,
					src: src,
					up: getUp(fl),
					down: getDown(fl),
					upSpeed: sp.up,
					downSpeed: sp.down
				});
			}

			filtered.sort(function(a, b) {
				if (sortBy === 'newest') {
					return (a.fl.age_ms || 0) - (b.fl.age_ms || 0);
				}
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
				var item = filtered[j];
				var targetNodes = [];
				if (item.name && item.addr) {
					targetNodes.push(E('div', { 'style': 'font-weight:600;' }, item.name));
					targetNodes.push(E('div', { 'style': 'font-size:11px;opacity:0.65;' }, item.addr));
				} else {
					targetNodes.push(E('div', {}, item.name || item.addr || '-'));
				}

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

				rows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ renderBadge(item.proto, item.proto === 'UDP' ? '#6a1b9a' : '#455a64') ]),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;word-break:break-all;' }, targetNodes),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;font-size:12px;opacity:0.85;' }, item.src),
					E('td', { 'class': 'td' }, exitCell),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, upCell),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, downCell),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;opacity:0.75;' }, fmtDuration(item.fl.age_ms))
				]));
			}

			while (tbody.firstChild) tbody.removeChild(tbody.firstChild);
			if (!rows.length) {
				tbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': '7', 'style': 'text-align:center;opacity:0.7;padding:20px;' },
						latestErr ? latestErr : '当前没有匹配的活跃连接')
				]));
			} else {
				for (var r = 0; r < rows.length; r++) tbody.appendChild(rows[r]);
			}
		}

		function fetchNow() {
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
				renderTable();
			}).catch(function(err) {
				latestErr = err.message || String(err);
				renderTable();
			});
		}

		searchInput.addEventListener('input', renderTable);
		exitFilter.addEventListener('change', renderTable);
		sortSelect.addEventListener('change', renderTable);
		refreshBtn.addEventListener('click', fetchNow);
		pauseBtn.addEventListener('click', function() {
			paused = !paused;
			pauseBtn.textContent = paused ? '继续刷新' : '暂停刷新';
		});

		renderTable();
		timer = window.setInterval(function() {
			if (!paused) fetchNow();
		}, 2000);
		window.addEventListener('beforeunload', function() {
			if (timer) window.clearInterval(timer);
		});

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Yamabiko 实时连接'),
			E('div', { 'class': 'cbi-map-descr' }, '实时展示通过 TUN 网关（/flows）的活跃连接、实时网速与累计流量，每 2 秒自动刷新。'),
			E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;margin-bottom:14px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;' }, [
					summaryEl,
					E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
						searchInput,
						exitFilter,
						sortSelect,
						pauseBtn,
						refreshBtn
					])
				])
			]),
			E('div', { 'class': 'cbi-section', 'style': 'padding:10px 14px;' }, [
				E('table', { 'class': 'table cbi-section-table' }, [
					E('thead', {}, [
						E('tr', { 'class': 'tr table-titles' }, [
							E('th', { 'class': 'th' }, '协议'),
							E('th', { 'class': 'th' }, '目标域名 / 地址'),
							E('th', { 'class': 'th' }, '来源 / 进程'),
							E('th', { 'class': 'th' }, '出口 / 通道'),
							E('th', { 'class': 'th' }, '上行速率 / 总量'),
							E('th', { 'class': 'th' }, '下行速率 / 总量'),
							E('th', { 'class': 'th' }, '持续')
						])
					]),
					tbody
				])
			])
		]);
	},

	handleSave: null,
	handleSaveApply: null,
	handleReset: null
});
