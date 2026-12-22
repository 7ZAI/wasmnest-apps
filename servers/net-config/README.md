# 远程服务（Remote Services，NSH 版）

`com.wasmnest.net-config` 是 WasmNest 的**远程能力配置中心**：把「本机如何被远程访问」的配置从各业务应用私有设置中提升为跨应用唯一真源。当前接入方式是**内网穿透（自建 relay）**；后续部署在云服务器上的服务接入与本地调用沿用同一入口。

- 插件 id：`com.wasmnest.net-config`
- 装配角色：`internal-business`（L2，先于业务应用就绪）
- 端：桌面 + 移动（共享 NSH TSX 界面 `shared/`，Rust 为双端单产物共享 crate `desktop/rust/`）

## 职责边界

- **只统一配置来源，不代业务拨号 / 暴露 / 签发配对票据**。业务仍按自己的 `tunnel:serve` / `tunnel:connect` 权限与时机调用宿主隧道原语。
- 唯一例外是**只读连通性探测**（`tunnel:probe`）：只对已保存的中继地址做一次握手 + PeerId 校验 + ping，不建 reservation、不开暴露面、不写信任。

## 数据

插件私有 KV（`storage`）：

| 键 | 内容 |
| --- | --- |
| `network.relay` | relay 寻址（`version: 1`）：地址列表 / PeerId / 本地复算指纹 / 准入 / 配额 / 导入时间 / 来源 |
| `network.wanPolicy` | 按插件 id 的「是否允许远程访问」注册表 |

损坏语义：只报错、不静默清除；只有显式移除才删键。

## 命令面

页面与互调 api 都经插件命令面读写：

- `net-config.relay.get` / `.save` / `.clear` / `.adopt` / `.probe`
- `net-config.wan-policy.get` / `.set` / `.prune`
- `net-config.status`

互调 api（`plugin.json.api`）：`relay-config` / `wan-policy` 只读；`relay-adopt` 幂等收养；`wan-register` 业务自注册（缺则建、有则不覆盖）。

## 目录

| 路径 | 内容 |
| --- | --- |
| `shared/NetConfigApp.tsx` | 根组件（桌面 / 移动共用，按 `platform.desktop` 与窗口宽度响应） |
| `shared/store.ts` | signal store：relay 配置、连通性探测、WAN 注册表、导入 / 移除流程 |
| `shared/logic.ts` | 命令名、探测错误拆解、WAN 分桶、落盘形态转换等纯逻辑 |
| `shared/relay/` | `relayImport.ts`（导入校验）、`relayDeploy.ts`（部署文本）、`relayShare.ts`（`wasmnest://relay-config/` 分享解析） |
| `shared/i18n/` | zh-CN / en 文案（含移动分享 / 扫码键）与轻量翻译器 |
| `shared/ui/` | 应用自有 styled 组件层（Button / TextField / Switch / ConfirmDialog / Card / Tag / ErrorNotice…） |
| `shared/components/` | Overview、RelaySection、DeploySection、ImportSection、ProbeSection、WanPolicySection |
| `desktop/` / `mobile/` | 端入口（`App.tsx`）、`nsh.json`、`theme.json`、`plugin.json`、构建脚本、无头测试；Rust crate 在 `desktop/rust/`（移动构建脚本复用同一 crate） |
| `DESIGN.md` | 设计系统与动效清单 |

## 构建与测试

```sh
# 类型检查 / 无头测试（桌面与移动）
cd servers/net-config/desktop && nsh check && nsh test
cd servers/net-config/mobile && nsh check && nsh test

# 构建插件产物（bundle.js + plugin.json + icon.svg + wasm，默认写 .build/plugins/com.wasmnest.net-config/）
cd servers/net-config/desktop && node scripts/build.js
cd servers/net-config/mobile && node scripts/build.js

# Rust native 单测（共享 crate）
cargo test --offline --manifest-path servers/net-config/desktop/rust/Cargo.toml

# 仓库编排（双端）
node scripts/run-apps.mjs test:run --only=servers/net-config
```

NSH 界面构建只需要 `nsh` CLI；Rust 后端使用 pinned nightly 工具链（`wasm32-wasip3`）与已发布
`wasmnest-plugin-api =0.0.5`。界面通过 `shared/nsh-sdk` 经闭合 `host.call` 契约访问
`app.invoke` / `host.plugin_list_loaded` / `host.save_file` / `app.backResult` / `route`。

## 与旧 WebView/Vue 版本的差异与已知缺口

- 界面由 Vue + Vite 改为 NSH TSX `bundle.js`，移除 `entry.ts` / `appContext.ts` / Vue 组件 / preview / Vite / Vitest 配置与依赖。
- 桌面复制部署文本走 NSH 原生 `Clipboard`（`nsh.json` 声明 `capabilities.clipboard`）；「下载 compose」恢复为宿主原生保存对话框 `host.save_file`（双端 `nsh.json` 的 `capabilities.host` 已声明），成功 / 取消 / 失败三态显性呈现，不显示下载成功假象。
- 移动扫码导入：NSH 宿主没有相机 / 二维码能力（H4 未落地），扫码入口显式提示「暂不支持扫码导入」；保留文本导入，并把粘贴的 `wasmnest://relay-config/...` 分享链接直接解析导入。
- 真实宿主窗口已目验（明 / 暗 × 1440×900 / 1280×800 / 390×844；截图与索引见 `.scratch/2026-12-21-ui-parity/shots/net-config/`）；Tauri 宿主窗口实跑待 G1；移动真机未验（H7）。见 DESIGN.md 验证记录。
