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
	if (fl.refused) return 'blocked';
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

		var summaryEl = E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;' });
		var searchInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': '搜索域名 / IP / 进程 / 出口…',
			'style': 'width:220px;'
		});
		var exitFilter = E('select', { 'class': 'cbi-input-select', 'style': 'width:150px;' }, [
			E('option', { 'value': 'all' }, '全部出口')
		]);
		var hideBlockedCb = E('input', { 'type': 'checkbox', 'checked': 'checked', 'style': 'vertical-align:middle;margin-right:4px;' });
		var hideBlockedLabel = E('label', { 'style': 'font-size:12px;cursor:pointer;white-space:nowrap;user-select:none;' }, [
			hideBlockedCb,
			'隐藏已拦截'
		]);
		var pauseBtn = E('button', { 'class': 'btn cbi-button' }, '暂停刷新');
		var refreshBtn = E('button', { 'class': 'btn cbi-button cbi-button-action' }, '立即刷新');
		var tbody = E('tbody', {});

		function renderTable() {
			while (summaryEl.firstChild) summaryEl.removeChild(summaryEl.firstChild);
			if (latestErr) {
				summaryEl.appendChild(renderBadge(latestErr, '#d32f2f'));
			} else {
				var totalUp = 0, totalDown = 0, activeCnt = 0, blockedCnt = 0;
				for (var a = 0; a < latestFlows.length; a++) {
					totalUp += getUp(latestFlows[a]);
					totalDown += getDown(latestFlows[a]);
					if (latestFlows[a].refused) blockedCnt++;
					else activeCnt++;
				}
				summaryEl.appendChild(renderBadge('活跃连接: ' + activeCnt, '#2e7d32'));
				if (blockedCnt > 0) summaryEl.appendChild(renderBadge('已拦截: ' + blockedCnt, '#c62828'));
				summaryEl.appendChild(renderBadge('上行: ' + fmtBytes(totalUp), '#1565c0'));
				summaryEl.appendChild(renderBadge('下行: ' + fmtBytes(totalDown), '#00695c'));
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
				var exLabel = exOpts[k] === 'direct' ? '直连 (direct)' : (exOpts[k] === 'blocked' ? '已拦截 (block)' : exOpts[k]);
				var opt = E('option', { 'value': exOpts[k] }, exLabel);
				if (exOpts[k] === curSel) opt.selected = true;
				exitFilter.appendChild(opt);
			}

			var q = (searchInput.value || '').trim().toLowerCase();
			var fExit = exitFilter.value || 'all';
			var hideBlocked = !!hideBlockedCb.checked && fExit !== 'blocked';
			var filtered = [];
			for (var i = 0; i < latestFlows.length; i++) {
				var fl = latestFlows[i];
				if (hideBlocked && fl.refused) continue;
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
				filtered.push({
					fl: fl,
					ex: ex,
					name: name,
					addr: addr,
					lane: lane,
					proto: proto,
					src: src,
					up: getUp(fl),
					down: getDown(fl)
				});
			}

			// Sort by total traffic descending, then domain-bearing flows first
			filtered.sort(function(a, b) {
				var diff = (b.up + b.down) - (a.up + a.down);
				if (diff !== 0) return diff;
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

				var exBadgeText = item.ex === 'direct' ? '直连' : (item.ex === 'blocked' ? '已拦截' : item.ex);
				var exBadgeBg = item.ex === 'direct' ? '#607d8b' : (item.ex === 'blocked' ? '#c62828' : '#1565c0');
				var exitCell = [ renderBadge(exBadgeText, exBadgeBg) ];
				if (item.lane) exitCell.push(renderBadge(item.lane, '#00695c'));
				if (item.fl.by && item.fl.refused) {
					exitCell.push(E('div', { 'style': 'font-size:11px;opacity:0.65;margin-top:2px;font-family:monospace;' }, item.fl.by));
				}

				rows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ renderBadge(item.proto, item.proto === 'UDP' ? '#6a1b9a' : '#455a64') ]),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;word-break:break-all;' }, targetNodes),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;font-size:12px;opacity:0.85;' }, item.src),
					E('td', { 'class': 'td' }, exitCell),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, fmtBytes(item.up)),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;white-space:nowrap;' }, fmtBytes(item.down)),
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
					latestFlows = res.data.flows;
					latestErr = '';
				} else {
					latestFlows = [];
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
		hideBlockedCb.addEventListener('change', renderTable);
		refreshBtn.addEventListener('click', fetchNow);
		pauseBtn.addEventListener('click', function() {
			paused = !paused;
			pauseBtn.textContent = paused ? '继续刷新' : '暂停刷新';
		});

		renderTable();
		timer = window.setInterval(function() {
			if (!paused) fetchNow();
		}, 3000);
		window.addEventListener('beforeunload', function() {
			if (timer) window.clearInterval(timer);
		});

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Yamabiko 实时连接'),
			E('div', { 'class': 'cbi-map-descr' }, '实时展示通过 TUN 网关（/flows）的活跃连接、命中出口/通道与上下行流量，按流量倒序排列，每 3 秒自动刷新。'),
			E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;margin-bottom:14px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;' }, [
					summaryEl,
					E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
						searchInput,
						exitFilter,
						hideBlockedLabel,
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
							E('th', { 'class': 'th' }, '上行'),
							E('th', { 'class': 'th' }, '下行'),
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
