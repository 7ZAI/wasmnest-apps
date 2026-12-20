# NSH 改造计划：业务应用层（ai-chatbox / bedcode / file-transfer / lanbitou / latency-bench / news）

> 状态：**实施中（M1–M5 已完成，M6 分片推进中）**（2026-12-19 编制；2026-12-19 认领实施）
>
> **认领声明（避免并行会话撞车）**：M0 由 CodeArts 并行会话完成（findings 见 `docs/plans/2026-12-19-nsh-apps-migration-findings.md`）；M1 `latency-bench` 与 M2 `lanbitou` 由本会话完成（2026-12-20）。**M3 `news` 已由本会话完成**（2026-12-20，认领窗口 00:31–01:00；`apps/news/**` 改动归本会话）。**M4 `ai-chatbox` 已由本会话完成**（2026-12-20；`apps/ai-chatbox/**` 改动归本会话）。**M5 `file-transfer` 已由本会话完成**（2026-12-20；`apps/file-transfer/**` 改动归本会话）。**M6 `bedcode` 已由本会话认领实施**（2026-12-20；`apps/bedcode/**` 改动归本会话），按 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 分片推进。M7 尚未开始、保持释放认领，请后续会话在接手前先在本表更新认领行。其他并行会话请勿改动已完成端点（`apps/{latency-bench,lanbitou,news,ai-chatbox,file-transfer}/**`）与 `shared/nsh-sdk/**`。
>
> | 里程碑 | 认领状态 | 备注 |
> | --- | --- | --- |
> | M0 基础准备 | 已完成（另一并行会话，2026-12-19） | `shared/nsh-sdk` 类型化封装；8 个 Rust crate 切 `=0.0.5`（1789 passed）；A1–A15 探针结论见 `docs/plans/2026-12-19-nsh-apps-migration-findings.md` |
> | M1 `latency-bench` | 已完成（本会话，2026-12-19） | `nsh check` / `nsh test` 11 项 / `pnpm run build` / `cargo test --offline` 5 项通过；DESIGN / README / CHANGELOG / docs 已更新 |
> | M2 `lanbitou` | 已完成（本会话，2026-12-20） | `nsh check` / `nsh test` 22 项 / `pnpm run build` / `cargo test --offline` 34 项通过；DESIGN / README / CHANGELOG / docs 已更新 |
> | M3 `news` | **已完成（本会话，2026-12-20）** | 双端 `nsh check` / `nsh test`（桌面 16 / 移动 11）/ `pnpm run build` / `cargo test --offline` 29 项通过；A7 设置主面内自绘、A8 快照显性禁用；DESIGN / README / CHANGELOG / docs 已更新 |
> | M4 `ai-chatbox` | **已完成（本会话，2026-12-20）** | 双端 `nsh check` / `nsh test`（桌面 23 / 移动 16）/ `pnpm run build` / `cargo test --offline`（桌面 15 / 移动 17）通过；DESIGN / README / CHANGELOG / docs 已更新 |
> | M5 `file-transfer` | **已完成（本会话，2026-12-20）** | 双端 `nsh check` / `nsh test`（桌面 10 / 移动 9）/ `pnpm run build`（同一 wasm hash）/ `cargo test --offline`（core 105 / plugin 140）通过；A3 通知 / A5 移动扫码 / A7 设置主面内自绘 / A12 二维码 Canvas 见 DESIGN；DESIGN / README / CHANGELOG / docs 已更新 |
> | M6 `bedcode` | **实施中（本会话认领，2026-12-20）** | 双端，按 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 分片；切片 1–2 已交付；**切片 3（Agent 管理）已交付**（31 项测试）；**切片 4（项目 / 运行 / 文件）已交付**（36 项测试）；**切片 5–7（终端 / 任务 / 主面内终端窗口）已交付**（47 项测试，UTF-8 边界解码 / 输出轮询 / 任务队列与定时任务）；移动端共享页面同构（切片 8），真机受 H7 阻塞；剩余：QR 展示与扫码降级、真实宿主目验、通知与语音接入 |
> | M7 收口 | 未开始（待认领） | — |
>
> 日期：2026-12-19
> 范围：`apps/` 下 6 个业务应用、10 个端点（6 个桌面 + 4 个移动）
> 基线：当前工作树（`servers/` 的 NSH 迁移改动尚未提交；平台仓桌面/移动宿主已切换为 NSH 无 WebView 实现，Tauri 已退役）
> 参考真源：`docs/plans/2026-12-19-nsh-services-migration.md`、`docs/plans/2026-12-19-nsh-services-migration-findings.md`、`.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md`（bedcode 组件迁移需求规格，草稿待评审）、`shared/nsh-sdk/index.ts`、`docs/CODE-MAP.md`、`docs/FRONTEND.md`、平台仓 `wasmnest-desktop/IMPLEMENTATION.md`、`wasmnest-mobile/IMPLEMENTATION.md`、平台仓 `docs/frontend.md`

---

## 0. 结论摘要

- 平台双端宿主已迁到 NSH（无 WebView），Tauri 已退役；`apps/*` 仍是 Vue 3 + Vite 的桌面挂载包 / 移动壳运行面，还依赖 Tauri API 与旧 `@binblink/wasmnest-plugin-sdk-*`，在新宿主上**无法装载**。本次改造把 6 个 app 的前端全部重写为 NSH TSX（`nsh-ui/1`），Rust 后端（wasm 插件）业务行为、命令口径与数据布局不变。
- 直接复用服务层已落地的迁移范式：应用根 `App.tsx` + `nsh.json` + `theme.json` + `shared/`（双端共享界面 / signal store / 纯逻辑 / i18n / 自有 `ui` 层）+ `scripts/build.js`（`nsh build` + cargo wasm）+ `nsh test`；`plugin.json` 去掉 `main`、补 `ui`，并按实际事件主题补 `contributes.uiEvents`。
- 顺序按「先小后大、先桌面后双端」：**latency-bench → lanbitou → news → ai-chatbox → file-transfer → bedcode**。双端应用先收口桌面端点，再收口移动端点（共享界面）；移动端受平台前置（Android 嵌套 `AppView`、移动原生能力）约束，条件不满足时只做到 `nsh check` / `nsh test` / `pnpm run build`，并把缺口写清楚，不把无头结果当成真机通过。
- 三类共性前置必须在 M0 处理：
  1. **全部 app 的 Rust crate 仍指向已删除的平台仓本地 SDK 路径**，统一切到 `wasmnest-plugin-api(-mobile) = "=0.0.5"`；
  2. **旧前端链已失效**：Vue / Vite / Vitest、旧 SDK 依赖、preview / mountPreview、`entry.ts` / `activate` 契约，以及指向已删除平台脚本的移动 build（file-transfer / news 引用 `wasmnest-mobile/scripts/plugin-build.js`）；
  3. **宿主能力与组件约束**：NSH 0.9 `nsh/base` 已内置 `Terminal` / `Editor` / `DiffView` / `TextView` / `Plot` / `Canvas`，bedcode 的终端、代码查看、Markdown、图表、二维码有明确原生承载；剩余缺口与约束为多窗口（bedcode 独立终端窗口）、系统通知、扫码（H4 未变）、浏览器渲染抓取（news 原文快照）、PTY / 任务等后端能力域、`Terminal` 主题 / 字间距 / web-links / `write` 仅字符串等组件边界，以及移动宿主（Android AppView、路由 / 设置 / slot 贡献面、原生能力域）。**bedcode 的组件迁移需求以 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 为真源**，本计划只负责排期、切片与跨 app 收口。
- 工作量重心在 **bedcode**（桌面 ≈7.0 万行 + 移动 ≈3.7 万行非测试源码；199 / 27 条命令；xterm、多窗口、echarts、语音输入），占全量一半以上，建议拆成独立里程碑与可独立验收的切片，不与其它 app 绑定进度；其余 5 个 app 合计约 6.0 万行非测试前端源码。

---

## 1. 现状与基线

### 1.1 已完成的前置（平台与服务层）

| 项 | 事实 | 证据 |
| --- | --- | --- |
| 平台宿主 NSH 化 | 平台仓桌面 / 移动宿主已迁 NSH 无 WebView 实现（每表面独立 `AppView`，QuickJS + host-only 策略），并清理了 Tauri / Vue 遗留工程；`docs/frontend.md` 明确 Tauri 已退役 | 平台仓提交 `a4f552f9`、`feb596d7`；`wasmnest-desktop/IMPLEMENTATION.md`、`wasmnest-mobile/IMPLEMENTATION.md` |
| NSH 应用契约 | `nsh-ui/1`：`host.call` / `host.post` / `host.on`；`app.invoke` / `app.storage.*` / `app.linkCrypto.*` / `app.update.check` / `app.backResult` / `route` / `host.*` 只读白名单 / `apps.list|invoke|open`（仅 `apps:control`） | 平台 `wasmnest-desktop/crates/host-core/src/allowlist.rs`、`channel.rs` |
| 服务层迁移完成 | monitor / auth-center / net-config / vision / speech / assistant 共 6 个服务 10 个端点已迁 NSH，范式、构建脚本、`nsh test` 写法、共享 SDK 均已验证 | `docs/plans/2026-12-19-nsh-services-migration.md` 与 `-findings.md` |
| 应用侧共享 SDK | `shared/nsh-sdk/index.ts` 提供 `HostBridge`（`appInvoke` + timeout、`storage*`、`hostCall`、`reportRoute`、`backResult`、`onPluginEvent`、主题 / locale / active / back 订阅）与错误解析 | `shared/nsh-sdk/index.ts`（251 行） |
| 编排已支持 NSH | 存在 `nsh.json` 时 `scripts/package-plugins.mjs` 与 `scripts/ci/build-app.mjs` 走应用自有 `scripts/build.js` 并跳过旧 manifest 自动填充；`run-apps.mjs` 按工程枚举 | 上述脚本；服务层 findings §2 |
| 平台参考样例 | 平台仓自带同 id 的 `latency-bench` NSH TSX 样例（`App.tsx` / `nsh.json` / `App.test.tsx`，双端） | `wasmnest-desktop/apps/latency-bench`、`wasmnest-mobile/apps/latency-bench` |
| NSH 组件基线 | `nsh/base` 已内置 `Terminal`（VTE / cell grid / 回滚 / 宽字符 / IME / bracketed paste / 备用屏幕 / 选择复制；固定 ANSI 16 色板，无主题对象 / letterSpacing / web-links，`write` 仅接受 `string`）、`Editor`（只读 / language / 行号 / 折叠 / 搜索 / 跳行；固定 token 色板）、`DiffView`、`TextView`（Markdown / GFM / 流式 / 代码块复制）、`Plot`、`Canvas` | `servers/monitor/desktop/.nsh/types/nsh/base.d.ts`（本地实测）；`.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` F-01–F-07 |
| 本地工具链 | `nsh 0.9.0`、cargo 1.102.0、Node 24 可用 | 本机实测 |

### 1.2 待迁移应用盘点

前端规模按现有工程 TS / Vue / CSS 源码行数粗略统计（非测试 / 测试），仅用于判断相对工作量：

| 应用 | 端（本次范围） | 命令数（桌面 / 移动） | 前端规模（非测试 / 测试） | 旧测试文件数 | 当前入口 | WebView 专有依赖 / Tauri 调用点 | 主要迁移难点 | 相对规模 / 顺序 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `latency-bench` | 桌面 | 2 | ≈354 / 0 | 0 | `entry.ts` `mountApp` | Vue（无 Tauri src 引用，仅 package.json 残留依赖） | 三段计时（`performance.now` + 双 `rAF`）与 `window.__benchRuns` E2E 钩子需 NSH 等价物；平台已有同 id 样例可移植 | S / 1 |
| `lanbitou` | 桌面 | 18 | ≈5.0k / ≈1.1k | 12 | `entry.ts` `mountApp` | Vue、CodeMirror 6 + `@codemirror/lang-markdown`、`marked` + `dompurify` | 编辑器 / Markdown 预览（`Editor` + `TextView`）；剪贴板已由后端 `lanbitou.clipboard-read/write` 提供 | S–M / 2 |
| `news` | 桌面 + 移动 | 36 / 30 | 桌面 ≈10.4k / ≈3.6k；移动 ≈7.5k / ≈1.2k | 16 / 11 | `entry.ts` / `activate` | Vue、`vue-i18n`；桌面 Tauri `listen`，移动 `NewsView.vue` 直调 Tauri `invoke`；后端 `network:browser`（`browser_fetch_rendered`）、事件 `plugin:news:refreshed`、移动 `routes` + 设置页 | 列表 / 表单 CRUD、设置、事件刷新、复制 / 外链、原文快照依赖宿主 browser 域、移动二级页契约 | M / 3 |
| `ai-chatbox` | 桌面 + 移动 | 8 / 8 | 桌面 ≈6.6k / ≈3.0k；移动 ≈5.7k / ≈2.4k | 11 / 8 | `entry.ts` / `activate` | Vue、`marked`、`dompurify`、`highlight.js`（桌面）、`shiki`（移动，WM 懒加载 WASM）、`vue-i18n`；Tauri `listen` | 流式事件 `ai-chatbox:stream:*`（含动态 streamId）、Markdown + 代码高亮、多会话 / 供应商 / 设置表单、JSONL 日志（后端不变） | M / 4 |
| `file-transfer` | 桌面 + 移动 | 38 / 36 | 桌面 ≈12.0k / ≈3.0k；移动 ≈12.2k / ≈1.4k | 19 / 12 | `entry.ts` / `activate` | Vue、`reka-ui`、`vue-sonner`、`qrcode`、`@tauri-apps/plugin-notification`；移动共享 `shared/qr-scanner`（Vue + DOM，`html5-qrcode`） | 12+ 事件主题高频刷新（`List` 虚拟化 / 批量归并）、文件选择（后端命令已有）、系统通知、二维码绘制（Canvas）、移动扫码（宿主无相机）、`settings` / `routes` 贡献面 | M–L / 5 |
| `bedcode` | 桌面 + 移动 | 199 / 27 | 桌面 ≈70.2k / ≈38.8k；移动 ≈36.9k / ≈15.8k | 129 / 71 | `entry.ts` / `activate` | Vue Router、Pinia、`vue-i18n`、`reka-ui`、`vue-sonner`、`vue-datepicker`、`xterm` + 4 addons、`shiki`、`echarts`、`qrcode`；Tauri：`WebviewWindow` 多窗口、`getCurrentWindow`、`event` emit/emitTo/listen、`plugin-dialog`、`plugin-os`、`plugin-notification`、`convertFileSrc`、`invoke` | 按 bedcode 组件迁移规格映射：xterm→NSH `Terminal`、shiki→`Editor` / `DiffView`、echarts→`Plot`、marked→`TextView`、qrcode→纯矩阵 + `Canvas`；独立终端窗口（A2）、`Terminal` 主题 / web-links / 字节语义 / scrollback 约束（A13）、PTY / 进程 / 任务 / worker / ws 等权限域（A9）、语音输入（`audio:capture`）、移动 `slot` / `capsule` / `routes` / 扫码 | XL / 6 |

补充事实：

- 全部 5 个有预览面的桌面 app（除 `latency-bench`）仍带 `src/preview/`，全仓 25 个文件仍引用 `mountPreview`；NSH 宿主没有旧预览面，也没有多任务卡片要求（`mountPreview` 契约已退役）。
- 旧 SDK 版本不统一：ai-chatbox / bedcode / file-transfer / lanbitou / latency-bench 桌面与 ai-chatbox 移动为 `0.0.2`，bedcode 移动 `0.0.3`，news 桌面 `0.0.4`。
- `shared/qr-scanner/` 当前仅被 `bedcode/mobile` 与 `file-transfer/mobile` 的 Vue 实现引用（`ScanPanel.vue` + `useCameraStream` / `useQrScanLoop` / `decodeStrategy`），不可直接运行在 TSX；`servers/speech/shared/qr.ts` 已有可复用的纯 TS 二维码矩阵 + NSH Canvas 绘制实现。
- `bedcode` 桌面同时声明 `contributes.wsEndpoints` / `lifecycle` / `provides`（后端内核契约）与 `assistantTools` 34 项；`file-transfer` / `news` / `bedcode` 有双端共享 Rust crate（`apps/<slug>/rust/`），本次保持原位。
- `bedcode` 另有专题需求规格 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md`（草稿待评审）：定义组件映射、FR-1.1–FR-8.3、非功能需求、错误与降级、验收 C-01–C-15 / H-01–H-05 / E-01–E-03 与待决策 Q-01–Q-08，并替代旧 `bedcode_project_code_workspace/spec.md` 中与 Shiki / WebView 相关的约束。本计划的 M6 以它为需求真源，不重复定义需求。
- 旧 `docs/E2E.md` 的桌面 E2E 依赖 `tauri-driver` + WebKitWebDriver 与 DOM 选择器，随 Tauri 退役不可复用；`docs/verification/*.md` 记录的是旧挂载形态。

### 1.3 共性技术债（迁移第一步顺带修复）

1. **Rust SDK 本地路径依赖失效**：所有 app crate（ai-chatbox 桌面 / 移动、bedcode 桌面 / 移动、file-transfer `rust/plugin`、lanbitou 桌面、latency-bench 桌面、news `rust/plugin`）的 `wasmnest-plugin-api(-mobile)` 指向
   `../../../../../wasmnest/wasmnest-desktop/packages/plugin-sdk-desktop/rust` 或移动对应的
   `.../wasmnest-mobile/packages/plugin-sdk-mobile/rust`——平台仓 NSH 迁移后这两个目录已不存在。统一改为
   `wasmnest-plugin-api = { version = "=0.0.5", features = ["wasm"] }`（移动 `wasmnest-plugin-api-mobile`），更新 `Cargo.lock` 并跑 native 单测确认兼容（服务层已完成同样处理）。
2. **`plugin.json` 缺 NSH UI 声明**：10 个端点全部缺 `ui`、仍带 `main: "index.js"`；全部未声明 `contributes.uiEvents`（旧前端经 Tauri `listen` / `context.events.on` 接收 `plugin:*`、`ai-chatbox:stream:*`、`peer-*` 等事件）。迁移时补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`、移除 `main`，按后端实际主题补 `contributes.uiEvents`（闭合白名单，`*` 前缀），并保留原有业务 `contributes`（`assistantTools` / `wsEndpoints` / `lifecycle` / `provides` / `configuration` / `settings` / `routes`）。
3. **旧前端依赖链与构建 / 测试链**：10 个端点全部依赖旧 `@binblink/wasmnest-plugin-sdk-*` 与 Vue / Vite / Vitest / Tailwind（部分还有 `vue-i18n` / `reka-ui` / `shiki` / `xterm` 等）；`test:run` 全为 `vitest run`；`file-transfer/mobile` 与 `news/mobile` 的 `build` 指向**已删除**的 `wasmnest/wasmnest-mobile/scripts/plugin-build.js`；`ai-chatbox/mobile`、`bedcode/mobile` 的 `build` 调用旧 SDK CLI `wasmnest-plugin build`。全部替换为自有 `scripts/build.js`（`nsh build` + cargo wasm）+ `test:run` = `nsh test`。
4. **旧挂载契约与旧运行面**：桌面 `entry.ts`（`mountApp` / `mountPreview` / `AppMountHandle`）、移动 `index.ts`（`activate(context)` + `context.ui.registerSurface / registerRoute / registerSlot / registerCapsuleItem`）、`appContext.ts`、`devMock`、`preview/` 全部退役，改为 `App.tsx` + `shared/` 结构。
5. **NSH 宿主对 `contributes` 的解析范围有限**：平台 host-core `Contributions` 只解析 `globalEntries` / `globalOverlay` / `settingsPanel` / `monitorPanels` / `uiEvents`；`routes` / `settings` / `configuration` / `wsEndpoints` / `lifecycle` / `provides` / `assistantTools` / `commands` 不在该结构内（其中 `assistantTools` 不回传 `apps.list` 已在服务层 findings 记录；`wsEndpoints` 在内核 manifest 层存在，是否仍有宿主侧落点需 M0 核对）。不静默删除，逐项给出「保留 / 改写 / 标缺口」结论。
6. **测试与验证配套迁移**：10 个端点共 289 个旧 vitest 测试文件（约 7.0 万行测试源码）；纯逻辑测试原样迁为纯函数测试，界面测试改写为 `nsh test` 无头用例。旧 Tauri E2E 链（WDIO / `tauri-driver` / WebKitWebDriver）与 `docs/verification/` 的旧 UI 操作路径需在收口阶段退役或重写。

---

## 2. 宿主前置与能力缺口

以下来自平台仓当前工作树（`wasmnest-desktop` / `wasmnest-mobile` 的 `host-core`、`host-real` 与 `IMPLEMENTATION.md`）与仓库现状，应用仓不能靠绕过或静默降级解决：

| 编号 | 能力 / 缺口 | 现状事实 | 影响应用 | 处理建议 | 阻塞级别 |
| --- | --- | --- | --- | --- | --- |
| A1 | **插件 → UI 事件通道（`uiEvents`）** | 平台已落地 `contributes.uiEvents` 闭合白名单 + `AppEvent::PluginEvent` + SDK `onPluginEvent`（assistant 在用）；app 侧均未声明。旧前端事件主题：`ai-chatbox:stream:*`、`plugin:bedcode:*`、`plugin:file-transfer:*`、`plugin:news:refreshed`、`peer-connected` / `peer-disconnected` / `peer-consent-requested` 等 | ai-chatbox、bedcode、file-transfer、news | 各 app `plugin.json` 按后端实际 `emit` 点声明主题（精确名或 `*` 前缀）；TSX 统一 `HostBridge.onPluginEvent` 订阅；M0 用一个 app 做端到端探针 | 不阻塞（能力已有，需接入） |
| A2 | **多窗口（独立终端窗口 / bareWindow）** | 平台 `wasmnest-desktop/IMPLEMENTATION.md` §12 记录「多窗口 / bareWindow 未接」；bedcode 用 `WebviewWindow` 创建独立终端窗口，并经 `emitTo` / `listen` / `getCurrentWindow` 跨窗口通信与控制 | bedcode 桌面 | 向平台登记「应用可开独立窗口」契约（创建 / 聚焦 / 关闭 / 窗口间事件）；过渡版在主面内做终端面板 / 分屏，独立窗口入口显式标注暂不可用 | 阻塞 bedcode 独立终端窗口验收 |
| A3 | **系统通知** | NSH host 有 `HostEvent::PluginNotification` 与 `HostPorts::notify`（桌面 `notify-send`）；内核有 `notify` 权限与 `notify_show` 端口；但桌面 `host-real` 当前未见 notify 能力域装配；旧 app 前端直接调 `@tauri-apps/plugin-notification` | bedcode（任务完成 / 等待提醒）、file-transfer（接收通知） | M0 探针确认应用后端能否经 `notify` 权限 / 命令发宿主通知（`plugin.json` 增补 `notify` 权限，后端加薄命令）；前端不再直接发通知；不可用时界面显性标注 | 不阻塞主流程；阻塞该功能验收 |
| A4 | **文件 / 目录选择** | 桌面 host-real 已装 `HostPortsPlatformPicker` 与内核 `fs:pick`；file-transfer 的 `file-transfer.pick-files` / `pick-download-dir` 已走后端命令；bedcode 多处前端直调 `@tauri-apps/plugin-dialog` 选目录 | bedcode（主）；file-transfer 保持命令 | bedcode 改为后端选目录命令（`platform_pick_folders` / 既有命令），前端去掉 dialog 调用；权限 `fs:pick` 已声明 | 应用仓内可解 |
| A5 | **相机扫码** | 平台缺口 H4 未变：NSH 宿主没有相机 / 二维码能力；`shared/qr-scanner` 为 Vue + DOM 实现 | file-transfer 移动、bedcode 移动 | 沿用服务层结论：保留粘贴 / 手工输入可用路径，扫码入口显式标注暂不可用（不伪造）；宿主能力就绪后补接 | 阻塞移动扫码验收（不阻塞其它） |
| A6 | **移动宿主能力与运行面** | 平台 `wasmnest-mobile/IMPLEMENTATION.md` 自列缺口：Android 后端没有 Rust 侧嵌套 `AppView` 能力（Android 上应用运行面为占位错误面，仅 `nsh test` 与 Linux 预览可验）；Android 原生能力（选文件 / 目录、剪贴板、外开 URL）返回 `Unavailable`；旧移动传输 / 连接域（WebSocket 客户端、认证 / 配对、mDNS 发现、egress、文件服务、SAF、通知插件等）声称未搬入；快捷卡片 slots 未实现 | 4 个双端 app 的移动端 | 移动端 UI 先做到 `nsh check` / `nsh test` / `pnpm run build`；真机验收标记平台前置；能力就绪前界面显性不可用，不把无头当设备通过 | 阻塞移动端真机验收 |
| A7 | **移动端贡献面与二级页（routes / settings / slot / capsule）** | 旧移动 app 使用 `registerRoute`（news / file-transfer / bedcode）、`contributes.settings`（file-transfer）、`registerSlot` / `registerCapsuleItem`（bedcode 移动，tab 栏与胶囊菜单）；NSH host `Contributions` 不解析 `routes` / `settings`，快捷卡片 slots 文档明示未实现；`commands` / `assistantTools` 也不在该结构解析（findings 已记 `apps.list` 不回传 `assistantTools`） | news、file-transfer、bedcode 移动 | 设置 / 二级页改应用主面内自绘（状态切换 + `reportRoute` 上报）或 `contributes.settingsPanel` 贡献面（注意贡献面窄白名单仅 `app.invoke` / `app.storage.*`）；tab / capsule 在主面内自绘；slot / capsule 宿主接口不实现，记为缺口 | 应用仓可解（除 slot / capsule） |
| A8 | **浏览器渲染抓取（`network:browser`）** | news 后端 `BrowserPort::capture_page` 调 `browser_fetch_rendered`（`wasmnest-server-browser`）；NSH 桌面 `host-real` 的 `Cargo.toml` 与源码未依赖 / 装配 browser 域 | news（原文快照 `capture-page`） | 平台补装 browser 能力域；未装配前界面显性提示该功能不可用（不静默失败） | 不阻塞主流程；阻塞原文快照 |
| A9 | **PTY / 进程 / 任务 / worker 等能力域** | bedcode 声明 `pty:spawn` / `pty:io` / `process:run` / `task:run` / `worker:run` / `ws:server` / `terminal:input` 等权限；NSH 桌面 `host-real` 当前只装配 http / ws / timer / tunnel / audio / fs-desktop / auth-center / api-call / platform-picker，依赖里没有 `wasmnest-pty-engine`（wasm-core 已把 pty 引擎移出，host-pty 适配应在宿主侧） | bedcode 桌面 | M0 逐权限发真实命令探针（记录可用 / 不可用证据）；缺失域向平台登记前置；未就绪的业务切片不实施，界面显性缺口 | 阻塞 bedcode 终端 / 任务主链路 |
| A10 | **剪贴板写入 / 外链 / 保存文件** | 平台 `host.call` 白名单已有 `host.clipboard_write` / `host.save_file` / `host.open_external_url`；desktop `host-real` 有对应端口；移动部分端口 `Unavailable` | file-transfer（复制 id / 地址）、news（复制链接 / 打开原文） | TSX 改走 `hostCall`；失败可见；移动不可用时显式提示 | 应用仓可解 |
| A11 | **插件资源 / 图标 URL（`convertFileSrc`）** | bedcode `PluginIcon` 用 Tauri `convertFileSrc(filePath)` 指向磁盘图标；NSH app 通过 `ui.assets` 与插件目录（`asset_base`）装载资源 | bedcode | M0 探针：TSX 侧如何引用插件目录 / `assets` 资源（launch `assets` 列表或相对路径）；不可行则走后端返回图标数据或退化为应用图标语义 | 需探针 |
| A12 | **WebView 专有组件替代与 NSH 组件边界** | NSH 0.9 原生承载：`TextView`（Markdown / GFM / 流式 / 代码块高亮 / 复制按钮，AST 渲染无 HTML 注入）、`Editor`（只读 / language / 行号 / 折叠 / 搜索 / 跳行；**固定 token 色板**）、`DiffView`、`Terminal`（VTE / 回滚 / IME / alt screen / 选择复制；**固定 ANSI 16 色板、无主题对象 / letterSpacing / web-links、`write` 仅 `string`**）、`Plot`、`Canvas`。旧库 `marked` / `dompurify` / `highlight.js` / `shiki` / `echarts` / `qrcode.toCanvas` / Vue 生态均不可在 QuickJS TSX 运行 | lanbitou、ai-chatbox、file-transfer、bedcode | 按 app 映射：Markdown 预览 / AI 消息 → `TextView`；lanbitou 编辑 → `Editor`；bedcode 源码查看 → `Editor`（只读）+ `DiffView`；二维码 → 纯 TS 矩阵 + `Canvas`；图表 → `Plot`；列表 → `List`。主题 / 字间距 / web-links 等组件缺口按 bedcode spec Q-01 / Q-02 / Q-03 / Q-06 决策收敛（禁止假选项），其余 app 逐项 M0 探针确认 | 已有原生承载；剩余为约束与决策 |
| A13 | **终端字节语义、回滚与主题缺口** | `TerminalRef.write` 仅接受 `string`（PTY 输出为字节流，可能跨分片切断 UTF-8 多字节序列）；NSH `Terminal` 默认 `scrollback = 1000`，bedcode 要求 10000；无主题对象 / letterSpacing / web-links | bedcode 桌面 + 移动 | 按 bedcode spec FR-1.3 / FR-1.4 / FR-1.9 与 Q-01 / Q-06 / Q-07：前端按 UTF-8 边界缓冲解码（不得产生替换字符或丢字节），中期推动平台补 `writeBytes`；显式设 scrollback 10000；主题 / web-links 不能支持时显性收敛，不出现「无效果」选项 | 应用仓可解 + 平台后续增强 |
| A14 | **`host.call` 超时与错误信封** | 默认 30 秒超时；`appInvoke` 已支持 `{ timeout }`；错误信封只含 code / request_id / params（findings 已记） | bedcode 长任务、ai-chatbox 流式 | 长命令显式 `appInvoke(..., { timeout })` 或沿用两段式轮询；错误按 code / 参数映射文案 | 应用仓可解 |
| A15 | **验证与 E2E 链** | `docs/E2E.md` 依赖 `tauri-driver` + WebKitWebDriver + DOM 选择器；NSH app 无 DOM | 全部 app | 用 `nsh test` 无头用例 + 平台 Xvfb 真实窗口截图（若可用）替代；E2E 文档与 `docs/verification/` 在收口阶段退役 / 重写；真实窗口视觉验收按平台可用性执行并记录缺口 | 收口阶段处理 |

---

## 3. 统一迁移范式

### 3.1 目标目录与文件

```text
apps/<slug>/
├─ shared/                     # 双端共享：TSX 界面组件、signal store、纯逻辑、i18n、自有 ui 层
├─ desktop/
│   ├─ App.tsx                 # nsh.json 入口：mount(SharedApp)
│   ├─ nsh.json                # name / id / version / entry / theme / appearance / capabilities.host
│   ├─ theme.json              # 语义 token（浅 / 深；可保留应用品牌强调色）
│   ├─ plugin.json             # 去 main；补 ui；补 contributes.uiEvents；保留业务 contributes
│   ├─ scripts/build.js        # nsh build → cargo wasm32-wasip3 → 复制产物 → 注入 wasmHash
│   ├─ src/__tests__/          # nsh test 用例与夹具
│   └─ rust/                   # 保留原有后端（SDK 依赖切换，行为不变）
├─ mobile/                     # 与 desktop 同构（仅双端应用）
├─ rust/                       # file-transfer / news 的双端共享 crate（保持原位）
├─ DESIGN.md                   # 设计系统 + 动效清单 + 验证记录
├─ README.md
└─ CHANGELOG.md
```

- `nsh.json` 的 `capabilities.host` 只列实际用到的名字：主面最少 `app.invoke`、`app.backResult`、`route`，按需 `app.storage.get/set/delete`、`app.linkCrypto.get/set`、`app.update.check`、`apps.list/invoke/open`（需 `apps:control` 权限）及 `host.*` 只读函数（`host.clipboard_write` / `host.open_external_url` / `host.save_file` / `host.plugin_list_loaded` / `host.get_app_settings` 等）。`host` 白名单必须与 `plugin.json.permissions` 及调用点一一对应。
- 每个 app 自建 `shared/ui.tsx`（Button / IconButton / Input / TextField / SelectField / Switch / Card / List row / Dialog / Confirm / Toast / Tabs / Menu / EmptyState 等按需），只组合 `nsh/base` 语义组件并消费语义 token；不直接在页面里使用 `nsh/base` 控件或裸色值。跨 app 复用的**纯逻辑**（如二维码矩阵，先例 `servers/speech/shared/qr.ts`）可上提到仓根 `shared/`（如 `shared/nsh-qr/`），界面组件仍按 app 自持。
- 主题：每个 app 写 `theme.json`（可沿用服务统一暖色语义 token，也可保留既有品牌强调色，但展示代码只写 token class，不写 hex / 任意圆角）；`appearance: "system"` 跟随宿主深浅色与 locale 事件，不重建实例。
- 动效：每个 app 动手写界面前先写 `DESIGN.md` 的动效清单（Design Guides “Motion inventory”），状态变化使用 NSH 原生过渡 / 状态样式并给 reduced-motion 分支；完成后按 NSH Design Guides 的 Finishing checklist 在明暗两套下核对，无法做真实截图的项写明缺口。

### 3.2 行为与质量红线

- **失败可见**：命令失败、存储损坏、宿主能力缺失（通知 / 扫码 / 浏览器抓取 / 多窗口 / 剪贴板）必须给出明确错误或禁用原因；禁止静默降级为“未配置”或伪造成功（复制、扫码、快照、语音等）。
- **凭据不展示**：API Key / 密钥 / 配对码只按既有口径展示（存在性 / 短指纹 / 限时二维码），不在日志或文档落明文。
- **无浏览器 API**：TSX 中不出现 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `document` / `window` / `navigator` / `localStorage` / `FileReader` / `Blob` / `getUserMedia` / `performance` / `<canvas>` / `__TAURI__` / `__TAURI_INTERNALS__` / `@tauri-apps/*`；不引入 DOM 依赖的 npm 运行时库；ES 标准模块仅限 `buffer` / `console` / `crypto` / `fs/promises` / `net` / `os` / `path` / `process` / `url` / `websocket` / `zlib`。全部业务访问经 `HostBridge.appInvoke` / `hostCall`。
- **禁止 HTML 注入**：TSX 不使用 `v-html` / 原始 HTML 注入；Markdown / HTML 一律经 `TextView` 的 AST 呈现（无 DOM 清洗器）。
- **单文件 bundle**：`nsh build` 产物为单 `bundle.js`，不得引入动态 `import()` 分包或 WASM 懒加载（shiki / highlight.js 等据此淘汰）。
- **后台暂停与清理**：`bridge.onActiveChange(false)` 时暂停轮询 / 计时 / 高频订阅；`cleanup`（卸载或 `onActiveChange` 销毁路径）释放事件订阅、计时器与进行中的请求；高频事件（file-transfer 任务 / 批次 / 发现）在 store 内归并批处理。
- **i18n**：保留 zh-CN / en 全量文案与 `{param}` 插值，去掉 `vue-i18n`；错误展示统一经 `describeHostError` / 稳定分类转成可读文本，不直接拼接原始 envelope；文案键与旧实现逐项对照，禁止回显 key。
- **键盘与无障碍**：按钮、输入、对话框、折叠区、标签页用 `nsh/base` 语义组件或 `ui` 层封装，保留焦点环、Esc 关闭、禁用与 busy 状态；桌面与移动按目标族设计（移动 44pt 触控、安全区与返回键）。
- **返回键**：桌面平台工具栏 / 移动悬浮导航的返回先走 `onBackRequest` → `backResult(requestId, consumed)`；`true` = 应用内已消费（弹层 / 二级页），`false` = 根页面交平台兜底。
- **路由自报**：应用内存路由变化后 `bridge.reportRoute(route)`，宿主据此记住切回位置；不接受「无路由」的整页刷新式行为。

### 3.3 统一验收命令

```sh
# 每个端点
cd apps/<slug>/<end>
nsh check
nsh test
pnpm run build          # 产出 .build/plugins/<appId>/{bundle.js,plugin.json,icon.svg,<rustLibrary>.wasm}

# 后端 native 单测（按各自 manifest 路径）
cargo test --offline --manifest-path <crate>/Cargo.toml

# 仓级编排
node scripts/run-apps.mjs test:run --only=apps/<slug>
node scripts/ci/app-info.mjs --app <slug>
node scripts/package-plugins.mjs --list
node scripts/package-plugins.mjs --target desktop --only com.wasmnest.<slug>
node scripts/ci/build-app.mjs --app <slug> --end desktop
```

- 必须实际运行并贴结果；`nsh test` / 无头测试通过不能写成真实窗口视觉验收通过。
- 真实宿主窗口截图按平台 NSH 播放器（`nsh run --target linux` / Xvfb）当前是否可用决定：不可用时在 DESIGN.md / 交付说明记录「未执行真实窗口截图，仅无头验证」，保留补验项。
- `package-plugins --list` / `--target` / `ci/build-app.mjs` 在服务层迁移环境曾因运行时保护策略未取得输出；本次收口需在普通终端补跑并记录。
- `bedcode` 端点另须按 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 第 9 章逐项核对：功能 C-01–C-09、依赖与产物 C-10–C-11、自动化门槛 C-12–C-15、宿主目验 H-01–H-05、E2E E-01–E-03（E2E 承接方式随 A15 在 M0 定案，不得因工具链变化跳过等价验收）。

---

## 4. 分应用实施计划

### 4.1 M1：`latency-bench`（桌面，第一个）

**目标**：在 `apps/` 下验证完整 NSH 应用流水线（`nsh check` / `nsh test` / `pnpm run build` / Rust wasm 后端 / 语义 token / 无头测试），并保留三段计时、七档体积、两种回显模式与完整性锚点（`len` / FNV-1a hash）。

**工作项**

1. 以平台仓 `wasmnest-desktop/apps/latency-bench` 为参考（同 plugin id），按本仓结构建 `shared/`（Bench 界面 + 纯逻辑）+ `desktop/App.tsx` + `nsh.json` + `theme.json` + `plugin.json`（去 `main`、补 `ui`）+ `scripts/build.js`（照 `servers/monitor/desktop/scripts/build.js` 模板，Rust wasm32-wasip3）。
2. 迁移 `BenchView.vue` 逻辑：七档 payload、`bench.noop` / `bench.echo` 两个命令经 `appInvoke`、`ack` / `full` 模式、三段计时（`tClick` → `tResp` → `tDone`）。NSH 下 `performance.now` 与双 `requestAnimationFrame` 不可用：改用 NSH 可用计时源（`Date.now` / `process` 可用时钟，M0 确认精度），渲染完成判定改为 signal 提交后的回调 / 帧时机，需在 说明中写清统计口径变化。
3. `window.__benchRuns` 改为模块级导出 / 可注入记录钩子（测试与后续度量可读），不写 DOM 全局。
4. Rust crate：`wasmnest-plugin-api` 切 `=0.0.5`，`cargo test --offline` 通过；后端命令行为不变。
5. 清理 Vue / Vite / `@tauri-apps/api` / 旧 SDK / `entry.ts` / `appContext.ts` / `style.css`；`package.json` `test:run` = `nsh test`。
6. 测试：`nsh test` 覆盖初始渲染、模式选择、Ping 返回 `Pong: N bytes`（断言命令名 / 参数）、`len` / `hash` 恒等校验、记录可读；至少一条 payload 字节长度纯逻辑测试。
7. 文档：README 入口形态、CHANGELOG、`docs/CODE-MAP.md` / `docs/FRONTEND.md` 状态表更新；确认 `apps/latency-bench` 仍为本仓端点（平台 `release-manifest.json` 的 `unbundledApps` 引用它）。

**退出标准**：桌面 `nsh check` / `nsh test` / `pnpm run build` 通过；`cargo test --offline` 通过；产物含 `bundle.js`、`plugin.json`、`icon.svg`、`wasmnest_plugin_latency_bench.wasm`、`wasmHash`；无 Vue / Tauri / 旧 SDK 残留。作为后续 app 的构建与测试模板。

---

### 4.2 M2：`lanbitou`（桌面）

**目标**：保留便签 / 归档 / 临时记事、搜索、Markdown 编辑与预览、工具栏 / 状态栏、设置（字号 / 行距 / 主题等）、剪贴板读写（已由后端 `lanbitou.clipboard-read/write` 提供）、文件读写命令与 i18n；完成第一个真实业务应用。

**工作项**

1. 拆共享：把 `useNotes` / `useSettings` / `useWorkingContext` / `useAutoSave` 与 `markdown` / `archive` 等纯逻辑迁移到 `shared/`（signal store + 纯函数），保持 18 条命令与数据格式不变。
2. 建 `shared/ui` 与 `DESIGN.md`：Button / IconButton / Input / List / Dialog（Confirm + 设置）/ Toast / Tabs / Menu / SelectField / RangeField 等按需；应用强调色写入 `theme.json` 语义 token。
3. 编辑 / 预览替代（A12）：移除 CodeMirror 6 与 `marked` + `dompurify`；编辑用 NSH `Editor`（M0 探针确认 Markdown 场景的输入 / 选区 / 键盘 / 滚动），预览用 `TextView`（Markdown 原生渲染）；若 `Editor` 能力不足则降级为纯文本编辑并在 `DESIGN.md` 记录差异与后续补验项。
4. 剪贴板继续走后端命令（permissions 已声明 `clipboard:read/write`），不碰 `navigator.clipboard`；失败提示沿用既有 i18n 文案。
5. 清理旧 Vue / Vite / 旧 SDK / `preview/` / `entry.ts` / `index.ts` / `appContext.ts`；`package.json` 去旧依赖、`test:run` = `nsh test`；`plugin.json` 去 `main` 补 `ui`；Rust SDK 依赖切 `=0.0.5`。
6. 测试：迁移 12 个旧测试文件中的纯逻辑（note 操作 / Markdown / 设置）；`nsh test` 无头覆盖：列表选择、新建 / 重命名 / 删除确认、编辑保存、预览切换、设置变更、剪贴板失败提示。
7. 文档：README / DESIGN（含 Editor 能力差异）/ CHANGELOG / docs 表。

**退出标准**：桌面 `nsh check` / `nsh test` / `pnpm run build` + `cargo test --offline` 通过；无 Vue / CodeMirror / marked / dompurify 残留；Editor / TextView 能力结论落 DESIGN.md。

---

### 4.3 M3：`news`（桌面 + 移动）

**目标**：保留今日 / 热榜 / 收藏三段、圈子 chips、源 / 圈子 / 凭据 / 热榜 provider 设置、收藏与已读、复制链接与打开原文、抓取刷新与 `plugin:news:refreshed` 事件、AI 摘要与配额、原文快照（受 A8 约束）；双端加载同一 Rust 产物。

**工作项**

1. 共享：`shared/` 抽 feeds / hot / sources / circles / settings 的取数、表单校验（URL 归一化、权重钳制、去重）、排序 / 过滤纯函数与 signal store；合并桌面 / 移动 i18n（移动现有路由与设置差异收拢）。
2. Host 适配：`HostBridge.appInvoke` 覆盖 36 / 30 条命令；`plugin.json.contributes.uiEvents` 声明 `plugin:news:refreshed` 并用 `onPluginEvent` 订阅；复制改 `hostCall('host.clipboard_write')`（或后端已有命令），外链改 `host.open_external_url`；移除桌面 `appContext.ts` 的 Tauri `listen` 与移动 `NewsView.vue` 的直调 `@tauri-apps/api/core`。
3. UI 层：列表 / 卡片 / 表单 / 设置 / 弹层全部 TSX；长列表用 `List` 虚拟化；桌面与移动共享主要组件，按 `launchParams().platform` 与视口调整布局 / 触控目标（移动 44pt）。
4. 移动二级页（A7）：原 `contributes.routes` 设置页改为主面内自绘页面（状态切换 + `reportRoute`）或 `settingsPanel` 贡献面（评估窄白名单仅 `app.invoke` / `storage` 是否够用）；`contributes.settings` 同步收敛。
5. 原文快照（A8）：`capture-page` 依赖宿主 `browser_fetch_rendered`；M0 探针结论未装配前，界面显性禁用该入口并给出原因（不静默失败）。
6. 清理旧 Vue / Vite / preview / 旧入口 / devMock；`plugin.json` 去 `main` 补 `ui`；Rust SDK 依赖切 `=0.0.5`；移动 build 改为自有 `scripts/build.js`（替换已删除的平台 `plugin-build.js`）。
7. 测试：迁移 16 / 11 个旧测试文件里的纯逻辑（排序 / 新鲜度、过滤、表单校验、设置等）；`nsh test` 无头覆盖：首屏取数、源 / 圈子增删改与错误、收藏 / 已读、设置保存、事件到来刷新、复制 / 外链失败提示、移动设置页导航与返回键。

**退出标准**：双端 `nsh check` / `nsh test` / `pnpm run build` 通过；`cargo test --offline` 通过；browser 快照缺口与移动二级页处理写入 README / DESIGN。

---

### 4.4 M4：`ai-chatbox`（桌面 + 移动）

**目标**：保留四种 provider 方言（OpenAI / Anthropic / Gemini / 自定义 OpenAI 兼容）、流式输出与思考内容分离、多会话管理与 JSONL 日志（后端不变）、限流重试、供应商与设置、代码渲染配置。

**工作项**

1. 共享：`shared/` 抽 provider 配置 / 校验、会话状态、流式事件处理（SSE 分片 → 消息状态）、设置读写与纯逻辑（重试参数映射等）；双端 i18n 合并。
2. 事件流（A1）：`plugin.json.contributes.uiEvents` 声明 `ai-chatbox:stream:*`；`onPluginEvent` 按 `streamId` 分流到流式消息状态；`setActive(false)` 暂停 / 清理、停止生成、错误分类与重试保持原语义。
3. Markdown / 代码高亮（A12）：移除 `marked` + `dompurify` + `highlight.js`（桌面）/ `shiki` WASM 懒加载（移动）；改 `TextView`（Markdown 原生渲染）或纯 AST → 原生文本组件；M0 确认代码块 / 表格 / 列表 / 流式未闭合围栏（流式增量重绘）的覆盖与性能；在 `DESIGN.md` 记录能力差异与降级（必要时收敛到纯 TS 最小渲染器，不引 npm DOM 库）。
4. UI 层：会话列表 / 消息流 / Composer（多行输入、发送 / 停止）/ 供应商表单 / 设置 / Toast / Dialog / 折叠；桌面与移动共享主要组件，移动适配安全区与输入（NSH 文本输入元素）。
5. 清理：删除 Vue / Vite / `vue-i18n` / preview / 旧入口 / dev-mock（改为测试 fake）、`__TAURI_INTERNALS__` 判断；SDK 依赖切 `=0.0.5`；移动 build 改为自有 `scripts/build.js`（原旧 SDK CLI `wasmnest-plugin build`）。
6. 测试：迁移 11 / 8 个旧测试文件纯逻辑（provider 解析、SSE / stream 处理、设置）；`nsh test` 无头：启动取会话 / 设置、发送消息（fake host 推 stream 事件增量）、停止生成、会话新建 / 切换 / 删除、provider 保存 / 密钥删除、设置项、清理定时器与订阅。

**退出标准**：双端 `nsh check` / `nsh test` / `pnpm run build` + `cargo test --offline` 通过；真实宿主 H1 事件端到端列为待补验。

---

### 4.5 M5：`file-transfer`（桌面 + 移动）

**目标**：保留设备发现、首连确认、共享目录、接收策略（逐批批准 / 自动接受 / 自动拒绝 / 超时）、传输队列（暂停 / 恢复 / 断点续传 / 失败重试 / 取消）、历史、可信设备、打开所在文件夹与设置；`rust/{core,plugin}` 与双端共享 wasm 产物不变。

**工作项**

1. 共享：`shared/` 抽任务 / 批次 / peer 状态机与事件归并、`taskReason` 归一化、分享载荷解析等纯逻辑；signal store 对高频事件做批处理（避免逐条全量重绘）；i18n 合并。
2. 事件（A1）：按后端实际 `emit` 点声明 `plugin.json.contributes.uiEvents`（至少 `plugin:file-transfer:tasks-changed` / `batches-changed` / `receiving-changed` / `history-changed` / `queued-pulls-changed` / `peer-cancelled` / `mdns-found` / `mdns-lost` / `connection-changed` / `relay-devices` / `consent-requested` / `toast`，以及 `peer-connected` / `peer-disconnected`；M0 用后端源码核对，不漏不扩）；TSX 经 `onPluginEvent` 订阅并在 cleanup 释放。
3. 文件选择 / 通知：pick 继续走 `file-transfer.pick-files` / `file-transfer.pick-download-dir` 后端命令；通知改由后端经 `notify` 权限 / 命令触发（A3 M0 结论），移除 `@tauri-apps/plugin-notification`；`navigator.clipboard.writeText` 改 `hostCall('host.clipboard_write')`；`system:open` 相关保留后端命令或 `host.open_external_url`（移动不可用时显性提示）。
4. 二维码 / 扫码：桌面二维码改用纯 TS 矩阵（复用并上提 `servers/speech/shared/qr.ts` 为 `shared/nsh-qr/`）+ NSH `Canvas`；移动扫码受 H4 限制显式标注不可用，保留粘贴 / 手工输入路径；`shared/qr-scanner` 随旧 Vue 实现移除或留待宿主相机能力。
5. 移动贡献面（A7）：`contributes.settings` + `routes` 设置页改主面内自绘或 `settingsPanel`；保持移动主面三页签与设置入口。
6. UI 层 + `DESIGN.md`：传输队列 / 历史 / 设备用 `List` 虚拟化，进度条 / 状态语义 token；桌面 `ui:statusbar` 等旧权限核对是否仍需要；移动 44pt 触控与安全区。
7. 清理旧 Vue / Vite / `reka-ui` / `vue-sonner` / `qrcode` / preview / 旧入口 / devMock；`plugin.json` 去 `main` 补 `ui`；Rust SDK 依赖切 `=0.0.5`；移动 build 改为自有 `scripts/build.js`（替换已删除的平台 `plugin-build.js`）。
8. 测试：迁移 19 / 12 个旧测试文件纯逻辑（task / reason、peer tracker、share 解析、batch 状态）；`nsh test` 无头：首屏取数、发现事件 → 列表、任务事件流更新、接收批次确认 / 拒绝、复制 id 失败提示、设置保存、返回键消费确认框、移动设置页。

**退出标准**：双端 `nsh check` / `nsh test` / `pnpm run build` + `cargo test --offline` 通过；扫码不可用、通知（A3）等缺口逐条写入 README / DESIGN；高频事件无头用例通过。

---

### 4.6 M6：`bedcode`（桌面 + 移动，按组件迁移规格分片推进）

**需求真源**：`.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md`（草稿待评审）。该规格已定义组件映射、功能需求（FR-1.1–FR-8.3）、非功能需求、错误与降级、验收判据（C-01–C-15 / H-01–H-05 / E-01–E-03）与待决策 Q-01–Q-08，并替代旧 `bedcode_project_code_workspace/spec.md` 中与 Shiki / WebView 相关的约束（代码高亮、持久化键、剪贴板、命令边界等）。本节只定「怎么排期与切片 + 工程收口」，不重复定义需求；两者冲突时以该规格为准（评审通过后）。

**目标**：桌面为本期主验收端，移动端同构迁移（同组件、同交互语义、同降级口径）；保持后端 199 / 27 条命令、34 条 api 与业务口径（设备配对 / 信任、项目与运行、终端、Agent 管理、任务队列、设置）不变；**不保留任何 Tauri / xterm / Shiki / ECharts / marked / Vue 生态运行时依赖，也不做双栈共存**。

**组件映射（来自规格 F-01–F-19 / FR-1–FR-7）**

| 现组件 / API | 迁移目标 | 规格约束 / 关键点 |
| --- | --- | --- |
| `@xterm/xterm` + `addon-fit` / `unicode11` / `web-links` / `webgl` | NSH `Terminal`（`nsh/base`） | 固定 ANSI 16 色板、无主题对象 / letterSpacing / web-links（按 Q-01 / Q-06 收敛并显性说明）；`scrollback` 显式设 10000（对齐既有 `TERMINAL_SCROLLBACK`）；`write` 仅 string → UTF-8 边界缓冲解码（Q-07，不得丢字节 / 替换字符），中期推动平台 `writeBytes`；resize 与 PTY 同步；IME / 选择复制（有选区 Ctrl+C 不送 SIGINT）/ 备用屏幕 / 标题 / 铃声等价 |
| `shiki` / `@shikijs/*` / `codeHighlight.ts` | NSH `Editor`（只读）+ `DiffView` | 语言识别按文件名 / 扩展名（与文件树图标同注册表）；行号 / 折叠 / 搜索 / `scrollToLine` / `goToLine` / `visibleRange`；固定 token 色板 → 7 组主题按 Q-02 / Q-03 收敛并显式告知可用范围；2 MB 读取上限、200k 高亮上限（Q-08）超限降级纯文本并提示 |
| `marked` / `v-html` | NSH `TextView` | Markdown / GFM / 流式增量 / 代码块语言标签与复制 / 链接 `onLinkPress`；禁止 HTML 注入与 `v-html` |
| `echarts` / `vue-echarts` | NSH `Plot`（Line / Area / Bar / Pie / …） | 多序列、坐标轴、hover、图例 / 单位；无数据 / 失败空态与错误态；无障碍 `accessibilityLabel` / `accessibilityValue` + 键盘浏览 |
| `qrcode`（`toCanvas` / `toDataURL`） | 纯 TS 矩阵 + NSH `Canvas` | 保留展示前确认、60 秒销毁、关闭 / 失败提示；凭据不明文 / 不进日志 |
| 移动扫码（`html5-qrcode` / `shared/qr-scanner`） | 显性降级 | 宿主无相机（H4）→ 扫码入口标注「当前平台暂不可用」，保留 `wasmnest://` 粘贴 / 文本导入路径 |
| `@tauri-apps/api/{core,event,window,webviewWindow}`、`plugin-{dialog,notification,os}`、`convertFileSrc` | `HostBridge` / `nsh/desktop` / `nsh/device` | 事件 → `onPluginEvent` + `contributes.uiEvents`（`session:output-available` 等；轮询仍是正确性真源，事件仅加速器）；窗口 → `nsh/desktop`（独立窗口受 A2 约束）；文件选择 / 保存 → `fs:pick` / `host.save_file`；通知 → `nsh/device` / 宿主能力（A3）；平台识别 → `HostBridge.params.platform`；资源 → NSH `Image` / `Canvas`（A11）；剪贴板 → `host.clipboard_write`（禁 `navigator.clipboard`） |
| Vue / Router / Pinia / reka-ui / vue-sonner / datepicker / vue-i18n | NSH TSX + signal + 自有 `shared/ui` | 只组合 `nsh/base` 语义组件与语义 token；i18n 自持 zh-CN / en 与 `{param}`；跟随 `onLocaleChange` / `onThemeChange`；`onActiveChange(false)` 暂停轮询与定时器；不新建跨应用共享 UI 框架 |

**实施切片（建议顺序，每片可独立验收；桌面先收口、移动随后同构）**

1. **应用外壳与基础面**：NSH 工作台外壳（六项导航 / 路由 / 返回键 / 主题 / i18n / Toast / Dialog / 确认 / 空态）；`shared/ui` + `DESIGN.md`（设计系统 + 动效清单）；`desktop/App.tsx` + `mobile/App.tsx` + `nsh.json` + `theme.json` + `plugin.json`（去 `main`、补 `ui`，保留 `contributes.wsEndpoints` / `lifecycle` / `provides` / `assistantTools` 并核对宿主解析）；Rust SDK 依赖切 `=0.0.5`；`app.update.check` / `app.linkCrypto.get/set` 接 HostBridge；旧 Vue 运行面清理。
2. **设备配对 / 连接历史 / 设置 / 服务器诊断**：配对码与 QR token、可信设备、首连确认、连接历史（后端与 auth-center 互调不变）；配对二维码用纯 TS 矩阵 + NSH `Canvas`；设置分组与平台分组（原 `env.onEvent('navigate')` 去宿主设置页在新契约无通道 → `apps.open` 可达范围或界面提示，M0 定结论）。
3. **Agent 管理 / 安装与技能与用量**：Agent 探测 / 安装 / 更新 / 卸载、供应商、Skills 扫描 / 导入 / 编辑 / 分发、备份还原（后端 tar.gz 不变）；echarts 用量趋势 / 分布 / 热力改 NSH `Plot` / `Canvas` 自绘（M0 清点图表类型与数据接口）。
4. **项目 / 运行 / 文件浏览与查看**：项目列表 / 表单（目录选择由前端 `plugin-dialog` 改后端命令，A4）、运行列表 / 停止确认、文件树 / 文件查看（NSH `Editor` 只读 + `DiffView`）；`TextView` Markdown 预览。
5. **终端核心**：NSH `Terminal` 承接 xterm（UTF-8 边界解码、scrollback 10000、resize 同步、IME、选择复制 / Ctrl+C、alt screen、标题 / 铃声）；`session.output.pull` 轮询 + `onPluginEvent` 唤醒（`plugin.json.contributes.uiEvents` 声明）；PTY 命令（`pty:spawn` / `pty:io` 等）按 A9 探针接入；保持 PTY 配额与会话生命周期；终端 / 代码主题按 Q-01 / Q-02 / Q-03 / Q-06 收敛，并做持久化旧值 → 新值映射（spec 7.3）。
6. **任务队列 / 定时任务 / 通知 / 语音输入**：任务队列弹窗、预设与定时任务、自动执行 / 自动授权开关；任务提醒改 `nsh/device` / 宿主通知（A3）；桌面语音输入 `audio:capture`（桌面宿主已装配，M0 验证）；移动端按 H3 / 语音能力现状显式不支持或走后端采集。
7. **独立终端窗口（A2）**：依赖 A2 平台多窗口契约；未就绪前主面内终端面板 / 分屏，独立窗口入口显式提示暂不可用；平台就绪后接 `nsh/desktop` 与窗口间事件（替换 `emitTo` / `listen` 跨窗口语义）。
8. **移动端（远程终端控制端）**：四页签（项目 / 任务 / 终端 / 设置）；`apps:control`（`apps.list/invoke/open`）经 HostBridge；`ws:client` / `tunnel:connect` / `terminal:output` 权限按 M0 探针接入；`registerSlot` / `registerCapsuleItem` / `routes`（A7）改应用内页面 / 不做并在文档标注；扫码按 A5 显性降级；xterm→NSH `Terminal` 同切片 5；Android 实机验收受 A6 / H7 阻塞并如实标注。

**测试**：129 / 71 个旧测试文件按切片迁移纯逻辑（终端字节解码、主题映射、语言识别、任务状态、会话路由、命令映射、表单等）；`nsh test` 覆盖关键界面 / 命令 / 状态 / 降级。

**退出标准**：以规格第 9 章为准——C-01–C-09（功能）、C-10–C-11（依赖与产物：无 `@tauri-apps` / DOM API / 旧库残留）、C-12–C-15（双端 `nsh check` / `nsh test` / `pnpm run build` + Rust native 测试）、H-01–H-05（真实宿主目验与明暗 / reduced-motion 核对；H-03 / H-04 按 H7 / 平台能力如实记录缺口）、E-01–E-03（E-01 / E-02 的 E2E 承接方式随 A15 在 M0 定案，不得跳过等价验收；E-03 平台能力落地后补）。`CHANGELOG` / README / `DESIGN.md` / `docs/CODE-MAP.md` / `docs/FRONTEND.md` 同步更新。

---

## 5. 里程碑与顺序

| 里程碑 | 内容 | 前置 | 退出条件 |
| --- | --- | --- | --- |
| M0 基础准备 | `shared/nsh-sdk` 补类型化封装（linkCrypto / update / apps control / `host.*` 辅助）；10 个端点 Rust SDK 依赖切 `=0.0.5` 并跑 native 测试；A1–A15 探针（uiEvents、`TextView`、`Editor`、`Terminal`、`List`、`Canvas`、`Plot`、通知、目录选择、资源 URL、多窗口、移动能力、各权限域）；核对 NSH 组件基线并组织 bedcode spec 评审（Q-01–Q-08）；文档基线 | 当前工作树 | 探针结论落 `docs/plans/2026-12-19-nsh-apps-migration-findings.md`；依赖切换全绿；缺口有 owner / 结论 |
| M1 `latency-bench` | 第 4.1 节 | M0 | 桌面 check/test/build + cargo test + 文档 |
| M2 `lanbitou` | 第 4.2 节 | M0、M1 模板 | 同上 |
| M3 `news` 双端 | 第 4.3 节 | M0（事件、A8） | 双端 check/test/build + cargo test + 文档 |
| M4 `ai-chatbox` 双端 | 第 4.4 节 | M0（事件、A12） | 同上 |
| M5 `file-transfer` 双端 | 第 4.5 节 | M0（A3、A4、H4 决策） | 同上 |
| M6 `bedcode` 双端（切片 1–8） | 第 4.6 节；需求真源 = `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` | M0（A2 / A3 / A9 / A13 探针）、bedcode spec 评审通过（Q-01–Q-08 拍板） | 每片收口；按 spec 第 9 章 C-01–C-15 / H-01–H-05 / E-01–E-03 核对；缺口逐条记录 |
| M7 收口 | 全 app 回归 + 旧前端链清除确认 + 根脚本验证 + `docs/CODE-MAP.md` / `docs/FRONTEND.md` / `docs/verification/` / `docs/E2E.md` 更新 + 遗留缺口清单 | M1–M6 | 10 端点自动化绿（或缺口写明）；无 Vue / Vite / Tauri / 旧 SDK 依赖 |

> 相对规模 / 建议优先级：M1 S → M2 S–M → M3 M → M4 M → M5 M–L → M6 XL（切 8 片）。M1 模板落地后，M2–M5 的桌面部分可按人力并行，但移动端点与 bedcode 排在各自平台前置确认之后。

---

## 6. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 宿主能力缺口（多窗口 / 通知 / PTY / browser / 移动 AppView 与原生能力）未按期落地 | bedcode 终端与独立窗口、news 快照、移动真机验收受阻 | M0 前置探针与平台缺口清单；先做不依赖能力的 app；界面显性不可用，不伪造成功；依赖能力的切片延后并在 README / DESIGN 注明 |
| NSH 组件能力边界（`Terminal` 固定色板 / 无主题 / web-links / `write` 仅字符串；`Editor` 固定色板；`TextView` / `Plot` 覆盖度）与性能不达标 | bedcode / lanbitou / ai-chatbox 体验下降或返工 | 按 bedcode spec 的 Q-01–Q-08 决策收敛 + 显性降级（禁止假选项）；M0 实测终端高频输出 / Editor 大文件 / TextView 流式 / Plot；差异写入 DESIGN；推动平台扩展 `nsh/base`（Q-04） |
| bedcode 组件迁移规格仍为草稿（待评审），Q-01–Q-08 未拍板 | 主题集合、字节语义、上限、移动首期范围未定，返工风险 | M0 组织评审并拍板 Q-01–Q-08（推荐默认已在 spec 第 11 章）；其它 app 不依赖该 spec，可并行推进 |
| bedcode 体量最大，拖累整体 | 其它 app 进度被绑死 | 拆 8 个可独立验收切片 + 独立里程碑；先交付其它 5 个 app；桌面优先、移动后置 |
| 高频事件（file-transfer 任务 / 发现、bedcode 终端 / 状态）导致重绘风暴 | 无头测试看不出、真机卡顿 | signal store 批量归并、`List` 虚拟化、`nsh test --trace` 检查；沿用后端引用计数 / 节流语义；真实窗口补验 |
| 旧测试逻辑在迁移中丢失（289 个测试文件 / 约 7 万行） | 功能回退或回归漏检 | 纯逻辑优先原样迁为纯函数测试；无头界面覆盖命令名 / 参数 / 错误态；逐 app 列出「迁 / 并 / 替」清单并在 CHANGELOG 记录 |
| 设计 / 动效返工（6 个 app 各有品牌与交互） | 视觉不一致或做不完 | 每 app 动手前写 `DESIGN.md` 动效清单；遵循 `nsh` / `nsh-design-guides`；语义 token 明暗两套 + reduced-motion 核对；真实截图受限时写明缺项 |
| 移动端宿主前置长期未就绪 | 移动端点交付延后 | 移动端共享界面随桌面一起写完并做到 `nsh check` / `nsh test` / `pnpm run build`；真机验收标记平台前置；不把无头当设备通过 |
| 文档 / 编排漂移 | 构建或发布链路断裂 | 每个 app 同步 README / DESIGN / CHANGELOG 与 `docs/` 表；实跑 `app-info.mjs` / `run-apps.mjs` / `package-plugins.mjs` / `ci/build-app.mjs`；E2E 与 verification 文档同批更新 |
| 迁移期工作树已有未提交改动 | 误覆盖或互相污染 | 明确以当前工作树为基线；改造只动 `apps/*`、`shared/`、`docs/`（必要的 `shared/nsh-sdk`）；提交前统一评审 |

---

## 7. 待确认决策（含推荐默认）

1. **bedcode 组件相关决策（Q-01–Q-08）**：见 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 第 11 章，推荐默认已给出：Q-01 终端主题首期收敛内置 ANSI 16 色板（字号可调）；Q-02 代码主题首期收敛单一内置色板 + 明暗跟随；Q-03 接受 NSH 固定 token 色板；Q-04 优先推动平台扩展 `nsh/base` 而非应用侧自造渲染；Q-05 移动端同构迁移、真机验收受 H7 阻塞如实标注；Q-06 `Terminal` 无 web-links 时首期不提供可点击链接并显性说明；Q-07 前端 UTF-8 边界缓冲解码 + 中期推动平台 `writeBytes`；Q-08 高亮上限沿用 200k（可按 Editor 预算实测上调并记录）。请评审拍板。
2. **移动扫码第一版策略**：宿主无相机 / 扫码能力期间，`file-transfer`、`bedcode` 移动端是否接受「粘贴 / 手工输入 + 扫码入口显性不可用」（推荐，与服务层 H4 口径一致），还是等宿主扫码能力落地后再交付移动端。
3. **移动端二级页 / 设置落点（A7）**：改为应用主面内自绘（推荐，不依赖宿主 `routes` 契约），还是使用 `contributes.settingsPanel` 贡献面（窄白名单仅 `app.invoke` / `storage`）。
4. **bedcode 独立终端窗口（A2）**：平台多窗口未接前，v1 是否接受「主面内终端面板 / 分屏 + 独立窗口入口显性不可用」（推荐），还是等平台契约再交付桌面。
5. **验证策略（A15）**：退役 Tauri WDIO E2E 链，改为 `nsh test` 无头 + 平台真实窗口截图（Xvfb 可用时），并重写 `docs/verification/`（推荐）。
6. **跨 app 共享纯逻辑的边界**：二维码矩阵、Markdown 辅助等上提仓根 `shared/`（推荐只上提纯逻辑，界面组件仍各 app 自持），还是继续在 app 内复制。

---

## 8. 本计划批准后的立即行动

1. **M0 依赖与 SDK**：在 `shared/nsh-sdk` 增补类型化封装（`app.linkCrypto.get/set`、`app.update.check`、`apps.list/invoke/open`、`host.clipboard_write` / `host.open_external_url` / `host.save_file` 等 helper，additive）与单测；把 10 个 app 端点的 Rust crate SDK 依赖切到 `=0.0.5`，逐 crate `cargo test --offline` 记录基线。
2. **M0 探针**：按第 2 节 A1–A15 做最小探针并记录证据（应用侧 uiEvents 端到端、`TextView` Markdown / 流式、`Editor` 只读 / 大文件、`Terminal` 高频输出 / scrollback / 字节边界、`List`、`Canvas`、`Plot`、通知、目录选择、资源 URL、多窗口、移动能力、各权限域）；同时核对 NSH 0.9 组件能力是否与 bedcode spec F-01–F-19 基线一致；结论写入 `docs/plans/2026-12-19-nsh-apps-migration-findings.md`。
3. **M0 决策**：组织 bedcode 组件迁移规格评审并拍板 Q-01–Q-08；按探针结论落定第 7 节其余各项（移动扫码、二级页落点、独立窗口、验证策略），并向平台仓登记 A2 / A3 / A6 / A8 / A9 缺口 / 扩展清单（含 `Terminal.writeBytes`、主题 / web-links 等 Q-04 诉求）。
4. **M1 启动**：按第 4.1 节从 `apps/latency-bench` 开始实施，形成 `apps/` 的 NSH 应用模板，再依次推进 M2–M6。

---

## 9. 实施进度记录（2026-12-20，本会话）

### M1 `latency-bench`（已完成）

| 项 | 结果 |
| --- | --- |
| 结构 | `shared/{bench.ts,BenchApp.tsx,ui.tsx}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/build.js,scripts/dev-host.js,src/__tests__/}`；删除旧 `entry.ts` / `appContext.ts` / `BenchView.vue` / `style.css` / `vite.config.ts` 与 Vue / Vite / 旧 SDK 依赖 |
| 契约 | `plugin.json` 去 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`；`nsh.json` `capabilities.host = ["app.invoke","route"]`；后端 5 项 native 单测不变 |
| 计时口径 | 实测 NSH 0.9 `nsh/globals.d.ts` 提供 `performance.now()` 与 `requestAnimationFrame`，三段计时与双 rAF 口径与旧实现一致；`window.__benchRuns` 改为模块级 `benchRecorder`（`runs` + `onRecord` 钩子），界面行显示 `#序号` / `len` / hex `hash` |
| 验证 | `nsh check` 通过；`nsh test` **11 passed**（纯逻辑 7 + 无头界面 4）；`pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / wasm / `wasmHash`）；`cargo test --offline` **5 passed**；`run-apps.mjs --only=apps/latency-bench` 通过；`app-info.mjs --app latency-bench` 正常 |
| 文档 | `apps/latency-bench/{DESIGN.md,README.md,CHANGELOG.md}`；`docs/CODE-MAP.md` 补行、`docs/FRONTEND.md` §1 / §7 更新 |
| 待补验 | 真实宿主窗口截图与明暗视觉核对；旧 Tauri WDIO E2E 随 Tauri 退役不可复用，待 NSH 播放器可用后补真宿主点击矩阵 |

### M2 `lanbitou`（已完成）

| 项 | 结果 |
| --- | --- |
| 结构 | `shared/{types.ts,archive.ts,timeDivider.ts,settings.ts,notes.ts,autoSave.ts,store.ts,ui.tsx,LanbitouApp.tsx,i18n/,components/}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/build.js,scripts/dev-host.js,src/__tests__/}`；删除旧 Vue / CodeMirror / marked / dompurify / vue-i18n / Vite / Vitest / Tailwind / preview 链 |
| 组件映射 | 编辑 = NSH `Editor`（`language="markdown"`、软换行、行号、字体族 / 字号）；预览 = NSH `TextView`（`markdown`、300ms 防抖、无 HTML 注入）；设置 / 确认框 = `nsh/base` Dialog + Select + NumberInput + Slider + Switch；剪贴板仍走后端 `lanbitou.clipboard-read/write` |
| 状态 | signal store（`shared/store.ts`）+ 框架无关 `AutoSaveController`（实时防抖 / 失焦 / 手动、串行保存链、失败保留待保存内容）；工作上下文 300ms 防抖 + 卸载 flush；工作上下文 / 分隔符 / 设置 / 列表纯函数在 `shared/` |
| 宿主能力 | `nsh.json` `capabilities.host = ["app.invoke","app.backResult","route"]`；返回键消费顺序：删除确认 → 归档确认 → 设置 → 归档只读面 → 交平台；`mod+s` / `mod+n` / `mod+shift+t` 快捷键 |
| 验证 | `nsh check` 通过；`nsh test` **22 passed**（纯逻辑 15 + 无头界面 7）；`pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / wasm / `wasmHash`）；`cargo test --offline` **34 passed**；`run-apps.mjs --only=apps/lanbitou` 通过；`app-info.mjs --app lanbitou` 正常 |
| 文档 | 新增 `apps/lanbitou/{DESIGN.md,README.md}`、CHANGELOG `[Unreleased]` 记录；`docs/CODE-MAP.md` 补行、`docs/FRONTEND.md` §1 / §7 更新 |
| 待补验 | 真实宿主窗口截图与明暗视觉核对（仅无头验证）；`docs/verification/` 旧 Tauri DOM 验证路径待收口阶段重写 |

### 后续接手提示（M3–M6）

- 模板：`apps/latency-bench/shared`（最小直连）与 `apps/lanbitou/shared`（store + `AutoSaveController` + `Editor`/`TextView`/`Dialog`/`Select`/`Slider`/`NumberInput` 用法）可直接复用；构建 / 测试 / `dev-host` 脚本与 `plugin.json` / `nsh.json` / `theme.json` 结构同构。
- M0 findings（`docs/plans/2026-12-19-nsh-apps-migration-findings.md`）已给出 `TextView` / `Editor` / `Terminal` / `List` / 宿主权限 / A2 / A3 / A8 / A9 等探针结论，动手前先读。
- `news` / `ai-chatbox` / `file-transfer` / `bedcode` 的旧 Vue 源与 Rust 后端均保持原样未触碰；双端共享 Rust crate 依赖已由 M0 切到 `=0.0.5`。

### M3 `news`（已完成，2026-12-20）

| 项 | 结果 |
| --- | --- |
| 结构 | `shared/{store.ts,NewsApp.tsx,ui.tsx,types.ts,format.ts,errors.ts,validation.ts,lifecycle.ts,scroll.ts,swipe.ts,i18n/,components/{FeedPane,HotPane,DetailPane,SettingsPane,forms}}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/{build.js,dev-host.js},src/__tests__/}` + `mobile/{App.tsx,nsh.json,theme.json,scripts/build.js,src/__tests__/}`；删除旧 Vue / Vite / Vitest / preview / devMock / 旧 SDK / `@tauri-apps/api` 链与旧 `scripts/sdk-componentize.mjs` |
| Host 适配 | `plugin.json` 去 `main`、补 `ui` 与 `contributes.uiEvents = ["plugin:news:refreshed"]`，移动端移除 `contributes.routes`；`nsh.json` 声明 `app.invoke` / `app.backResult` / `route` / `host.clipboard_write` / `host.open_external_url` / `host.save_file` / `host.plugin_list_loaded`；`onPluginEvent` 消费刷新事件；复制「`news.copy-link` → `host.clipboard_write` → 可选中链接浮层」，外链 `host.open_external_url`，导出下载 `host.save_file` |
| UI / 功能 | 今日（圈子 chips）/ 热榜 / 收藏三段 + 详情二级面（摘要 / 阅读切换、收藏 / 已读 / 复制 / 外链）；设置主面内自绘六页签（源 / 圈子 / AI 摘要 / 抓取记录 / 数据 / 关于），源 / 圈子 / 凭据弹层表单与校验、配额与刷新间隔保存、阅读清理、导出 JSON 复制 / 下载、自启只读展示；移动端 44pt 级触控与阅读入口隐藏 |
| A7 / A8 | A7：设置改主面内自绘 + `reportRoute('/settings')`，返回键逐层消费；A8：「原文」快照入口显性禁用（`news.reader.snapshot.unavailable`），不调用 `news.capture-page` |
| 验证 | 桌面 `nsh check` 通过、`nsh test` **16 passed**、`pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / wasm / `wasmHash`）；移动 `nsh check` 通过、`nsh test` **11 passed**、`pnpm run build` 通过（同一份 wasm 摘要）；`cargo test --offline --manifest-path apps/news/rust/plugin/Cargo.toml` **29 passed**；`run-apps.mjs --only=apps/news` 通过；`app-info.mjs --app news` 正常 |
| 文档 | 新增 `apps/news/DESIGN.md`；更新 `apps/news/README.md` / `CHANGELOG.md`；`docs/CODE-MAP.md` 与 `docs/FRONTEND.md` §1 / §7 更新 |
| 待补验 | 真实宿主窗口截图与明暗视觉核对；真实宿主 `plugin:news:refreshed` 端到端；移动真机验收（A6 Android 嵌套 `AppView` 平台前置）；旧 Tauri E2E 路径待 M7 收口重写 |

### M4 `ai-chatbox`（已完成，2026-12-20）

| 项 | 结果 |
| --- | --- |
| 结构 | `shared/{types.ts,config.ts,errors.ts,format.ts,lifecycle.ts,providerAvatar.ts,store.ts,ui.tsx,AiChatApp.tsx,i18n/,adapters/,components/,__tests__/fakeHost.ts}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/{build.js,dev-host.js},src/__tests__/}` + `mobile/{App.tsx,nsh.json,theme.json,scripts/build.js,src/__tests__/}`；删除旧 Vue / Vite / Vitest / Tailwind / `vue-i18n` / `marked` / `dompurify` / `highlight.js` / `shiki` / preview / devMock / 旧 SDK / 旧 `entry.ts`/`index.ts`/`appContext.ts` 链 |
| 契约 | `plugin.json` 去 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }` 与 `contributes.uiEvents = ["ai-chatbox:stream:*"]`，业务 `commands` 保留；`nsh.json` `capabilities.host`（双端 `app.invoke` / `app.storage.get/set` / `app.backResult` / `route` / `host.clipboard_write`，桌面另 `app.update.check`），桌面补 `clipboard:write` / `updates:check` 权限、移动补 `clipboard:write` |
| 流式 / 状态 | signal store 承接配置、会话、消息、流式、限流退避与生命周期；按 `streamId` 动态订阅 `ai-chatbox:stream:<id>`（`{chunk}` / `{done}` / `{error}`），`SseBuffer` 跨 chunk 切包 + 四方言适配；rAF 批量写回，终态同步 flush 后落盘（含 reasoning / usage）；429/503/529 指数退避重试与终止；`setActive(false)` 停止在途生成，`dispose` 释放订阅 / 定时器 / rAF |
| UI / A12 | 桌面可折叠会话侧栏 + 消息流 + 输入区；移动顶栏 + 抽屉会话列表 + 44pt 触控 + `safeArea()`；设置页主面内自绘（供应商摘要 → 模板选择 → 表单 / 应用设置）；Markdown 改 NSH `TextView`（`preserveLineBreaks`、`options.streaming` + `streamingCaret`、`codeBlockActions=[{id:"copy"}]`），代码字号 / 行距经 `styles.codeBlockCode` 生效；固定 token 色板替代旧 `codeTheme` 具名主题下拉并显式说明（不提供失效选项）；思考过程按行纯文本折叠，流式默认展开；路由自报 `/`、`/settings`、`/settings/templates`、`/settings/add`、`/settings/provider/<id>`；返回键逐层消费（确认框 → 移动抽屉 → 配置页 → 交平台）；复制经 `host.clipboard_write`，失败 toast |
| 验证 | 桌面 `nsh check` 通过、`nsh test` **23 passed**（纯逻辑 13 + 界面 10）、`pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / wasm / `wasmHash`）；移动 `nsh check` 通过、`nsh test` **16 passed**（纯逻辑 13 + 界面 3）、`pnpm run build` 通过（同一 `rustLibrary`、独立 wasm 摘要）；`cargo test --offline` 桌面 **15 passed** / 移动 **17 passed**；`run-apps.mjs --only=apps/ai-chatbox`、`app-info.mjs --app ai-chatbox` 正常 |
| 文档 | 新增 `apps/ai-chatbox/DESIGN.md`；重写 `README.md`；`CHANGELOG.md` 增 `[Unreleased]`；`docs/CODE-MAP.md` / `docs/FRONTEND.md` 同步状态与构建链 |
| 待补验 | 真实宿主窗口截图与明暗视觉核对；真实宿主 `ai-chatbox:stream:*` 经 HttpEventSink → AppView 的端到端（仅假宿主事件）；真实供应商网络流；移动真机验收（A6 Android 嵌套 `AppView` 平台前置）；旧 Tauri E2E 路径待 M7 收口重写 |

### M5 `file-transfer`（已完成，2026-12-20）

| 项 | 结果 |
| --- | --- |
| 结构 | 新增 `shared/{types.ts,deviceState.ts,mappers.ts,format.ts,taskReason.ts,errors.ts,pairingLink.ts,qr.ts,store.ts,ui.tsx,FileTransferApp.tsx,i18n/,components/{DevicesPanel,BrowsePanel,TaskQueuePanel,SettingsPanel,Dialogs}.tsx}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/{build.js,dev-host.js},src/__tests__/}` + `mobile/{App.tsx,nsh.json,theme.json,scripts/build.js,src/__tests__/}`；删除旧 Vue / Vite / Vitest / Tailwind / reka-ui / vue-sonner / vue-i18n / qrcode / html5-qrcode / preview / entry / appContext / devMock / 旧 SDK 链 |
| 契约 | `plugin.json` 去 `main`，补 `ui` 与 12 个 `contributes.uiEvents`（tasks / batches / receiving / history / queued-pulls / peer-cancelled / toast / mdns-found / mdns-lost / relay-devices / consent-requested / connection-changed），业务 38 / 36 命令与 assistantTools 保留；移动移除 `contributes.settings` / `contributes.routes`；桌面补 `clipboard:write` / `updates:check`，移动补 `clipboard:write`；`nsh.json` 双端 `app.invoke` / `app.backResult` / `route` / `host.clipboard_write`，桌面另 `app.update.check` |
| 功能 | 发现与连接（mDNS / 中继 / 连接变化、多地址拨号、快照恢复与 TTL）、共享目录浏览 / 勾选拉取、发送（选文件 → 中继提示 → 入队）、任务队列（暂停 / 恢复 / 重试 / 取消 / 全部恢复 / 排队下载 / 历史清空确认）、接收批弹窗与同意倒计时、可信对端撤销、设置（目录 / 下载目录 / 策略 / 超时 / 并发 / 中继阈值 / 加密只读）、我的设备与穿透配置只读 + 桌面二维码 Canvas 分享与双端粘贴导入、桌面更新检查 |
| A 项处理 | A1 经 `onPluginEvent` 订阅并 cleanup；A3 通知能力不可用 → 应用内批弹窗 / 接收 toast（不伪造）；A5 / H4 移动扫码显式不可用 + 粘贴导入；A7 设置主面内自绘 + `reportRoute`；A10 剪贴板走 `host.clipboard_write`；A12 二维码纯 TS 矩阵 + `Canvas`；A14 无长命令 |
| 验证 | 双端 `nsh check` 通过；桌面 `nsh test` **10 passed**（逻辑 8 + 界面 2）、移动 **9 passed**（逻辑 8 + 界面 1）；双端 `pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_file_transfer.wasm` / `wasmHash` 同一 `192e6884…`）；`cargo test --offline` core **105 passed**、plugin **140 passed**；`run-apps.mjs --only=apps/file-transfer` 通过；`app-info.mjs --app file-transfer` 正常 |
| 文档 | 新增 `apps/file-transfer/DESIGN.md`；重写 `README.md`；`CHANGELOG.md` 增 `[Unreleased]`；`docs/CODE-MAP.md` / `docs/FRONTEND.md` 同步 |
| 待补验 | 真实宿主窗口截图与明暗视觉核对；真实宿主插件事件端到端（目前无头用假宿主事件）；Android 真机验收（A6 / H7）；旧 Tauri E2E 路径待 M7 收口重写 |

### M6 `bedcode`（分片迁移中：切片 1–7 已完成、移动共享页面同构，2026-12-20）

| 项 | 结果 |
| --- | --- |
| 结构 | 新增 `shared/{types.ts,store.ts,ui.tsx,AppShell.tsx,i18n/,pairing/,pages/,agents/,projects/,terminal/,tasks/,__tests__/fakeHost.ts}` + `desktop/{App.tsx,nsh.json,theme.json,scripts/{build.js,dev-host.js},tests/}` + `mobile/{App.tsx,nsh.json,theme.json,scripts/build.js,tests/}`；旧 Vue 源码暂留作后续切片迁移输入（收口阶段删除） |
| 契约 | `plugin.json` 去 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }` 与 `contributes.uiEvents`（`session:output-available` / `session:mode-changed` / `task:*` / `device:*` / `peer:*` / `plugin:bedcode:*`），业务 `commands` / `wsEndpoints` / `lifecycle` / `provides` / `assistantTools` 保留；权限新增并排序 `clipboard:write` / `updates:check`（Rust manifest 测试同步）；`nsh.json` 双端 `capabilities.host` 覆盖命令 / 存储 / 返回键 / 路由 / 更新 / 链路加密 / 剪贴板 / 外链 / 保存 / 宿主设置，移动另 `apps.*` |
| 切片 1 | NSH 工作台外壳：桌面六项导航（可折叠侧栏 + 服务状态）与移动四项底部导航；路由表（静态 + 项目 / 编排 / 终端动态段 + not-found）、返回键逐层消费、locale / 主题跟随、Toast、`shared/ui` 基础组件；设置页基础面（外观固定色板说明 / 链路加密强制 / 版本更新）与服务器诊断页 |
| 切片 2 | 设备配对：配对码生成 / 状态 / 取消 + 倒计时、已配对设备在线 / 离线（`device:*` 事件）、网络信息与网卡选择、连接历史按日分组 / 清空；QR 二维码展示与扫码登记为待补项（页面显式说明） |
| 切片 3 | Agent 管理六分区：概览（环境 / Node 引导 / CLI 卡片）、安装与更新（测速 / 换源 / 输出控制台）、Skills（扫描 / 编辑 / 分发 / 删除 / 导入 / GitHub / 搜索）、供应商（预设 CRUD / 模型查询 / 多目标应用 / 桥接冲突确认）、使用统计（NSH `Plot` 趋势 / 排行 / 清空）、会话日志（分页 / 详情 / 来源 / 恢复）；备份 / 还原与启动会话弹窗 |
| 切片 4 | 项目 / 运行 / 文件：项目列表与新建立 / 重命名 / 移除、工作台运行启停、文件树懒加载、只读 `Editor` 代码查看（语言识别表）、Markdown `TextView` 预览、Git 提交列表；2 MB / 二进制由后端显性校验 |
| 切片 5 | 终端核心：NSH `Terminal`、`scrollback=10000`、`session.output.pull/ack`（快 50ms / 空闲 250ms、4×16 KiB、ack 64 KiB / 250ms）、`truncated` 清屏重锚、UTF-8 边界解码、resize 同步与 `needsConfirmation` 二次确认、`session:output-available` 仅加速；主题 / 字间距 / web-links 显性收敛 |
| 切片 6 | 任务队列 / 定时任务 / 历史：按运行维度的队列增删改查 / 排序 / 清空 / 自动执行 / 自动应答、任务历史、定时任务创建 / 删除 / 重置；系统通知与语音输入显式不可用（不伪造） |
| 切片 7 | 独立终端窗口受 A2 阻塞：终端以主面内页面承载，项目工作台入口进入主面终端页，不伪造独立窗口 |
| 切片 8 | 移动端共享页面同构：外壳 / 设置 / 配对 / Agent / 项目与文件 / 终端 / 任务双端共用；Android 真机验收受 H7 阻塞，不以无头冒充真机 |
| 验证 | 双端 `nsh check` 通过、`nsh test tests/index.test.ts` 各 **47 passed**、`pnpm run build` 通过（`bundle.js` / `plugin.json` / `icon.svg` / `bedcode_plugin_terminal_session.wasm` / `wasmHash`）；桌面 `cargo test --offline` **1468 passed / 1 ignored**、移动 **81 passed**；`run-apps.mjs --only=apps/bedcode` 通过；`app-info.mjs --app bedcode` 正常 |
| 文档 | 新增 `apps/bedcode/DESIGN.md`；README / CHANGELOG 更新 NSH 迁移状态；`docs/CODE-MAP.md` / `docs/FRONTEND.md` 同步入口形态与分片状态 |
| 待续 | QR 展示与扫码（H4）；真实宿主窗口目验（H-01 / H-02 / H-05）；系统通知与语音 `audio:capture` 接入；Android 真机（H7）；旧 Vue 源码与依赖链收口清理 |

