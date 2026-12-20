# Changelog

本文件记录 **Remote Services（远程服务，`com.wasmnest.net-config`）** 的版本变更。

- 版本真源：`servers/net-config/{desktop,mobile}/plugin.json` 的 `version`（双端同版）。
- 发布 tag：`net-config-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md) §2。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 新增

- NSH 迁移（双端）：桌面与移动界面统一为 NSH TSX（`shared/`，入口根 `App.tsx` + `nsh.json` + `theme.json`），`nsh build` 产出 `bundle.js`；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- 新增 `DESIGN.md`（设计系统 + 动效清单 + 验证记录）与 NSH 无头测试（`nsh test`：纯逻辑 + 双端界面）。
- 移动端文本导入支持直接粘贴 `wasmnest://relay-config/` 分享链接（复用原有分享解析与指纹本地复算）。
- `nsh.json` 声明 `capabilities.clipboard`，桌面复制部署文本走 NSH 原生 `Clipboard`。

- 移动端远程服务（`servers/net-config/mobile`）：与桌面共用同一份 Rust 单产物与命令面，提供当前配置展示、文本 / 扫码导入、内网穿透部署文本、`tunnel:probe` 只读连通性探测与远程访问注册表；移动端不另造 relay 配置存储。
- 双端共享纯逻辑目录 `servers/net-config/shared/`：导入校验、部署文本与 wire 类型由桌面 / 移动共同消费。
- 业务 WAN 注册表改为**应用自注册**：新增互调 api `wan-register`（缺则建、有则不覆盖，注册条目缺省允许外网，不覆盖用户已做的显式开关）；注册表页面只列自注册业务，宿主清单仅用于补显示名，未注册的业务不再出现。
- 业务 WAN 注册表按宿主安装清单过滤：只列已安装且非服务型的条目；未安装残留条目归入「失效条目」区，可二次确认后清除（`net-config.wan-policy.prune`）；宿主清单读取失败时显性降级、不过滤。
- 页面卡片标题移除步骤序号徽标；业务外网开关由文字按钮改为 switch 开关控件。

### 变更

- Rust SDK 依赖由已失效的本地路径切换为已发布 `wasmnest-plugin-api =0.0.5`（桌面 / 移动共享同一 crate）。

- 移动端 file-transfer 设置页「内网穿透」区块改为只读展示：relay 地址导入 / 移除 / 连通性检测统一到「远程服务」服务，业务不再各持一份配置编辑器。
- 移动宿主补上插件互调（`host-api-call`）真实现与插件 api 声明登记，移动端服务可被其他应用复用。
- 服务显示名由「内网穿透」改为「远程服务」，并声明中英文名（`nameI18n`）：内网穿透（自建 relay）作为当前支持的一种远程接入方式；页面标题、概览、导入 / 部署 / 探测卡片与注册表文案同步改为远程服务语境，为后续云端服务接入与本地调用预留统一入口。插件 id、目录 slug、命令面、路由与存储键均不变。

### 移除

- 旧 Vue/Vite 前端链（`entry.ts`、`appContext.ts`、Vue 组件、`preview/`、`vite.config.ts`、`vitest.config.ts`、`tailwind.config.js`、`postcss.config.js`、Vue/Vite/Vitest/SDK 前端依赖）。

### 已知缺口

- 桌面「下载 compose」依赖宿主保存文件能力（H5 未落地）：按钮保留并显性报失败。
- 移动扫码导入依赖宿主相机 / 二维码能力（H4 未落地）：入口显式提示暂不可用，保留文本 / 分享链接粘贴导入。
- 真实宿主窗口视觉验收尚未在本机执行（仅无头验证）。

## [0.0.1] - 2026-11-18

### 新增

- 中继连通性探测（T19）：新增 `net-config.relay.probe` 命令面与页面接线——只读拨测 KV 中已保存的 relay 地址（命令不收前端地址，避免把配置中心变成任意拨号器），未配置显性拒绝；结果区展示地址 / PeerId / RTT / 握手耗时 / 检查时间、六类错误码文案与限流提示；导入成功或移除后清空上一轮结论。

### 修复

- T18 审核修复：WAN 生效语义明确化、预览失败可见、地址导入校验收紧。

## [0.0.1] - 2026-11-09

### 新增

- 穿透配置中心抽为 `servers/net-config` 独立服务（T18）：把 relay 地址从各应用私有配置提升为跨应用唯一真源，并维护按插件 id 的「是否允许外网」注册表。
- 页面 `/network`：当前中转配置（PeerId / 本地复算指纹 / 准入 / 配额 / 地址 / 来源）、部署文本生成（Compose / Docker / systemd）、地址导入（JSON / 文本 / multiaddr，版本与协议不匹配显性拒绝）、连通性探测出路（宿主原语未装配时显性禁用）、业务 WAN 注册表。
- 插件 KV `network.relay`（沿用 T14 `version:1` 形态）与 `network.wanPolicy`；损坏只报错、不静默清除，显式移除才删键。
- 互调 api：`relay-config` / `wan-policy` 只读；`relay-adopt` 幂等收养（目标已有值不覆盖，供 BedCode 迁移）。
- 支持多任务卡片只读预览（`mountPreview`）。

### 变更

- BedCode 设置页「中转服务器」卡片退役为只读入口（跳 `/network`）；T14 的解析、部署文本与 40 条行为契约迁入本服务，BedCode 不再保留副本。
- BedCode 隧道配置改为显式地址入参（来自本中心，本地 KV 仅作中心不可用时的缓存）。
