# luci-app-yamabiko

[![Build](https://github.com/Yangrixiao/luci-app-yamabiko/actions/workflows/build.yml/badge.svg)](https://github.com/Yangrixiao/luci-app-yamabiko/actions/workflows/build.yml)

轻量级 OpenWrt / ImmortalWrt **[yamabiko](https://github.com/AFK-in-RL/yamabiko)（[tsubasa](https://github.com/AFK-in-RL/tsubasa) 客户端）**全功能 LuCI 管理插件。

同时支持 **多实例 SOCKS5 隧道**（对接 `honk` / `dae` / `mihomo`）、**可选单实例 TUN 全局网关 + 国内外分流**、**去中心化 Mesh 组网**、**网页端一键更新核心**、**实时日志查看** 与 **内存上限 + DDNS/泄漏自愈看门狗**。

## 核心特性

- **隧道实例（多实例 SOCKS5 / HTTP）**：在 **服务 → Yamabiko → 隧道实例** 增删改查、单独启停多个隧道实例；弹窗按「基本 / 传输与伪装 / 高级」分页，新增自动递增监听端口；支持备用出口故障转移（`extra_exits`）、`streams.udp`、`max-rate`、`conn-window`、FEC 纠错、混淆及 Chrome QUIC 伪装。
- **可选单实例 TUN 网关 + 国内外分流**：在 **服务 → Yamabiko → TUN 网关** 可一键启用 `adapter + gateway = true` 透明网关模式，内置 `route.domestic = "cn"` 中国大陆直连分流（默认关闭，使用 `honk` / `dae` 等透明代理时保持关闭即可；若同时开启 Mesh，自动复用同一 TUN 适配器）。
- **去中心化 Mesh 组网（`v313.05+`）**：在 **服务 → Yamabiko → Mesh 组网** 以纯 Mesh 模式（`nodes = []`、`dns = []`）加入 `tsubasa` Mesh，不接管默认路由与 DNS；支持查看全网节点 RTT/丢包拓扑、编辑节点子网（`behind`）、签发邀请码与单服务共享码。
- **网页端一键检查 & 更新核心**：顶部点击「检查核心更新」自动经可用 SOCKS5 通道（或直连）检查官方最新 Release，校验 `SHA256SUMS`、备份旧版 `.bak` 并热替换重启。
- **实时运行日志**：在 **服务 → Yamabiko → 运行日志** 查看 `yamabiko` / `yamabiko-watchdog` 日志，支持关键字过滤与每 5 秒自动刷新。
- **稳定性保护**：每个进程自动注入 `GOMEMLIMIT` 内存软上限，并附带每 5 分钟巡检的 `yamabiko-watchdog`（自动检测 DDNS 公网 IP 变更及异常 FD/内存泄漏并自愈重启）。

## 安装方式

### 方式一：安装 `.ipk` / `.apk` 软件包（推荐）

从 [Releases](https://github.com/Yangrixiao/luci-app-yamabiko/releases) 下载对应格式安装包：

```sh
# OpenWrt 23.05 / 24.10 (opkg)
opkg install luci-app-yamabiko_*.ipk

# OpenWrt 25.12+ / SNAPSHOT (apk)
apk add --allow-untrusted ./luci-app-yamabiko-*.apk
```

### 方式二：通过脚本一键部署

```bash
git clone https://github.com/Yangrixiao/luci-app-yamabiko.git
cd luci-app-yamabiko
./install.sh root@192.168.1.1
```

> 若路由器上尚未放置 `/usr/bin/yamabiko`，可从 [AFK-in-RL/yamabiko Releases](https://github.com/AFK-in-RL/yamabiko/releases) 下载对应架构（`linux-arm64` / `linux-amd64`）放入 `/usr/bin/yamabiko` 并 `chmod 755`，之后即可直接在 LuCI 页面一键在线更新。

## 与透明代理（如 `dae` / `honk`）配合防环路

```dae
pname(yamabiko) -> direct(must)
l4proto(udp) && dport(15300-15307) -> direct(must)
```

随后将节点以本机 SOCKS5 接入即可：`node_a_tsubasa: 'socks5://127.0.0.1:10808'`。

## 本地打包

```bash
# 无 OpenWrt SDK 打包 .ipk
./scripts/build-ipk.sh 1.2.0

# 使用 apk-tools 3.x (如 Alpine edge) 打包 .apk
./scripts/build-apk.sh 1.2.0
```

## 常用调试命令

```sh
/etc/init.d/yamabiko restart
ubus call luci.yamabiko status
ubus call luci.yamabiko mesh_status
ubus call luci.yamabiko gateway_status
ubus call luci.yamabiko check_update
logread | grep -i yamabiko | tail -n 30
```

## License

[MIT](LICENSE)
