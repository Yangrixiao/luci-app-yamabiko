# luci-app-yamabiko

轻量级 OpenWrt / ImmortalWrt **[yamabiko](https://github.com/AFK-in-RL/yamabiko)（[tsubasa](https://github.com/AFK-in-RL/tsubasa) 客户端）**多实例管理 LuCI 插件。

在路由器本机通过 OpenWrt 原生 `procd` 托管多个 `yamabiko` SOCKS5 隧道实例，轻松对接 `honk` / `dae` / `mihomo` / `sing-box` 等透明代理内核，让局域网所有设备共享 `tsubasa` 的 **FEC 前向纠错、多路径选优、混淆与 QUIC 伪装**能力。

## 核心特性

- **多实例管理**：支持在 LuCI 网页端（**服务 → Yamabiko → 隧道实例**）增删改查、单独启停多个 SOCKS5 隧道实例。
- **去中心化 Mesh 组网**（需 `yamabiko v313.05+`）：新增 **服务 → Yamabiko → Mesh 组网** 标签页，以纯 Mesh 适配器模式（`nodes = []`、`dns = []`）独立运行，不接管默认路由与 DNS，可与 `honk` / `dae` 等透明代理安全共存；支持粘贴 `tsubasa-join:...` 加入网络、一键创建新 Mesh、查看全网节点 RTT/丢包拓扑、编辑节点子网（`behind`）、签发邀请码与单服务共享码。
- **完整参数支持**：服务端地址、预共享密码（密文隐藏）、SOCKS5 监听地址、并发路径数（`paths`）、传输模式（`udp` / `faketcp-auto` / `faketcp` / `auto`）、FEC 纠错、混淆（`obfs`）及 Chrome QUIC 伪装（`look = quic`）。
- **实时状态监控**：顶部展示运行实例数与总内存占用，每条规则实时显示运行状态（`已就绪` / `握手中…` / `已禁用`）、PID、内存占用与并发路径数。
- **原生 `procd` 托管**：配置存于 `/etc/config/yamabiko`（`chmod 600`），运行时自动生成 `/var/etc/yamabiko/<name>.toml`（`chmod 600`），进程异常自动拉起，保存并应用立即生效。

## 环境要求

- OpenWrt 23.05+ / ImmortalWrt（现代 LuCI JS 前端）
- 已将对应架构的 `yamabiko` 二进制放置于 `/usr/bin/yamabiko`（可从 [AFK-in-RL/yamabiko Releases](https://github.com/AFK-in-RL/yamabiko/releases) 下载，例如 ARM64 路由器选 `linux-arm64`）

## 快速安装

### 1. 在路由器上放置 `yamabiko` 二进制

```sh
# 以 linux-arm64 为例（请替换为最新版本号与对应架构）
VER="310.30"
wget -O /tmp/yamabiko.tar.gz "https://github.com/AFK-in-RL/yamabiko/releases/download/v${VER}/yamabiko-${VER}-linux-arm64.tar.gz"
tar -xzf /tmp/yamabiko.tar.gz -C /tmp
mv /tmp/yamabiko /usr/bin/yamabiko
chmod 755 /usr/bin/yamabiko
rm -f /tmp/yamabiko.tar.gz
```

### 2. 部署 `luci-app-yamabiko`

#### 方式一：在本地电脑一键部署到路由器

```bash
git clone https://github.com/Yangrixiao/luci-app-yamabiko.git
cd luci-app-yamabiko
./install.sh root@192.168.1.1
```

> 若路由器上已存在 `/etc/config/yamabiko`，安装脚本会自动保留原有配置。

#### 方式二：在路由器 SSH 内直接安装

```sh
wget -O /tmp/luci-yamabiko.tar.gz https://github.com/Yangrixiao/luci-app-yamabiko/archive/refs/heads/main.tar.gz
mkdir -p /tmp/luci-yamabiko-src
tar -xzf /tmp/luci-yamabiko.tar.gz -C /tmp/luci-yamabiko-src --strip-components=1
[ -f /etc/config/yamabiko ] && cp /etc/config/yamabiko /tmp/yamabiko.cfg.bak
cp -a /tmp/luci-yamabiko-src/files/* /
[ -f /tmp/yamabiko.cfg.bak ] && mv /tmp/yamabiko.cfg.bak /etc/config/yamabiko
chmod 755 /etc/init.d/yamabiko /usr/libexec/rpcd/luci.yamabiko
chmod 600 /etc/config/yamabiko
/etc/init.d/yamabiko enable
/etc/init.d/rpcd restart
rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache /tmp/luci-yamabiko.tar.gz /tmp/luci-yamabiko-src
```

安装完成后强制刷新（或重新登录）LuCI 后台，在 **服务 → Yamabiko** 中配置实例即可。

## 与透明代理（如 `dae` / `honk`）配合防环路

在路由规则顶部放行 `yamabiko` 进程及其服务端 UDP 端口（避免出站隧道流量被透明代理拦截成环）：

```dae
pname(yamabiko) -> direct(must)
l4proto(udp) && dport(15300-15307) -> direct(must)
```

随后在节点列表中以本机 SOCKS5 方式接入即可：

```dae
node_a_tsubasa: 'socks5://127.0.0.1:10808'
```

## 常用调试命令

```sh
# 重启全部实例
/etc/init.d/yamabiko restart

# 查看隧道实例 / Mesh 实时状态
ubus call luci.yamabiko status
ubus call luci.yamabiko mesh_status

# 查看运行日志
logread | grep -i yamabiko | tail -n 30
```

## 卸载

```bash
./uninstall.sh root@192.168.1.1
```

卸载会停用服务并移除插件文件（保留 `/usr/bin/yamabiko` 与 `/etc/config/yamabiko` 备份）。

## License

[MIT](LICENSE)
