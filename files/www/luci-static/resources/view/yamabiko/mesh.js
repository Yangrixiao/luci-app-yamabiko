'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

var callMeshStatus = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_status'
});

var callRestartRender = rpc.declare({
	object: 'luci.yamabiko',
	method: 'restart_render'
});

var callMeshJoin = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_join',
	params: [ 'line', 'name' ]
});

var callMeshNew = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_new',
	params: [ 'name' ]
});

var callMeshLeave = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_leave',
	params: [ 'shared' ]
});

var callMeshAsk = rpc.declare({
	object: 'luci.yamabiko',
	method: 'mesh_ask',
	params: [ 'payload' ]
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

function copyText(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		return navigator.clipboard.writeText(text).then(function() {
			ui.addNotification(null, E('p', '已复制到剪贴板'), 'info');
		}).catch(function() {
			window.prompt('请手动复制:', text);
		});
	}
	window.prompt('请手动复制:', text);
}

function showResultModal(title, desc, value) {
	var ta = E('textarea', {
		'readonly': 'readonly',
		'rows': 4,
		'style': 'width:100%;font-family:monospace;font-size:12px;margin:8px 0;padding:8px;box-sizing:border-box;'
	}, value);
	ui.showModal(title, [
		E('p', {}, desc),
		ta,
		E('div', { 'class': 'right' }, [
			E('button', {
				'class': 'btn cbi-button cbi-button-action',
				'style': 'margin-right:8px;',
				'click': function() { copyText(value); }
			}, '复制'),
			E('button', {
				'class': 'btn cbi-button',
				'click': ui.hideModal
			}, '关闭')
		])
	]);
}

function stateBadge(st) {
	switch (st) {
		case 'in':     return renderBadge('已入网', '#2e7d32');
		case 'coming': return renderBadge('正在握手入网…', '#ed6c02');
		case 'off':    return renderBadge('未加入网络', '#607d8b');
		case 'out':    return renderBadge('已被移出网络', '#d32f2f');
		case 'late':   return renderBadge('邀请已过期/失效', '#d32f2f');
		case 'none':   return renderBadge('适配器未就绪', '#d32f2f');
		default:       return renderBadge(st || '未知', '#9e9e9e');
	}
}

function renderHeader(data, onRefresh, onRestart) {
	var badges = [];
	var mesh = data.mesh || null;

	if (!data.binary_ok) {
		badges.push(renderBadge('未找到 yamabiko 二进制', '#d32f2f'));
	} else if (!data.mesh_enabled) {
		badges.push(renderBadge('Mesh 组网模块已关闭', '#757575'));
	} else if (data.running && data.sock_ready) {
		badges.push(renderBadge(data.gateway_enabled ? '与 TUN 网关共享适配器 (PID ' + data.pid + ')' : '独立 Mesh 运行中 (PID ' + data.pid + ')', '#2e7d32'));
		badges.push(renderBadge('内存: ' + formatMem(data.rss_kb), '#1565c0'));
		if (mesh && mesh.state) {
			badges.push(stateBadge(mesh.state));
		}
	} else if (data.running) {
		badges.push(renderBadge('启动中…', '#ed6c02'));
	} else {
		badges.push(renderBadge('未运行', '#d32f2f'));
	}

	var selfNode = null;
	if (mesh && Array.isArray(mesh.nodes) && mesh.self) {
		for (var i = 0; i < mesh.nodes.length; i++) {
			if (mesh.nodes[i].id === mesh.self) {
				selfNode = mesh.nodes[i];
				break;
			}
		}
	}
	if (selfNode) {
		badges.push(renderBadge('本机: ' + selfNode.name + ' (' + (selfNode.inside || '-') + ')', '#00695c'));
	}

	var btns = [
		E('button', {
			'class': 'btn cbi-button',
			'click': ui.createHandlerFn(this, onRefresh)
		}, '刷新状态')
	];

	return E('div', {
		'class': 'cbi-section',
		'style': 'padding:12px 16px;margin-bottom:14px;'
	}, [
		E('div', {
			'style': 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;'
		}, [
			E('div', {}, badges),
			E('div', {}, btns)
		])
	]);
}

function renderJoinCreateCard(onReload) {
	var joinNameInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': '本机名称（可选，如 owrt）',
		'style': 'width:220px;margin-right:8px;margin-bottom:8px;'
	});
	var joinLineInput = E('textarea', {
		'rows': 3,
		'class': 'cbi-input-textarea',
		'placeholder': '粘贴 tsubasa-join:... 或 tsubasa-share:... 邀请码',
		'style': 'width:100%;font-family:monospace;font-size:12px;box-sizing:border-box;margin-bottom:8px;'
	});
	var joinBtn = E('button', {
		'class': 'btn cbi-button cbi-button-positive',
		'click': ui.createHandlerFn(this, function() {
			var line = (joinLineInput.value || '').trim();
			var name = (joinNameInput.value || '').trim();
			if (!line) {
				ui.addNotification(null, E('p', '请先粘贴邀请码'), 'warning');
				return;
			}
			return callMeshJoin(line, name).then(function(res) {
				if (res && res.ok) {
					ui.addNotification(null, E('p', '已提交入网请求，正在同步节点拓扑…'), 'info');
					setTimeout(onReload, 1500);
				} else {
					ui.addNotification(null, E('p', '加入失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '加入 Mesh 网络');

	var newNameInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': '首个节点名称（如 owrt）',
		'style': 'width:220px;margin-right:8px;'
	});
	var newBtn = E('button', {
		'class': 'btn cbi-button cbi-button-action',
		'click': ui.createHandlerFn(this, function() {
			var name = (newNameInput.value || '').trim() || 'router';
			return callMeshNew(name).then(function(res) {
				if (res && res.ok && res.data && res.data.key) {
					showResultModal(
						'新 Mesh 网络已创建',
						'请务必妥善保存以下网络主密钥（Owner Key），仅显示这一次，不会保存在设备中：',
						res.data.key
					);
					setTimeout(onReload, 1500);
				} else {
					ui.addNotification(null, E('p', '创建失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '创建新 Mesh 网络');

	return E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;' }, [
		E('h3', {}, '加入或创建 Mesh 网络'),
		E('div', { 'style': 'margin-bottom:16px;' }, [
			E('div', { 'style': 'font-weight:600;margin-bottom:6px;' }, '方式一：粘贴邀请码加入现有 Mesh'),
			joinNameInput,
			joinLineInput,
			joinBtn
		]),
		E('hr', { 'style': 'margin:14px 0;opacity:0.25;' }),
		E('div', {}, [
			E('div', { 'style': 'font-weight:600;margin-bottom:6px;' }, '方式二：以本路由器为首个节点创建新 Mesh'),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;' }, [
				newNameInput,
				newBtn
			])
		])
	]);
}

function buildLinkMap(mesh) {
	var map = {};
	if (!mesh || !Array.isArray(mesh.nodes) || !mesh.self) return map;
	for (var i = 0; i < mesh.nodes.length; i++) {
		if (mesh.nodes[i].id === mesh.self && Array.isArray(mesh.nodes[i].links)) {
			var links = mesh.nodes[i].links;
			for (var j = 0; j < links.length; j++) {
				map[links[j].to] = links[j];
			}
		}
	}
	return map;
}

function openEditNodeModal(node, onReload) {
	var nameInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'value': node.name || '',
		'style': 'width:100%;margin-bottom:10px;box-sizing:border-box;'
	});
	var behindInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'value': (node.behind || []).join(', '),
		'placeholder': '如: 10.0.0.0/24（多个用逗号分隔，留空清除）',
		'style': 'width:100%;margin-bottom:10px;box-sizing:border-box;'
	});

	var allRights = [
		[ 'open',   'open（访问其他节点及局域网子网）' ],
		[ 'leave',  'leave（使用出口节点上网）' ],
		[ 'relay',  'relay（中继转发）' ],
		[ 'exit',   'exit（提供外网出口）' ],
		[ 'manage', 'manage（远端管理）' ],
		[ 'admit',  'admit（成员审批）' ]
	];
	var curCan = Array.isArray(node.can) ? node.can : [];
	var rightChecks = {};
	var rightBox = E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:8px 14px;margin-bottom:10px;' },
		allRights.map(function(item) {
			var cb = E('input', { 'type': 'checkbox', 'style': 'margin-right:4px;' });
			if (curCan.indexOf(item[0]) !== -1) cb.checked = true;
			rightChecks[item[0]] = cb;
			return E('label', { 'style': 'display:inline-flex;align-items:center;font-size:12px;cursor:pointer;' }, [ cb, item[1] ]);
		})
	);

	var keyInput = E('input', {
		'type': 'password',
		'class': 'cbi-input-text',
		'placeholder': 'Owner Key（修改比本机更早入网或更高权限节点时必填）',
		'style': 'width:100%;margin-bottom:10px;box-sizing:border-box;'
	});

	ui.showModal('编辑节点: ' + node.name, [
		E('div', {}, [
			E('label', { 'style': 'display:block;font-weight:600;margin-bottom:4px;' }, '节点名称'),
			nameInput,
			E('label', { 'style': 'display:block;font-weight:600;margin-bottom:4px;' }, '节点权限 (can)'),
			rightBox,
			E('label', { 'style': 'display:block;font-weight:600;margin-bottom:4px;' }, '宣告子网 (behind)'),
			behindInput,
			E('label', { 'style': 'display:block;font-weight:600;margin-bottom:4px;' }, 'Owner Key（可选）'),
			keyInput
		]),
		E('div', { 'class': 'right' }, [
			E('button', {
				'class': 'btn cbi-button',
				'style': 'margin-right:8px;',
				'click': ui.hideModal
			}, '取消'),
			E('button', {
				'class': 'btn cbi-button cbi-button-positive',
				'click': function() {
					var behindRaw = (behindInput.value || '').trim();
					var behindArr = behindRaw ? behindRaw.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
					var newCan = [];
					for (var r = 0; r < allRights.length; r++) {
						var rk = allRights[r][0];
						if (rightChecks[rk] && rightChecks[rk].checked) newCan.push(rk);
					}
					var ask = {
						Do: 'change',
						Who: node.id,
						Name: (nameInput.value || '').trim(),
						Can: newCan,
						Behind: behindArr
					};
					var k = (keyInput.value || '').trim();
					if (k) ask.Key = k;
					return callMeshAsk(JSON.stringify(ask)).then(function(res) {
						ui.hideModal();
						if (res && res.ok) {
							ui.addNotification(null, E('p', '节点设置已更新'), 'info');
							setTimeout(onReload, 1000);
						} else {
							ui.addNotification(null, E('p', '更新失败: ' + ((res && res.error) || '未知错误')), 'error');
						}
					});
				}
			}, '保存')
		])
	]);
}

function renderMeshDashboard(mesh, onReload) {
	var nodes = Array.isArray(mesh.nodes) ? mesh.nodes : [];
	var linkMap = buildLinkMap(mesh);
	var selfId = mesh.self || '';

	var rows = [
		E('tr', { 'class': 'tr table-titles' }, [
			E('th', { 'class': 'th' }, '节点名称'),
			E('th', { 'class': 'th' }, 'Mesh 内网 IP'),
			E('th', { 'class': 'th' }, '权限'),
			E('th', { 'class': 'th' }, '宣告子网'),
			E('th', { 'class': 'th' }, '链路状态'),
			E('th', { 'class': 'th' }, '版本 / 入口'),
			E('th', { 'class': 'th right' }, '操作')
		])
	];

	for (var i = 0; i < nodes.length; i++) {
		(function(node) {
			var isSelf = (node.id === selfId);
			var link = linkMap[node.id];
			var linkEl;
			if (isSelf) {
				linkEl = E('span', { 'style': 'color:#2e7d32;font-weight:600;' }, '本机');
			} else if (link) {
				var rtt = (typeof link.rtt_ms === 'number') ? link.rtt_ms.toFixed(1) + ' ms' : '-';
				var loss = (typeof link.loss === 'number') ? (link.loss * 100).toFixed(1) + '%' : '0%';
				var viaTxt = link.by ? ('经 ' + link.by) : '直连';
				linkEl = E('div', {}, [
					E('span', { 'style': 'font-weight:600;' }, rtt),
					E('span', { 'style': 'font-size:12px;opacity:0.75;margin-left:6px;' }, '丢包 ' + loss + ' · ' + viaTxt)
				]);
			} else {
				linkEl = E('span', { 'style': 'opacity:0.6;' }, '待探测');
			}

			var nameCell = [ E('strong', {}, node.name || node.id.slice(0, 8)) ];
			if (isSelf) nameCell.push(E('span', { 'style': 'margin-left:6px;' }, [ renderBadge('本机', '#00695c') ]));
			if (node.guest) nameCell.push(E('span', { 'style': 'margin-left:4px;' }, [ renderBadge('访客', '#6a1b9a') ]));

			var atList = Array.isArray(node.at) ? node.at : [];
			var atText = atList.slice(0, 2).join(', ') + (atList.length > 2 ? ' …' : '');

			var actions = [
				E('button', {
					'class': 'btn cbi-button',
					'style': 'margin-right:4px;',
					'click': function() { openEditNodeModal(node, onReload); }
				}, '编辑')
			];
			if (!isSelf) {
				actions.push(E('button', {
					'class': 'btn cbi-button cbi-button-remove',
					'click': function() {
						if (!window.confirm('确认将节点 "' + node.name + '" 移出 Mesh 网络？')) return;
						return callMeshAsk(JSON.stringify({ Do: 'out', Who: node.id })).then(function(res) {
							if (res && res.ok) {
								ui.addNotification(null, E('p', '已移出节点 ' + node.name), 'info');
								setTimeout(onReload, 1000);
							} else {
								ui.addNotification(null, E('p', '移出失败: ' + ((res && res.error) || '权限不足或出错')), 'error');
							}
						});
					}
				}, '移出'));
			}

			rows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, nameCell),
				E('td', { 'class': 'td', 'style': 'font-family:monospace;' }, node.inside || '-'),
				E('td', { 'class': 'td', 'style': 'font-size:12px;' }, node.can || '-'),
				E('td', { 'class': 'td', 'style': 'font-family:monospace;font-size:12px;' }, (node.behind && node.behind.length) ? node.behind.join(', ') : '-'),
				E('td', { 'class': 'td' }, linkEl),
				E('td', { 'class': 'td', 'style': 'font-size:12px;' }, [
					E('div', {}, node.runs || '-'),
					E('div', { 'style': 'opacity:0.7;font-family:monospace;' }, atText || '-')
				]),
				E('td', { 'class': 'td right' }, actions)
			]));
		})(nodes[i]);
	}

	// Invite / Share / Leave panel
	var canSelect = E('select', { 'class': 'cbi-input-select', 'style': 'margin-right:8px;' }, [
		E('option', { 'value': 'own' }, 'own（个人设备 / 管理员）'),
		E('option', { 'value': 'server' }, 'server（中继 + 出口服务器）'),
		E('option', { 'value': 'leave,open' }, 'leave,open（普通成员，无管理权）')
	]);
	var ownerKeyInput = E('input', {
		'type': 'password',
		'class': 'cbi-input-text',
		'placeholder': 'Owner Key（本机无 admit 权限时填写）',
		'style': 'width:260px;margin-right:8px;'
	});
	var inviteBtn = E('button', {
		'class': 'btn cbi-button cbi-button-positive',
		'click': ui.createHandlerFn(this, function() {
			var ask = { Do: 'invite', Can: canSelect.value };
			var k = (ownerKeyInput.value || '').trim();
			if (k) ask.Key = k;
			return callMeshAsk(JSON.stringify(ask)).then(function(res) {
				if (res && res.ok && res.data && res.data.Line) {
					showResultModal('一次性 Mesh 邀请码（24 小时有效）', '将以下邀请码粘贴到新设备的 yamabiko（Machines 页面）或 tsubasa-tun mesh join：', res.data.Line);
				} else {
					ui.addNotification(null, E('p', '签发失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '签发邀请码');

	var shareOfInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': '节点名（如 aks）',
		'style': 'width:130px;margin-right:8px;'
	});
	var shareWhatInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'placeholder': '端口或服务（如 8097 / udp:53 / *）',
		'style': 'width:220px;margin-right:8px;'
	});
	var shareBtn = E('button', {
		'class': 'btn cbi-button cbi-button-action',
		'click': ui.createHandlerFn(this, function() {
			var ofName = (shareOfInput.value || '').trim();
			var what = (shareWhatInput.value || '').trim();
			if (!ofName || !what) {
				ui.addNotification(null, E('p', '请填写节点名和端口/服务'), 'warning');
				return;
			}
			var ask = { Do: 'share', Only: [ { Of: ofName, What: what } ] };
			var k = (ownerKeyInput.value || '').trim();
			if (k) ask.Key = k;
			return callMeshAsk(JSON.stringify(ask)).then(function(res) {
				if (res && res.ok && res.data && res.data.Line) {
					showResultModal('单服务共享码（24 小时有效）', '对方粘贴此共享码后仅可访问 ' + ofName + ':' + what + '：', res.data.Line);
				} else {
					ui.addNotification(null, E('p', '生成共享码失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '生成单服务共享码');

	var leaveBtn = E('button', {
		'class': 'btn cbi-button cbi-button-remove',
		'click': ui.createHandlerFn(this, function() {
			if (!window.confirm('确认退出当前 Mesh 网络？退出后需重新通过邀请码加入。')) return;
			return callMeshLeave('').then(function(res) {
				if (res && res.ok) {
					ui.addNotification(null, E('p', '已退出 Mesh 网络'), 'info');
					setTimeout(onReload, 1000);
				} else {
					ui.addNotification(null, E('p', '退出失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '退出当前 Mesh');

	// ── VPS / 远端节点访问路由器局域网控制卡片 ──────────────────────────────
	var selfNode = null;
	var remoteNodes = [];
	for (var m = 0; m < nodes.length; m++) {
		if (nodes[m].id === selfId) selfNode = nodes[m];
		else remoteNodes.push(nodes[m]);
	}
	var selfBehind = (selfNode && Array.isArray(selfNode.behind)) ? selfNode.behind : [];
	var lanKeyInput = E('input', {
		'type': 'password',
		'class': 'cbi-input-text',
		'placeholder': 'Owner Key（修改比本机更早入网的 VPS 权限时填写）',
		'style': 'width:320px;margin-right:8px;'
	});
	var lanSubnetInput = E('input', {
		'type': 'text',
		'class': 'cbi-input-text',
		'value': selfBehind.length ? selfBehind.join(', ') : '10.0.0.0/24',
		'placeholder': '如: 10.0.0.0/24（多个用逗号分隔）',
		'style': 'width:240px;margin-right:8px;'
	});

	var advertiseBtn = E('button', {
		'class': 'btn cbi-button cbi-button-positive',
		'style': 'margin-right:6px;',
		'click': ui.createHandlerFn(this, function() {
			if (!selfNode) return;
			var raw = (lanSubnetInput.value || '').trim();
			var arr = raw ? raw.split(',').map(function(s) { return s.trim(); }).filter(Boolean) : [];
			if (!arr.length) {
				ui.addNotification(null, E('p', '请填写要暴露给 Mesh 的局域网网段，如 10.0.0.0/24'), 'warning');
				return;
			}
			var ask = { Do: 'change', Who: selfNode.id, Behind: arr };
			var k = (lanKeyInput.value || ownerKeyInput.value || '').trim();
			if (k) ask.Key = k;
			return callMeshAsk(JSON.stringify(ask)).then(function(res) {
				if (res && res.ok) {
					ui.addNotification(null, E('p', '已向 Mesh 宣告本机局域网网段: ' + arr.join(', ') + '（请确保上方「允许 Mesh 节点访问路由器局域网」已开启）'), 'info');
					setTimeout(onReload, 1000);
				} else {
					ui.addNotification(null, E('p', '宣告失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '宣告局域网网段');

	var revokeSubnetBtn = E('button', {
		'class': 'btn cbi-button cbi-button-remove',
		'click': ui.createHandlerFn(this, function() {
			if (!selfNode) return;
			var ask = { Do: 'change', Who: selfNode.id, Behind: [] };
			var k = (lanKeyInput.value || ownerKeyInput.value || '').trim();
			if (k) ask.Key = k;
			return callMeshAsk(JSON.stringify(ask)).then(function(res) {
				if (res && res.ok) {
					ui.addNotification(null, E('p', '已撤销本机局域网网段宣告'), 'info');
					setTimeout(onReload, 1000);
				} else {
					ui.addNotification(null, E('p', '撤销失败: ' + ((res && res.error) || '未知错误')), 'error');
				}
			});
		})
	}, '撤销宣告');

	var vpsRows = [
		E('tr', { 'class': 'tr table-titles' }, [
			E('th', { 'class': 'th' }, 'VPS / 远端节点'),
			E('th', { 'class': 'th' }, 'Mesh 内网 IP'),
			E('th', { 'class': 'th' }, '访问路由器局域网权限'),
			E('th', { 'class': 'th right' }, '一键控制')
		])
	];

	for (var r = 0; r < remoteNodes.length; r++) {
		(function(rn) {
			var canArr = Array.isArray(rn.can) ? rn.can : [];
			var hasOpen = canArr.indexOf('open') !== -1;
			var toggleBtn = E('button', {
				'class': 'btn cbi-button ' + (hasOpen ? 'cbi-button-remove' : 'cbi-button-positive'),
				'click': ui.createHandlerFn(this, function() {
					var nextCan = canArr.filter(function(x) { return x !== 'open'; });
					if (!hasOpen) nextCan.push('open');
					var ask = { Do: 'change', Who: rn.id, Can: nextCan };
					var k = (lanKeyInput.value || ownerKeyInput.value || '').trim();
					if (k) ask.Key = k;
					return callMeshAsk(JSON.stringify(ask)).then(function(res) {
						if (res && res.ok) {
							ui.addNotification(null, E('p', (hasOpen ? '已禁止 ' : '已允许 ') + rn.name + ' 访问路由器局域网'), 'info');
							setTimeout(onReload, 1000);
						} else {
							var errMsg = (res && res.error) || '未知错误';
							ui.addNotification(null, E('p', '修改失败: ' + errMsg + '（若该节点早于本机入网，请在上方填入 Owner Key 后重试）'), 'error');
						}
					});
				})
			}, hasOpen ? '禁止访问局域网' : '允许访问局域网');

			vpsRows.push(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td' }, [ E('strong', {}, rn.name || rn.id.slice(0, 8)) ]),
				E('td', { 'class': 'td', 'style': 'font-family:monospace;' }, rn.ip || '-'),
				E('td', { 'class': 'td' }, [
					hasOpen
						? renderBadge('已允许访问内网 (open)', '#2e7d32')
						: renderBadge('已禁止访问内网', '#757575')
				]),
				E('td', { 'class': 'td right' }, [ toggleBtn ])
			]));
		})(remoteNodes[r]);
	}

	var lanControlCard = E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;margin-bottom:14px;' }, [
		E('h3', {}, 'VPS 访问路由器局域网控制'),
		E('div', { 'style': 'font-size:12px;opacity:0.8;margin-bottom:10px;' }, [
			'本机当前宣告状态：',
			selfBehind.length
				? renderBadge('已宣告 ' + selfBehind.join(', '), '#2e7d32')
				: renderBadge('未宣告局域网网段', '#757575'),
			'（需同时开启上方「允许 Mesh 节点访问路由器局域网」开关并保存生效）'
		]),
		E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:10px;' }, [
			lanSubnetInput,
			advertiseBtn,
			selfBehind.length ? revokeSubnetBtn : ''
		]),
		E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px;' }, [
			E('span', { 'style': 'font-size:12px;font-weight:600;' }, '授权密钥：'),
			lanKeyInput
		]),
		remoteNodes.length
			? E('table', { 'class': 'table cbi-section-table' }, vpsRows)
			: E('div', { 'style': 'font-size:12px;opacity:0.7;' }, '当前 Mesh 中暂无其他远端节点。')
	]);

	return E('div', {}, [
		E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;margin-bottom:14px;' }, [
			E('h3', {}, '全网节点 (' + nodes.length + ')'),
			E('table', { 'class': 'table cbi-section-table' }, rows)
		]),
		lanControlCard,
		E('div', { 'class': 'cbi-section', 'style': 'padding:14px 16px;' }, [
			E('h3', {}, '成员邀请与服务共享'),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:12px;' }, [
				canSelect,
				ownerKeyInput,
				inviteBtn
			]),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-bottom:14px;' }, [
				shareOfInput,
				shareWhatInput,
				shareBtn
			]),
			E('hr', { 'style': 'margin:12px 0;opacity:0.25;' }),
			E('div', { 'style': 'display:flex;justify-content:flex-end;' }, [ leaveBtn ])
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('yamabiko'),
			callMeshStatus().catch(function() {
				return { main_enabled: false, mesh_enabled: false, binary_ok: false, running: false, sock_ready: false, mesh: null };
			})
		]);
	},

	render: function(data) {
		var meshStatus = data[1] || {};
		var reloadPage = function() { window.location.reload(); };

		if (!uci.get('yamabiko', 'mesh')) {
			uci.add('yamabiko', 'mesh', 'mesh');
			uci.set('yamabiko', 'mesh', 'enabled', '0');
			uci.set('yamabiko', 'mesh', 'tun_addr', '10.9.99.2/24');
			uci.set('yamabiko', 'mesh', 'find', '1');
		}

		var m = new form.Map('yamabiko', 'Yamabiko Mesh 组网',
			'以纯 Mesh 适配器模式（nodes = []，dns = []）将路由器加入 tsubasa 去中心化 Mesh 网络，不接管默认路由与 DNS，可与 honk / dae 等透明代理安全共存。');

		var s = m.section(form.NamedSection, 'mesh', 'mesh', 'Mesh 守护进程设置');
		s.addremove = false;
		s.anonymous = false;

		var o = s.option(form.Flag, 'enabled', '启用路由器 Mesh 节点');
		o.rmempty = false;
		o.default = '0';

		o = s.option(form.Value, 'tun_addr', '本地 TUN 内网地址');
		o.default = '10.9.99.2/24';
		o.placeholder = '10.9.99.2/24';
		o.rmempty = false;
		o.description = '仅用于创建 Mesh 本地 TUN 接口，请避免与局域网或现有隧道网段冲突。';

		o = s.option(form.Flag, 'find', '启用 NAT 穿透发现');
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Flag, 'lan_forward', '允许 Mesh 节点访问路由器局域网');
		o.default = '0';
		o.rmempty = false;
		o.depends('enabled', '1');
		o.description = '开启后自动在防火墙放行 yamabiko0 ↔ 局域网转发与源地址伪装（MASQUERADE）。还需在下方「全网节点」点击本机「编辑」填入宣告子网（如 10.0.0.0/24），并给需要访问内网的 VPS 勾选 open 权限。';

		o = s.option(form.Value, 'lan_ifname', '局域网接口名');
		o.default = 'br-lan';
		o.placeholder = 'br-lan';
		o.rmempty = false;
		o.depends('lan_forward', '1');

		var doRestart = function() {
			return callRestartRender().then(function() {
				ui.addNotification(null, E('p', 'Yamabiko 服务已重启'), 'info');
				setTimeout(reloadPage, 1000);
			}).catch(function(err) {
				ui.addNotification(null, E('p', '重启失败: ' + (err.message || err)), 'error');
			});
		};

		var self = this;
		return m.render().then(function(mapEl) {
			var parts = [
				renderHeader.call(self, meshStatus, reloadPage, doRestart),
				mapEl
			];

			if (meshStatus.running && meshStatus.sock_ready && meshStatus.mesh) {
				var st = meshStatus.mesh.state;
				if (st === 'in' || st === 'coming') {
					parts.push(renderMeshDashboard.call(self, meshStatus.mesh, reloadPage));
				} else {
					parts.push(renderJoinCreateCard.call(self, reloadPage));
				}
			} else if (meshStatus.mesh_enabled && !meshStatus.running) {
				parts.push(E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;color:#ed6c02;' },
					'Mesh 已启用但进程尚未启动，请点击「保存并应用」或「重启 Yamabiko」。'));
			} else if (!meshStatus.mesh_enabled) {
				parts.push(E('div', { 'class': 'cbi-section', 'style': 'padding:12px 16px;opacity:0.8;' },
					'开启上方「启用路由器 Mesh 节点」并点击「保存并应用」后，即可在此粘贴邀请码加入 Mesh 或创建新网络。'));
			}

			return E('div', {}, parts);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return ui.changes.apply(mode == '0');
		}).then(function() {
			return callRestartRender();
		}).then(function() {
			ui.addNotification(null, E('p', 'Mesh 设置已写入 config.toml 并重启 Yamabiko'), 'info');
			setTimeout(function() { window.location.reload(); }, 1000);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败: ' + (err.message || err)), 'error');
		});
	}
});
