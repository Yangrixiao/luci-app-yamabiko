# luci-app-yamabiko

[![Build](https://github.com/Yangrixiao/luci-app-yamabiko/actions/workflows/build.yml/badge.svg)](https://github.com/Yangrixiao/luci-app-yamabiko/actions/workflows/build.yml)

轻量级 OpenWrt / ImmortalWrt **[yamabiko](https://github.com/AFK-in-RL/yamabiko)（[tsubasa](https://github.com/AFK-in-RL/tsubasa) 客户端）**全功能 LuCI 管理插件。

同时支持 **多实例 SOCKS5 隧道**（对接 `honk` / `dae` / `mihomo`）、**可选单实例 TUN 全局网关 + 国内外分流**、**去中心化 Mesh 组网**、**网页端一键更新核心**、**实时日志查看** 与 **内存上限 + DDNS/泄漏自愈看门狗**。

## 核心特性（参考 `nikki` / `passwall` 的七标签页布局）

- **基本设置**：顶部总控台（核心版本、一键检查/更新核心、各模块运行状态、总内存、运行中热切换出口与一键重启）+ 核心路径、配置文件路径与详细日志开关。
- **TUN 网关**：独立的单实例 TUN 网关配置页——包含启用开关、运行中热切出口、默认分流与 IPv6 策略、**节点列表**（支持粘贴 `tsubasa://` 批量导入、从 SOCKS5 实例一键导入）、**分流通道**（`lanes`）与**分流规则**（`route.rules` 批量导入）。
- **SOCKS5 实例**：独立的多实例 SOCKS5 隧道管理页，每行勾选「启用」即可独立启停对应实例，并实时展示 PID、内存与并发路径状态。
- **访问控制**：独立的内网 IP 黑白名单页面（自动读取路由器 DHCP 租约设备下拉选择），支持分别作用于 TUN 网关与局域网 SOCKS5 端口，以及自动防火墙转发/NAT/MSS 钳制开关。
- **Mesh 组网（`v313.05+`）**：去中心化全互联内网，展示全网节点 RTT/丢包拓扑、一键签发邀请码与单服务共享码。
- **配置文件**：直接在线编辑与插件绑定的 **`/etc/yamabiko/config.toml`**（支持加载全功能官方模板、从当前配置重新生成、自动备份 `.bak` 与保存重启）。
- **运行日志**：实时查看 `yamabiko` / `yamabiko-watchdog` 日志，支持关键字过滤与每 5 秒自动刷新。
- **稳定性保护**：每个进程自动注入 `GOMEMLIMIT` 内存软上限，并附带每 5 分钟巡检的 `yamabiko-watchdog`（自动检测 DDNS 公网 IP 变更及异常 FD/内存泄漏并自愈重启）。

## 依赖说明

- **必选依赖**（已在 `Makefile`、`.ipk` 和 `.apk` 中声明）：
  - `luci-base`：LuCI 前端框架
  - `curl`、`ca-bundle`：在线检查/更新核心与 Mesh 本地控制接口通信
  - `kmod-tun`、`ip-full`、`nftables-json`：TUN 网关虚拟网卡、策略路由、纯 `nftables` 防火墙转发/NAT/MSS 钳制与内网黑白名单
- **可选依赖**：
  - `iptables-nft` + `kmod-ipt-conntrack` + `kmod-ipt-nat`：仅在希望由 `yamabiko` 原生 `[gateway]` 管理防火墙时需要；未安装或模块不全时，插件会自动回落使用纯 `nftables` 接管，不影响 TUN 网关运行。
- **固件升级保留**：插件自带 `/lib/upgrade/keep.d/luci-app-yamabiko`，刷机保留配置时会自动保留 `/etc/yamabiko`（含 `config.toml` 与 Mesh 密钥）。

## 安装方式

### 方式一：安装 `.ipk` / `.apk` 软件包（推荐）

从 [Releases](https://github.com/Yangrixiao/luci-app-yamabiko/releases) 下载对应格式安装包：

```sh
# OpenWrt 23.05 / 24.10 (opkg)
opkg install luci-app-yamabiko_*.ipk

# OpenWrt 25.12+ / SNAPSHOT (apk)
apk add --allow-untrusted ./luci-app-yamabiko-*.apk
```

### 方式二：OpenWrt / ImmortalWrt 源码编译集成

```sh
git clone https://github.com/Yangrixiao/luci-app-yamabiko.git package/luci-app-yamabiko
make menuconfig   # LuCI -> Applications -> luci-app-yamabiko
make package/luci-app-yamabiko/compile V=s
```

### 方式三：通过脚本一键部署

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
