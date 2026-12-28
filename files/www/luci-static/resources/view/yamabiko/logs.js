'use strict';
'require view';
'require rpc';
'require ui';

var callLogs = rpc.declare({
	object: 'luci.yamabiko',
	method: 'logs',
	params: [ 'lines' ]
});

return view.extend({
	load: function() {
		return callLogs(200).catch(function() {
			return { log: '' };
		});
	},

	render: function(initial) {
		var rawLog = (initial && initial.log) || '';
		var autoTimer = null;

		var linesSelect = E('select', { 'class': 'cbi-input-select', 'style': 'margin-right:8px;' }, [
			E('option', { 'value': '100' }, '最近 100 行'),
			E('option', { 'value': '200', 'selected': 'selected' }, '最近 200 行'),
			E('option', { 'value': '500' }, '最近 500 行')
		]);

		var filterInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'placeholder': '关键字过滤（如 akt / watchdog / streams）',
			'style': 'width:260px;margin-right:8px;'
		});

		var autoCheckbox = E('input', { 'type': 'checkbox', 'style': 'margin-right:4px;vertical-align:middle;' });
		var autoLabel = E('label', { 'style': 'margin-right:12px;cursor:pointer;' }, [
			autoCheckbox,
			'每 5 秒自动刷新'
		]);

		var preEl = E('pre', {
			'style': 'background:#11161c;color:#d6e1ec;padding:12px;border-radius:6px;max-height:560px;overflow:auto;font-family:monospace;font-size:12px;line-height:1.45;white-space:pre-wrap;word-break:break-all;margin-top:10px;'
		}, rawLog || '（暂无 yamabiko 相关系统日志；可在「隧道实例 → 全局设置」开启详细日志 -v 后重启查看）');

		var renderFiltered = function() {
			var kw = (filterInput.value || '').trim().toLowerCase();
			if (!rawLog) {
				preEl.textContent = '（暂无 yamabiko 相关系统日志；可在「隧道实例 → 全局设置」开启详细日志 -v 后重启查看）';
				return;
			}
			if (!kw) {
				preEl.textContent = rawLog;
			} else {
				var matched = rawLog.split('\n').filter(function(line) {
					return line.toLowerCase().indexOf(kw) !== -1;
				});
				preEl.textContent = matched.length ? matched.join('\n') : '（未匹配到包含 "' + kw + '" 的日志行）';
			}
			preEl.scrollTop = preEl.scrollHeight;
		};

		var fetchNow = function() {
			var n = parseInt(linesSelect.value, 10) || 200;
			return callLogs(n).then(function(res) {
				rawLog = (res && res.log) || '';
				renderFiltered();
			}).catch(function(err) {
				ui.addNotification(null, E('p', '读取日志失败: ' + (err.message || err)), 'error');
			});
		};

		filterInput.addEventListener('input', renderFiltered);
		linesSelect.addEventListener('change', fetchNow);
		autoCheckbox.addEventListener('change', function() {
			if (autoTimer) {
				clearInterval(autoTimer);
				autoTimer = null;
			}
			if (autoCheckbox.checked) {
				autoTimer = setInterval(fetchNow, 5000);
			}
		});

		var refreshBtn = E('button', {
			'class': 'btn cbi-button cbi-button-action',
			'click': ui.createHandlerFn(this, fetchNow)
		}, '立即刷新');

		setTimeout(function() { preEl.scrollTop = preEl.scrollHeight; }, 50);

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Yamabiko 运行日志'),
			E('div', { 'class': 'cbi-map-descr' }, '实时查看路由器系统日志中的 yamabiko、tsubasa、yamabiko-watchdog 与核心更新记录。'),
			E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
					linesSelect,
					filterInput,
					autoLabel,
					refreshBtn
				]),
				preEl
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
