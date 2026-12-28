'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callConfigList = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_list'
});

var callConfigRead = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_read',
	params: [ 'file' ]
});

var callConfigWrite = rpc.declare({
	object: 'luci.yamabiko',
	method: 'config_write',
	params: [ 'content', 'restart' ]
});

var callRestart = rpc.declare({
	object: 'luci.yamabiko',
	method: 'restart'
});

var CUSTOM_PATH = '/etc/yamabiko/config.toml';
var GW_PATH = '/etc/yamabiko/gateway.toml';

var SAMPLE_TOML = [
	'# =============================================================================',
	'# Yamabiko 完整原生配置文件 (/etc/yamabiko/config.toml)',
	'# 适用版本: yamabiko v313.33+',
	'# =============================================================================',
	'',
	'# ── 运行模式与 TUN 适配器 ───────────────────────────────────────────────────',
	'mode        = "adapter"             # "adapter" (TUN) 或 "proxy" (仅 SOCKS5/HTTP)',
	'tun         = "yamabiko0"           # 虚拟网卡名',
	'tun-addr    = "10.9.99.2/24"        # 本机 TUN 内网地址（需避开服务端与局域网段）',
	'# tun-mtu   = 1380                  # 可选：自定义 TUN MTU',
	'# mtu       = 1452                  # 可选：外层物理链路 MTU',
	'# socks-listen = "127.0.0.1:10808"  # 可选：同时/单独开启 SOCKS5 & HTTP-CONNECT',
	'',
	'# ── 节点与主出口 ────────────────────────────────────────────────────────────',
	'nodes = [',
	'  "tsubasa://PASSWORD1@hk.example.com:15300?obfs=tls#hk",',
	'  "tsubasa://PASSWORD2@jp.example.com:15300?obfs=tls#jp",',
	'  "tsubasa://PASSWORD3@us.example.com:15300?look=quic#us",',
	']',
	'active      = "hk"                  # 默认主出口（支持运行时热切换）',
	'',
	'# ── 传输、并发路径、伪装与流控 ──────────────────────────────────────────────',
	'transport   = "udp"                 # udp | faketcp | faketcp-auto',
	'paths       = 4                     # 并发路径数（多路径选优与抗丢包）',
	'# look      = "quic"                # 可选：Chrome QUIC Initial 伪装（需关闭 obfs）',
	'# look-name = ""                    # v313.33+ 留空自动从 16 个站点挑选并防 SNI 阻断',
	'# max-rate    = "100M"              # 可选：上行限速（如 50M / 100M）',
	'# conn-window = "32M"               # 可选：总流窗口（低内存路由器可设 16M）',
	'',
	'# ── 上游 DNS 与本地控制接口 ─────────────────────────────────────────────────',
	'dns         = ["1.1.1.1", "8.8.8.8"]',
	'control     = "unix:/var/run/yamabiko-mesh.sock"  # 供 LuCI 界面读取状态、热切换与管理 Mesh',
	'# metrics   = "127.0.0.1:9302"      # 可选：Prometheus 指标端口',
	'',
	'# ── 混淆、前向纠错与流模式 ──────────────────────────────────────────────────',
	'[obfs]',
	'enabled = true',
	'',
	'[fec]',
	'enabled = true',
	'',
	'[streams]',
	'tcp   = true                        # TCP 流模式（丢包线路显著提速）',
	'udp   = false                       # UDP 流模式（312.25+ 支持，加速 HTTP/3/QUIC）',
	'http3 = false                       # false 时通知浏览器回落 TCP 流模式，网页首屏更快',
	'',
	'# ── 局域网透明网关（需路由器安装 iptables-nft）──────────────────────────────',
	'# [gateway]',
	'# enabled = true',
	'# lan     = ["10.0.0.0/24"]         # 可缩小为白名单 IP/32 列表',
	'',
	'# ── 分流路由与规则 ──────────────────────────────────────────────────────────',
	'[route]',
	'domestic = "cn"                     # 内置中国大陆 IP 段直连（留空为全局代理）',
	'ipv6     = "block"                  # block（防泄露）| direct | tunnel',
	'direct   = ["100.64.0.0/10"]        # 额外直连网段（如 Tailscale）',
	'refresh  = "24h"                    # 外部规则集自动刷新周期',
	'rules    = [',
	'  "suffix,example.com,direct",',
	'  "domain,www.example.org,proxy",',
	'  "keyword,tracker,block",',
	'  "list,https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ads-all.list,block",',
	'  "list,https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ai-!cn.list,ai",',
	']',
	'',
	'# ── 多通道并行分流 (lanes) ──────────────────────────────────────────────────',
	'[lanes]',
	'ai = "us"',
	'',
	'# ── 智能域名解析与自动探测 ──────────────────────────────────────────────────',
	'[names]',
	'enabled     = true',
	'auto        = true                  # 未命中规则的域名通过 ECS 探测自动分流',
	'remember    = true                  # 持久化记忆探测结果',
	'domestic    = ["223.5.5.5", "119.29.29.29"]',
	'probe       = ["8.8.8.8", "8.8.4.4"]',
	'serve-stale = "1h"                  # 过期缓存先返回再后台刷新',
	'',
	'# ── 去中心化 Mesh 组网 ──────────────────────────────────────────────────────',
	'[mesh]',
	'dir  = "mesh"                       # 对应 /etc/yamabiko/mesh 目录',
	'find = true',
	'',
	'# ── 按进程/应用分流（可选，仅本机进程）──────────────────────────────────────',
	'# [apps]',
	'# direct = ["aria2c"]',
	'',
	'# ── 订阅地址（可选）─────────────────────────────────────────────────────────',
	'# [subscription]',
	'# url = "https://example.com/sub"'
].join('\n');

function renderBadge(text, bg, fg) {
	return E('span', {
		style: 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;font-weight:600;margin-right:6px;background:' + bg + ';color:' + (fg || '#fff') + ';'
	}, text);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callConfigList().catch(function() {
				return { custom_enabled: false, custom_exists: false, custom_running: false, files: [] };
			}),
			callConfigRead(CUSTOM_PATH).catch(function() {
				return { ok: true, file: CUSTOM_PATH, editable: true, content: '' };
			})
		]);
	},

	render: function(data) {
		var listData = data[1] || {};
		var initRead = data[2] || {};
		var files = Array.isArray(listData.files) && listData.files.length ? listData.files : [
			{ path: CUSTOM_PATH, label: 'config.toml（自定义配置 · 可编辑）', editable: true }
		];

		var m = new form.Map('yamabiko', 'Yamabiko 配置文件（TOML 编辑器）',
			'类似 honk 配置文件管理：可预览界面自动生成的全部 .toml 文件，也可开启「自定义配置文件模式」直接在此编辑并写入 /etc/yamabiko/config.toml（每次保存自动备份 .bak）。');

		var s = m.section(form.NamedSection, 'main', 'global', '自定义配置文件开关');
		s.addremove = false;
		s.anonymous = false;

		var o = s.option(form.Flag, 'custom_enabled', '启用自定义配置文件 (/etc/yamabiko/config.toml)');
		o.rmempty = false;
		o.default = '0';
		o.description = '开启后将直接使用 /etc/yamabiko/config.toml 启动主实例（替代「TUN 网关」与「Mesh 组网」的表单生成逻辑，不影响「隧道实例」多实例 SOCKS5）。';

		// Status bar
		var statusBadges = [];
		if (listData.custom_enabled && listData.custom_running) {
			statusBadges.push(renderBadge('自定义配置运行中 (PID ' + listData.custom_pid + ')', '#2e7d32'));
		} else if (listData.custom_enabled) {
			statusBadges.push(renderBadge('已启用但未运行（请先写入配置并重启）', '#ed6c02'));
		} else {
			statusBadges.push(renderBadge('当前使用界面表单模式', '#607d8b'));
		}

		// File selector & editor
		var currentFile = CUSTOM_PATH;
		var currentEditable = true;

		var fileSelect = E('select', { 'class': 'cbi-input-select', 'style': 'min-width:280px;' },
			files.map(function(f) {
				var opt = E('option', { 'value': f.path }, f.label);
				if (f.path === CUSTOM_PATH) opt.selected = true;
				return opt;
			})
		);

		var modeHint = E('span', { 'style': 'font-size:12px;margin-left:8px;opacity:0.8;' }, '可编辑（保存写入 /etc/yamabiko/config.toml）');

		var editor = E('textarea', {
			'rows': 24,
			'spellcheck': 'false',
			'style': 'width:100%;box-sizing:border-box;background:#11161c;color:#e6edf3;border:1px solid #30363d;border-radius:6px;padding:12px;font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:12.5px;line-height:1.5;tab-size:2;margin-top:10px;'
		}, initRead.content || '');

		editor.addEventListener('keydown', function(ev) {
			if (ev.key === 'Tab' && !editor.readOnly) {
				ev.preventDefault();
				var start = editor.selectionStart;
				var end = editor.selectionEnd;
				editor.value = editor.value.substring(0, start) + '  ' + editor.value.substring(end);
				editor.selectionStart = editor.selectionEnd = start + 2;
			}
		});

		var saveBtn = E('button', {
			'class': 'btn cbi-button cbi-button-positive',
			'click': ui.createHandlerFn(this, function() {
				if (!currentEditable) {
					ui.addNotification(null, E('p', '当前正在预览自动生成的只读文件，请切换回 config.toml 再保存'), 'warning');
					return;
				}
				return callConfigWrite(editor.value, 0).then(function(res) {
					if (res && res.ok) {
						ui.addNotification(null, E('p', '已写入 ' + res.file + '（' + res.bytes + ' 字节，旧版已备份 .bak）'), 'info');
					} else {
						ui.addNotification(null, E('p', '保存失败: ' + ((res && res.error) || '未知错误')), 'error');
					}
				});
			})
		}, '保存文件');

		var saveRestartBtn = E('button', {
			'class': 'btn cbi-button cbi-button-action',
			'click': ui.createHandlerFn(this, function() {
				if (!currentEditable) {
					ui.addNotification(null, E('p', '请切换回 config.toml 再保存并应用'), 'warning');
					return;
				}
				return callConfigWrite(editor.value, 1).then(function(res) {
					if (res && res.ok) {
						ui.addNotification(null, E('p', '已写入 ' + res.file + ' 并重启 Yamabiko 服务'), 'info');
						setTimeout(function() { window.location.reload(); }, 1200);
					} else {
						ui.addNotification(null, E('p', '应用失败: ' + ((res && res.error) || '未知错误')), 'error');
					}
				});
			})
		}, '保存并重启服务');

		var importGwBtn = E('button', {
			'class': 'btn cbi-button',
			'click': ui.createHandlerFn(this, function() {
				return callConfigRead(GW_PATH).then(function(res) {
					if (!res || !res.ok || !res.content) {
						ui.addNotification(null, E('p', '未找到已生成的 gateway.toml（可点「加载示例模板」）'), 'warning');
						return;
					}
					fileSelect.value = CUSTOM_PATH;
					currentFile = CUSTOM_PATH;
					currentEditable = true;
					editor.readOnly = false;
					editor.value = res.content;
					modeHint.textContent = '已载入 gateway.toml 内容到 config.toml，请修改后点击「保存文件」';
					saveBtn.disabled = false;
					saveRestartBtn.disabled = false;
				});
			})
		}, '从 gateway.toml 导入');

		var sampleBtn = E('button', {
			'class': 'btn cbi-button',
			'click': function() {
				fileSelect.value = CUSTOM_PATH;
				currentFile = CUSTOM_PATH;
				currentEditable = true;
				editor.readOnly = false;
				editor.value = SAMPLE_TOML;
				modeHint.textContent = '已加载官方示例模板到 config.toml，请修改密码与节点地址后保存';
				saveBtn.disabled = false;
				saveRestartBtn.disabled = false;
			}
		}, '加载示例模板');

		fileSelect.addEventListener('change', function() {
			var target = fileSelect.value;
			callConfigRead(target).then(function(res) {
				if (!res || !res.ok) {
					ui.addNotification(null, E('p', '读取失败: ' + ((res && res.error) || '未知错误')), 'error');
					return;
				}
				currentFile = target;
				currentEditable = !!res.editable;
				editor.readOnly = !currentEditable;
				editor.value = res.content || '';
				saveBtn.disabled = !currentEditable;
				saveRestartBtn.disabled = !currentEditable;
				modeHint.textContent = currentEditable
					? '可编辑（保存写入 /etc/yamabiko/config.toml）'
					: '只读预览（由界面表单自动生成；如需手动修改请点「从 gateway.toml 导入」写入 config.toml）';
			});
		});

		var editorCard = E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;' }, [
			E('h3', {}, 'TOML 文件查看与编辑'),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
				fileSelect,
				importGwBtn,
				sampleBtn,
				saveBtn,
				saveRestartBtn
			]),
			E('div', { 'style': 'margin-top:8px;' }, [ modeHint ]),
			editor
		]);

		return m.render().then(function(mapEl) {
			var header = E('div', { 'class': 'cbi-section', 'style': 'padding:10px 16px;margin-bottom:14px;' }, statusBadges);
			return E('div', {}, [ header, mapEl, editorCard ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestart();
		}).then(function() {
			ui.addNotification(null, E('p', '自定义配置文件开关已保存并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1000);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
