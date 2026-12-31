'use strict';
'require view';
'require rpc';
'require ui';

var callConfigRead = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_read'
});

var callConfigRender = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_render'
});

var callConfigWrite = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_write',
	params: [ 'content', 'restart' ]
});

var callConfigValidate = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_validate',
	params: [ 'content' ]
});

var callFetchUrl = rpc.declare({
	object: 'luci.yamabiko',
	method: 'fetch_url',
	params: [ 'url' ]
});

var SAMPLE_TOML = [
	'# =============================================================================',
	'# Yamabiko 完整原生配置文件 (/etc/yamabiko/config.toml)',
	'# 适用版本: yamabiko v313.33+',
	'# =============================================================================',
	'',
	'mode        = "adapter"             # "adapter" (TUN) 或 "proxy" (仅 SOCKS5/HTTP)',
	'tun         = "yamabiko0"           # 虚拟网卡名',
	'tun-addr    = "10.9.99.2/24"        # 本机 TUN 内网地址（避开服务端与局域网段）',
	'# tun-mtu   = 1380',
	'# mtu       = 1452',
	'# socks-listen = "127.0.0.1:10808"',
	'',
	'nodes = [',
	'  "tsubasa://PASSWORD1@hk.example.com:15300?obfs=tls#hk",',
	'  "tsubasa://PASSWORD2@jp.example.com:15300?obfs=tls#jp",',
	'  "tsubasa://PASSWORD3@us.example.com:15300?look=quic#us",',
	']',
	'active      = "hk"',
	'',
	'transport   = "udp"                 # udp | faketcp | faketcp-auto',
	'paths       = 4',
	'# look      = "quic"',
	'# look-name = ""                    # v313.33+ 留空自动从 16 个站点挑选',
	'# max-rate    = "100M"',
	'# conn-window = "32M"',
	'',
	'dns         = ["1.1.1.1", "8.8.8.8"]',
	'control     = "unix:/var/run/yamabiko-mesh.sock"',
	'# metrics   = "127.0.0.1:9302"',
	'',
	'[obfs]',
	'enabled = true',
	'',
	'[fec]',
	'enabled = true',
	'',
	'[streams]',
	'tcp   = true',
	'udp   = false',
	'http3 = false',
	'',
	'# [gateway]                         # v313.43+ 原生支持 OpenWrt fw4 / nftables 透明网关',
	'# enabled = true',
	'# lan     = ["10.0.0.0/24"]',
	'',
	'[route]',
	'domestic = "cn"',
	'ipv6     = "block"                  # block | direct | tunnel',
	'direct   = ["100.64.0.0/10"]',
	'refresh  = "24h"',
	'rules    = [',
	'  "suffix,example.com,direct",',
	'  "list,https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.list,block",',
	'  "list,https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.list,ai",',
	']',
	'',
	'[lanes]',
	'ai = "us"',
	'',
	'[names]',
	'enabled     = true',
	'auto        = true',
	'remember    = true',
	'domestic    = ["223.5.5.5", "119.29.29.29"]',
	'probe       = ["8.8.8.8", "8.8.4.4"]',
	'serve-stale = "1h"',
	'',
	'[mesh]',
	'dir  = "mesh"',
	'find = true'
].join('\n');

return view.extend({
	load: function() {
		return callConfigRead().catch(function() {
			return { ok: true, file: '/etc/yamabiko/config.toml', content: '' };
		});
	},

	render: function(initial) {
		var editor = E('textarea', {
			'rows': 26,
			'spellcheck': 'false',
			'style': 'width:100%;box-sizing:border-box;background:#11161c;color:#e6edf3;border:1px solid #30363d;border-radius:6px;padding:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;line-height:1.5;tab-size:2;margin-top:10px;'
		}, (initial && initial.content) || '');

		editor.addEventListener('keydown', function(ev) {
			if (ev.key === 'Tab') {
				ev.preventDefault();
				var start = editor.selectionStart;
				var end = editor.selectionEnd;
				editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
				editor.selectionStart = editor.selectionEnd = start + 2;
			}
		});

		var renderBtn = E('button', {
			'class': 'btn cbi-button',
			'click': ui.createHandlerFn(this, function() {
				if (!window.confirm('确认根据当前界面表单重新生成 /etc/yamabiko/config.toml？（将覆盖手动修改）')) return;
				return callConfigRender().then(function(res) {
					if (res && res.ok) {
						editor.value = res.content || '';
						ui.addNotification(null, E('p', '已按当前界面表单重新生成 /etc/yamabiko/config.toml'), 'info');
					} else {
						ui.addNotification(null, E('p', '生成失败'), 'error');
					}
				});
			})
		}, '从表单重新生成');

		var sampleBtn = E('button', {
			'class': 'btn cbi-button',
			'click': function() {
				if (editor.value.trim() && !window.confirm('确认用官方全功能示例模板替换当前编辑区内容？')) return;
				editor.value = SAMPLE_TOML;
			}
		}, '加载示例模板');

		var urlLoadBtn = E('button', {
			'class': 'btn cbi-button',
			'click': function() {
				var urlInput = E('input', {
					'type': 'text',
					'class': 'cbi-input-text',
					'placeholder': 'https://raw.githubusercontent.com/.../config.toml',
					'style': 'width:100%;box-sizing:border-box;margin:8px 0;'
				});
				var tip = E('div', { 'style': 'font-size:12px;opacity:0.8;' }, '');
				ui.showModal('从 URL 载入配置文件', [
					E('p', {}, '填写远程 config.toml 的 HTTP(S) 链接，拉取后载入到下方编辑区（需点击「校验并保存重启」才会应用）：'),
					urlInput,
					tip,
					E('div', { 'class': 'right', 'style': 'margin-top:10px;' }, [
						E('button', { 'class': 'btn cbi-button', 'style': 'margin-right:8px;', 'click': ui.hideModal }, '取消'),
						E('button', {
							'class': 'btn cbi-button cbi-button-positive',
							'click': function() {
								var u = (urlInput.value || '').trim();
								if (!u) return;
								tip.textContent = '正在拉取配置…';
								return callFetchUrl(u).then(function(res) {
									if (res && res.ok && res.content) {
										editor.value = res.content;
										ui.hideModal();
										ui.addNotification(null, E('p', '已从 URL 载入配置到编辑区，请核对后点击「校验并保存重启」生效'), 'info');
									} else {
										tip.textContent = '拉取失败: ' + ((res && res.error) || '内容为空');
									}
								});
							}
						}, '拉取载入')
					])
				]);
			}
		}, '从 URL 载入配置');

		var validateStatus = E('span', { 'style': 'font-size:12px;margin-left:6px;' }, '');

		var validateBtn = E('button', {
			'class': 'btn cbi-button',
			'click': ui.createHandlerFn(this, function() {
				validateStatus.textContent = '校验中…';
				validateStatus.style.color = '#90a4ae';
				return callConfigValidate(editor.value).then(function(res) {
					if (res && res.ok) {
						var msg = res.skipped ? '核心未运行，已跳过在线校验' : '✓ 配置校验通过（语法与分流规则有效）';
						validateStatus.textContent = msg;
						validateStatus.style.color = '#4caf50';
						ui.addNotification(null, E('p', msg), 'info');
					} else {
						var err = (res && res.error) || '未知配置错误';
						validateStatus.textContent = '✗ ' + err;
						validateStatus.style.color = '#ef5350';
						ui.addNotification(null, E('p', '配置校验未通过：' + err), 'error');
					}
				});
			})
		}, '校验配置');

		var saveBtn = E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'click': ui.createHandlerFn(this, function() {
				return callConfigWrite(editor.value, 0).then(function(res) {
					if (res && res.ok) {
						ui.addNotification(null, E('p', '已保存 ' + res.file + '（' + res.bytes + ' 字节，旧版已备份 .bak）'), 'info');
					} else {
						ui.addNotification(null, E('p', '保存失败: ' + ((res && res.error) || '未知错误')), 'error');
					}
				});
			})
		}, '保存文件');

		var saveRestartBtn = E('button', {
			'class': 'btn cbi-button cbi-button-action',
			'click': ui.createHandlerFn(this, function() {
				return callConfigWrite(editor.value, 1).then(function(res) {
					if (res && res.ok) {
						validateStatus.textContent = '✓ 已通过校验并重启生效';
						validateStatus.style.color = '#4caf50';
						ui.addNotification(null, E('p', '已通过核心校验、写入 ' + res.file + ' 并重启 Yamabiko 生效'), 'info');
					} else {
						var err = (res && res.error) || '未知错误';
						validateStatus.textContent = '✗ ' + err;
						validateStatus.style.color = '#ef5350';
						ui.addNotification(null, E('p', '预校验失败，已中止写入防止断网：' + err), 'error');
					}
				});
			})
		}, '校验并保存重启');

		var cfgFile = (initial && initial.file) || '/etc/yamabiko/config.toml';

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, 'Yamabiko 配置文件 (' + cfgFile + ')'),
			E('div', { 'class': 'cbi-map-descr' },
				'全插件唯一主配置文件。点击「校验并保存重启」前会自动调用核心预校验语法与规则，发现配置错误时直接提示原话并中止写入，防止崩溃断网（每次保存自动备份 .bak）。'),
			E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;' }, [
				E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
					renderBtn,
					sampleBtn,
					urlLoadBtn,
					validateBtn,
					saveBtn,
					saveRestartBtn,
					validateStatus
				]),
				editor
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
