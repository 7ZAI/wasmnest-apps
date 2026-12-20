# NSH 服务层迁移实施记录（M0–M5）

> 对应计划：`docs/plans/2026-12-19-nsh-services-migration.md`
> 日期：2026-12-19
> 结论：M0、M1（`net-config` 双端）、M2（`vision` 双端）、M3（`speech` 双端）已落地并通过自动化验证；平台仓随后补全 H1 插件 → UI 事件通道（`contributes.uiEvents` / `AppEvent::PluginEvent`）与 H5 `host.clipboard_write` / `host.save_file`、双端音频引擎 / picker 装配，M4（`assistant` 双端）已在同日续实施完成并验证；M5 两条打包编排命令仍因运行环境对部分工作区文件的保护限制未取得输出（已用各端点 `nsh check` / `nsh test` / `pnpm run build` + `run-apps.mjs` / `app-info.mjs` 替代）。

## 1. M0 基础准备

| 项 | 结果 | 证据 |
| --- | --- | --- |
| `shared/nsh-sdk` 超时选项（H6） | 完成：`appInvoke(command, args, options?: HostCallOptions)` 透传 `{ timeout }`，新增 `onPluginEvent(topic, handler)` 订阅包装（topic 白名单由宿主决定） | `shared/nsh-sdk/index.ts`；`vision` 的 `recognize-submit` / `recognize-remote` 使用 `{ timeout: 120000 }` |
| Rust SDK 依赖切换 | 4 个服务（5 个 crate：net-config、vision desktop/mobile、speech desktop/mobile、assistant）全部从失效本地路径切到 `wasmnest-plugin-api(-mobile) = =0.0.5`，`Cargo.lock` 更新 | native 测试：net-config 35、vision 插件 20 / 移动 21、speech 插件 18 / 移动 46、assistant 72，全部 `cargo test --offline` 通过 |
| H1 插件 → UI 事件探针 | **未满足（平台缺口）**：`../wasmnest/wasmnest-desktop/crates/host-core/src/channel.rs` 的 `AppEvent` 仅 6 种（`setRoute` / `setActive` / `locale` / `theme` / `overlayState` / `backRequest`），无插件事件推送到 `AppView` 通路；TSX 无 `@tauri-apps/api/event` | 阻塞 `assistant` 流式对话 / `voice:state`；未用假流或轮询冒充 |
| H3 移动音频采集探针 | **未满足（平台缺口）**：`wasmnest-plugin-api-mobile 0.0.5` 的 `host` 模块无 `HostAudio`（只有 desktop `wasmnest-plugin-api` 暴露 audio）；移动 NSH 宿主未提供插件音频采集原语 | `speech` 移动页内测试录音与 `assistant` 移动语音输入显式标注「当前平台不支持」，不伪造可用 |
| H10 assistant bundle 探针 | **未执行（随 M4 阻塞）**：`assistant` 共享层依赖 Vue 组件、`@earendil-works/pi-agent-core` / `pi-ai` 等 npm 包（NSH TSX 只允许标准模块与相对导入），需先做纯 TS 抽离与最小 bundle 探针 | 见 M4 缺口 |

## 2. 已完成服务（M1–M3）

| 服务 | 端 | `nsh check` | `nsh test` | `pnpm run build` | Rust native | 文档 |
| --- | --- | --- | --- | --- | --- | --- |
| `net-config` | desktop | 通过 | 37 项通过 | 通过（bundle.js + wasm） | 35 项通过 | README / DESIGN / CHANGELOG / docs 表更新 |
| `net-config` | mobile | 通过 | 17 项通过 | 通过（共享 desktop crate wasm） | 同上 | 同上 |
| `vision` | desktop | 通过 | 27 项通过 | 通过 | 插件 20 项通过 | README / DESIGN / CHANGELOG / docs 表更新 |
| `vision` | mobile | 通过 | 27 项通过 | 通过 | 移动 21 项通过 | 同上 |
| `speech` | desktop | 通过 | 28 项通过 | 通过 | 插件 18 项通过 | README / DESIGN / CHANGELOG / docs 表更新 |
| `speech` | mobile | 通过 | 25 项通过 | 通过 | 移动 46 项通过 | 同上 |

共性落地：

- 各服务 `shared/` 双端共享 TSX 界面、signal store、纯逻辑、i18n 与自有 `ui` 层；`desktop/App.tsx` / `mobile/App.tsx` + `nsh.json` + `theme.json`；`plugin.json` 移除 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`；旧 Vue/Vite/Vitest/preview 前端链删除。
- 所有宿主调用经 `shared/nsh-sdk` 的 `HostBridge`；未使用 DOM / 浏览器 API；错误经 `describeHostError` / 稳定分类展示；locale 跟随宿主事件；后台 `setActive(false)` 暂停轮询（`speech` 桌面采集与任务轮询）。
- 仓库编排已验证：`node scripts/run-apps.mjs test:run --only=servers/{net-config,vision,speech}` 双端全绿；`node scripts/ci/app-info.mjs --app <slug>` 正常解析双端清单。
- 未完整执行：`node scripts/package-plugins.mjs --list`、`node scripts/package-plugins.mjs --target desktop --only ...`、`node scripts/ci/build-app.mjs --app ... --end desktop` 在当前运行环境被运行时保护策略中止，未取得输出；已用各端自有 `pnpm run build` 产物 + `app-info.mjs` + `run-apps.mjs` 覆盖构建链验证，建议在普通终端补跑这三条编排命令。

## 3. 宿主能力缺口与决策（H1–H10 落地状态）

| 编号 | 状态 / 采用方案 | 影响与说明 |
| --- | --- | --- |
| H1 | **已补齐（平台仓工作树）** | `AppEvent::PluginEvent` + host-core `plugin_events.rs`（`contributes.uiEvents` 闭合白名单 / 64 KiB / 120 条每秒限流 / 按 appId 投递）与 `sdk/index.ts` `onPluginEvent`；`assistant` 声明白名单并经 `HostBridge.onPluginEvent` 消费（详见 §6）。 |
| H2 | **已实现（按计划）**：`vision.pick-image` 后端命令（`platform_pick_files` + `fs_stat` / `fs_read`，MIME 与 8 MiB 门禁，`plugin.json` 增 `fs:pick` / `fs:read`） | 已知平台限制：SDK 0.0.5 `HostFs::fs_read` 只返回 UTF-8 文本，真实宿主二进制图片会落 `image-read-failed`；`platform_picker` 未装配时返回 `pick-unavailable`；界面显性提示（见 vision README）。 |
| H3 | **仍缺**：移动宿主无插件音频采集原语 | `speech` 移动页内测试录音显式不支持；`assistant` 移动语音输入未迁移。 |
| H4 | **仍缺**：NSH 宿主无相机 / 二维码能力 | `net-config` / `speech` 移动扫码入口显式标注暂不可用；保留文本 / 分享链接粘贴导入（`net-config` 支持粘贴 `wasmnest://relay-config/` 分享链接，`speech` 支持粘贴 `wasmnest://speech-remote/v2/` 链接）。 |
| H5 | **已部分解决**：桌面复制走 NSH 原生 `Clipboard`（`nsh.json` 声明 `capabilities.clipboard`，失败可见）；「下载 compose」无保存文件能力 → 按钮保留并显性报失败 | 不显示成功假象。 |
| H6 | **已完成**：`appInvoke(options.timeout)`；`vision` 长耗时识别传 120s | 后续 `assistant` 可复用。 |
| H7 | **仍缺**：Android 嵌套 `AppView` 平台前置 | 移动端点仅完成 `nsh check` / `nsh test` / 构建；真机验收标记平台前置阻塞，不把无头当通过。 |
| H8 | **已完成**：`speech/shared/qr.ts` 纯 TS byte 模式 / 纠错 M QR 矩阵编码 + NSH `Canvas` 绘制；与 MIT `qrcode` 库三组载荷逐位一致；保留 60 秒销毁 / 确认 / 关闭 | 真实手机扫码未验证，列为待补验。 |
| H9 | **已完成**：迁移服务删除 `preview/` 与旧 `mountPreview`；服务型应用不产多任务卡 | — |
| H10 | **未执行**：`assistant` 的 Vue / `pi-agent-core` / `pi-ai` / Markdown 依赖需先脱离 npm 与 DOM 才能做最小 bundle 探针 | 随 M4 一起作为阻塞项记录。 |

## 4. M4 `assistant`（未迁移，阻塞说明）

- **阻塞原因**：主链路（对话流式、工具确认、语音状态）依赖 H1 插件→UI 事件通道；平台 `AppEvent` 当前无此项，按计划「H1 未就绪前不得用假流或静默轮询冒充」不实施迁移。
- **已做**：Rust SDK 依赖切到 `wasmnest-plugin-api = 0.0.5`，`cargo test --offline` 72 项通过；`Cargo.lock` 更新。
- **未做**：设置面板、对话与会话、记忆/审计/工具运行时、贡献面（`globalEntries` / `globalOverlay` / `settingsPanel`）、附件/语音/分享、Markdown 渲染、清理与无头测试。现有 Vue/Vite/WebView 实现保持原样，未改动行为。
- **后续前置**：H1 事件通道接口与宿主实现、H10 最小 bundle 冒烟、H3 移动音频、H4 移动扫码。

## 5. 未执行 / 待补验项

1. 真实宿主窗口截图与明暗两套视觉逐项核对（所有迁移服务均只做无头行为验证）。
2. 真实手机扫描 `speech` 分享二维码（H8 矩阵与 Canvas 绘制已实现，未真机扫码）。
3. `vision` 真实宿主选图：受 H2/SDK `fs_read` 限制，需平台补二进制读取或改用 NSH `Picker` 方案后再验收。
4. 移动端真机验收：受 H7（Android 嵌套 AppView）阻塞。
5. 仓级打包编排三条命令（`package-plugins --list` / `--target`、`ci/build-app.mjs`）因运行环境对部分工作区文件的保护策略未能执行，待普通终端补跑。

## 6. 续实施记录（2026-12-19 · M4 `assistant` 双端 + M5 收口复核）

### 6.1 M4 `assistant` 落地内容

- **界面**：双端入口改为 `desktop/App.tsx` / `mobile/App.tsx`（`mount(AssistantApp)`）；`shared/AssistantApp.tsx` 按启动参数 `surface` 渲染主会话页（`ChatScreen`）、设置面板贡献面（`SettingsPanel`）、悬浮球（`OverlayBall`）；`shared/components/` 全部重写为 NSH TSX（MessageList 用 `TextView` 渲染 Markdown、Composer、ToolCards、ProviderSettings、ProviderSharePanel、ProviderImportPanel、MemoryView、AuditView、SettingsPanel、OverlayBall）；`shared/ui.tsx` 自有 UI 层（Button/Card/TextField/SelectField/Switch/SegmentedTabs/ConfirmDialog/ErrorNotice/Mascot 等）；`theme.json` 复用统一暖色语义 token。
- **共享核（H10）**：新增 `shared/agent/agent-loop.ts`（Agent 状态机 / 工具循环 / `beforeToolCall` / abort / 生命周期事件）、`event-stream.ts`（EventStream + AssistantMessageEventStream 含 durationMs）、`shared/pi/types.ts`（协议最小类型镜像）；`providers` / `stream-fn` / `session` / `tools` 改引本地类型；删除 `@earendil-works/pi-agent-core` / `pi-ai` / `qrcode` / `vue` / `vue-i18n` / `@tauri-apps/api` 等 npm 依赖与 Vite/Vitest/Tailwind/Preview 旧链。
- **事件与宿主适配**：`plugin.json.contributes.uiEvents = ["assistant:stream:*", "voice:state"]`；`shared/env.ts` 从 `HostBridge` 适配 `invoke` / `subscribe`（`onPluginEvent`）/ `apps.list|invoke|open`（`apps:control`）/ `nest.prefs`；`host.save_file` 用于主面导出；`nsh.json` `capabilities.host` 列出 `app.invoke`、`app.storage.get/set`、`app.backResult`、`route`、`apps.list/invoke/open`、`host.save_file`。设置面板 / 悬浮球只调用 `app.invoke` / storage（窄白名单测试断言）。
- **功能载体**：`shared/store.ts`（主会话 signal store：启动取数 / 会话 / 流式 / 工具确认 / 记忆注入 / 附件 / 语音 / 导出 / 清空）；`shared/settings-store.ts`（设置面板贡献面：供应商 + 通用设置 + 清空数据确认）；`shared/voice.ts`（100ms 实时文本拉取 + 300ms 结果轮询 + `voice:state`）；`shared/qr.ts`（纯 TS 矩阵）+ `Canvas`（60 秒倒计时销毁）；移动端 `ProviderImportPanel` 粘贴 `wasmnest://assistant-provider/v1/...` 导入并标注扫码暂不可用。
- **后端增量**：`assistant.vault-get-secret` 对缺失密钥槽返回 `{ key, value: null }`（NSH 错误信封只含 code，无法靠错误文案区分「未设置」与「读取失败」）；其余命令与数据口径不变。Rust SDK 依赖保持 `wasmnest-plugin-api = "=0.0.5"`，native 72 项通过。

### 6.2 验证结果（实跑）

| 端点 / 项 | 命令 | 结果 |
| --- | --- | --- |
| 桌面 | `nsh check` | 通过 |
| 桌面 | `nsh test` | **199 passed**（191 纯逻辑迁移 + 8 无头界面：启动取数与首次声明 / 流式增量 / 停止生成 / write 工具确认 / 记忆页确认与清空 / 设置抽屉新增供应商与导出与返回键 / 设置面板贡献面 / overlay 零调用 / 移动主面降级） |
| 桌面 | `pnpm run build` | 通过（`bundle.js` 333KB、`plugin.json`、`icon.svg`、`wasmnest_plugin_assistant.wasm`，wasmHash 已注入） |
| 移动 | `nsh check` / `nsh test` / `pnpm run build` | 通过 / **3 passed**（主面降级 + 粘贴导入 / 设置面板窄白名单 / overlay 零调用） / 通过 |
| Rust | `cargo test --offline --manifest-path servers/assistant/rust/plugin/Cargo.toml` | **72 passed** |
| 仓级 | `node scripts/run-apps.mjs test:run --only=servers/assistant` | 双端全绿 |
| 仓级 | `node scripts/ci/app-info.mjs --app assistant` | 正常解析双端清单 |
| 仓级 | `package-plugins.mjs --list` / `ci/build-app.mjs --app assistant --end desktop` | **仍未执行**：再次被运行环境 `CHAT_REFERENCE_PROTECTED` 保护策略中止（未产生输出），待普通终端补跑 |

### 6.3 H1–H10 最新状态（仅列变化/新增）

- **H1**：平台已提供（`contributes.uiEvents` / `PluginEvent` / `onPluginEvent`，payload/限流/按 appId 投递有宿主单测）；`assistant` 已接入并有 8 项无头界面测试用假宿主事件驱动流式 / 停止 / 工具确认 / 返回键；真实宿主窗口端到端待补验。
- **H2**：平台已装配 `HostPortsPlatformPicker` 与 `host-fs-desktop`；`HostFs::fs_read` 文本限制仍在（vision 选图待平台补二进制读取或 NSH Picker）。
- **H3**：双端 `host-real` 已装配音频引擎（host 侧原语具备）；`speech` 移动插件与 `assistant` 移动端均未声明/接入 `audio:capture` 与宿主定时器，本版移动端语音显式不渲染入口。
- **H4**：仍缺（NSH 宿主无相机 / 扫码能力）；`assistant` 移动端保留粘贴导入并显式标注扫码不可用；`net-config` / `speech` 既有降级不变。
- **H5**：平台 `host.call` 已新增 `host.clipboard_write`（≤1 MiB）与 `host.save_file`（≤8 MiB，原生保存对话框；Android 显式 Unavailable）；`assistant` 主面设置抽屉已接入 `host.save_file` 导出（取消/失败可见）；设置面板贡献面无 `host.*` 白名单，不提供导出（界面明示）。
- **新增平台缺口（记录待平台评估）**：
  1. **悬浮球贡献面无「打开主面」通道**：宿主把 `surface: overlay` 装在 52pt 球体槽位并管理位置/拖拽，贡献面仅 `app.invoke` / storage，没有 `route` / `apps.open` / 打开主面的宿主调用；`assistant` 悬浮球仅渲染球体视觉（不伪造点击）。
  2. **`apps.list` 不回传目标应用 `assistantTools`**：`PluginInfo.contributes` 只解析 globalEntries / globalOverlay / settingsPanel / monitorPanels / uiEvents；`app.invoke.*` 工具目录当前为空（`app.list` / `app.open` / `monitor.snapshot` 可用）；`shared/env.ts` 已预留读取 `contributes.assistantTools` 的映射，宿主补齐后自动生效。
  3. **宿主错误信封不含插件错误文案**：`HostError::envelope()` 只保留 `code` / `request_id` / `params`，前端只能显示 `host.conflict` 等 code；已用 `vault-get-secret` 返回 `value:null` 规避密钥缺失路径，其余命令的细粒度错误提示受平台限制。

### 6.4 待补验（更新第 5 节）

1. 真实宿主窗口截图与明暗两套视觉核对（assistant 与其余服务均仅无头验证）。
2. 真实宿主 H1 事件通道端到端（`assistant:stream:*` / `voice:state` 经真实 HttpEventSink → AppView → TSX）。
3. 真实手机扫描 `speech` / `assistant` 分享二维码（纯 TS 矩阵 + Canvas 已实现并单测）。
4. 移动端真机验收：受 H7（Android 嵌套 AppView）阻塞；移动语音（H3）与扫码（H4）仍为显式缺口。
5. 仓级打包编排三条命令（`package-plugins --list` / `--target`、`ci/build-app.mjs`）在普通终端补跑。
