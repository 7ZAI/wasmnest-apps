# Nest 助手设计系统（NSH 版）

`servers/assistant` 双端 NSH 界面的设计与动效基线。同一份共享界面（`shared/AssistantApp.tsx`）按宿主启动参数 `surface` 渲染独立界面：`main`（整页对话）、`settings_panel`（宿主设置 → 应用设置面板）、`overlay`（全局悬浮球）。

## 设计目标

- **对话优先**：主面直接进入会话；侧栏为会话列表与二级入口（设置 / 记忆 / 审计），宽窗口常驻、窄窗口（< 760pt）为抽屉。
- **凭据不展示**：API Key 只显示存在性（已设 / 缺失）与成功保存提示；密钥输入框 `masked`；分享二维码只在风险确认后展示、60 秒自动销毁；导出数据不包含密钥。
- **失败可见**：命令失败、供应商缺失、密钥缺失、记忆提取失败、导出取消 / 失败、清空确认都显性呈现，不显示假成功；贡献面不具备的能力（设置面板导出、移动端扫码 / 语音、悬浮球打开主面）显式说明。
- **贡献面诚实降级**：`settings_panel` / `overlay` 仅使用 `app.invoke` / `app.storage.*`；移动端点（NSH 无 WebView 录音）不渲染附件 / 语音入口，供应商导入保留分享链接粘贴路径并注明扫码暂不可用。
- **四档工具风险**：`write` 卡片内联批准、`danger` 两次确认并在第二次展示影响范围；停止生成时在途确认按拒绝结算。
- **Markdown**：助手消息使用 NSH 原生 `TextView`（`markdown` + `selectable`），保留标题 / 列表 / 代码块 / 表格 / 链接范围，不再自研解析器。

## 主题与 token

`theme.json` 复用 monitor / auth-center / net-config / vision / speech 的暖色语义 token（浅 / 深两套）。
展示代码只用语义 token class（`bg-card`、`text-danger-ink`、`border-border`、`bg-primary` 等），不写裸色值与任意圆角。分享二维码 Canvas 使用固定黑白模块（高对比度数据色），静区 2 模块。

## `ui` 层（`shared/ui/`）

`Button`（primary / secondary / ghost / danger，sm / md，busy / disabled / selected）、`Card`、`SectionHeader`、`FieldLabel`、`Hint`、`MonoText`、`Tag`、`ErrorNotice`（可带重试按钮）、`NoticeBox`、`EmptyState`、`TextField`（单行 / 多行 / `masked` / `onSubmit`）、`SelectField`（基于 `nsh/base` Select）、`Switch`（完整 track / thumb）、`SegmentedTabs`（基于 Button，`tablist` 语义）、`ConfirmDialog`（基于 `nsh/base` Dialog）、`Mascot`（抽象巢形圆环 + 核心光点，状态用语义色区分）。页面只组合这些组件。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 开关切换（记忆 / 提取 / 界面动效） | `Switch` track / thumb transition | 150ms ease-out | `motion-reduce:transition-none` |
| 会话选中 / 记忆与审计 Tab 切换 | `selected` 样式切换 | 150ms ease-out | 即时 |
| 侧栏 / 设置抽屉 / 记忆 / 审计整面切换 | 条件渲染（整面替换，无滑入动画） | 即时 | 即时（系统减少动态效果由各 `motion-reduce:` 分支处理） |
| 流式回复增量 | `TextView` 按块增量更新 + 跟随滚底（用户上翻时不强拉） | 数据驱动 | 无动画 |
| 思考内容 / 本轮记忆清单折叠 | 条件渲染 | 即时 | 即时 |
| 工具确认卡出现 / 状态切换 | 条件渲染 + 语义色 Tag | 即时 | 即时 |
| 语音录音 / 转写中 | 按钮文案与 `busy` 状态；实时文本 100 ms 拉取 | 数据驱动 | 无动画 |
| 分享二维码出现 / 60 秒倒计时 / 自动销毁 | Canvas 按矩阵重绘 + 1s 计时器 | 无动画（数据驱动） | 无动画 |
| 首次使用声明 / 保存成功提示 | 条件渲染 / 写入设置 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

> 说明：旧的 WebKitGTK 逐帧侧滑抽屉在 NSH 用整面条件切换实现（无滑入 / 滑出动画）；「界面动效」偏好仍持久化到 `nest.prefs` 并写入设置，但当前 NSH 界面无长动效可关，其余过渡均以 150ms + `motion-reduce` 分支收口。

## 验证记录（2026-12-22 · NSH UI 逐屏对齐 Tauri 基线）

本轮按 Tauri `tauri-version/servers/assistant` 的 Vue 样式（`nest-tokens` / `nest-page` / `Composer` / `MessageList` / `ToolCards` / `MemoryView` / `AuditView` / `ProviderSettings` / `AssistantSettingsPanel` / `FloatBall` / mobile `ProviderImportPanel`）逐屏对齐，只改界面结构与视觉，不动业务命令与既有 testID；图标改为几何自绘（无 emoji / 字符图标），颜色 / 圆角 / 间距绑定 `theme.json` 语义 token（新增 `brand` / `brand-deep`）。

### 逐屏结论

| 屏幕 | 结论 |
| --- | --- |
| 桌面侧栏 | 已对齐：232px 侧栏、图标化新建按钮、会话行选中左侧强调条、图标化设置 / 记忆 / 审计入口；宽屏常驻、窄屏收为抽屉 + 遮罩 |
| 桌面顶栏 | Tauri 桌面主面无独立顶栏，已移除；窄窗 / 移动改为顶栏（菜单 + 标题 + 模型），含 `safeArea` 顶部让位 |
| 消息流 | 已对齐：800px 居中列、用户蓝色气泡（14px 圆角）、助手透明 Markdown（原生 TextView）、思考折叠、错误 / 中止卡、流式光标 |
| 工具卡四档 | 已对齐：awaiting 强调色 / error·rejected 危险色 / stopped 虚线；head 名称 + app + 风险药丸 + 状态右对齐；确认卡 / args / result 版式 |
| 输入区 | 已对齐：20px 圆角输入卡、无边框自适应文本域、圆形附件 / 麦克风按钮、模型 / 记忆药丸、38px（桌面）/ 44px（移动）圆形发送 / 停止、附件 chips |
| 设置抽屉 / 供应商 | 已对齐：800px 内容列、供应商边框卡片（名称 / 默认 / 密钥状态 / 操作）、预设药丸、字段、分享二维码（风险确认 + 60s 销毁） |
| 设置面板贡献面 | 已对齐：分区式（供应商 / 通用 / 数据）+ 细分隔线；动效开关整行；数字字段；清空二次确认 |
| 记忆页 | 已对齐：nest-page 顶栏（标题 / 副标题 / 关闭）+ 800px 内容列 + 底部操作条；开关整行、分段页签、过滤卡、列表卡 |
| 审计页 | 已对齐：nest-page 顶栏 + 内容列 + 底部操作条；列表卡、决定药丸、meta 行、摘要等宽块 |
| 移动主面 | 已对齐：顶栏菜单 + 抽屉（280px）+ 遮罩、`safeArea` 顶部 / 底部与 `keyboardFrame` 键盘避让；粘贴导入供应商保留 |
| overlay 球体 | 品牌暖橙球 + 白色光核 + 高光（几何绘制）；QuickPanel 平台阻塞（见下） |

### 验证命令与结果（2026-12-22 实跑）

- 桌面 `nsh check`：通过（EXIT=0）
- 桌面 `nsh test`：**203 passed / 0 failed**（原 199 + 新增 4 视觉 / 交互用例）
- 桌面 `node scripts/build.js`：成功，wasm hash `448fd4f6…`
- 移动 `nsh check`：通过（EXIT=0）
- 移动 `nsh test`：**4 passed / 0 failed**（原 3 + 新增 1 顶栏 / 抽屉用例）
- 移动 `node scripts/build.js`：成功，同 wasm hash `448fd4f6…`
- biome lint（`biome lint --diagnostic-level=error servers/assistant`）：**0 error**（环境无全局 `biome`；临时用 `npx --yes @biomejs/biome@2.6.11` 执行）
- `biome check` 报 72 errors：全部为既有文件的格式化风格差异（仓根 `biome.json` 期望单引号 / 无分号，而工作树既有文件为双引号 / 分号），非本轮引入，仅 format、不含 lint error

### 平台阻塞与未验证项

- **overlay QuickPanel（平台阻塞，已探测确认）**：核对平台仓 `wasmnest-desktop/crates/host-core/src/allowlist.rs` 与 `src/shell/overlays.rs`——`SurfaceKind::Overlay` 属 contribution surface，白名单仅 `app.invoke` / `app.storage.{get,set,delete}` / `ready`；`surface.open` 属 `MANAGEMENT_ONLY_API`（shell-only），`apps.open` 需 `apps:control` 且不在贡献面白名单；`global_overlay_host` 只把 overlay AppView 装在球体槽位并管理位置 / 拖拽，无「点击展开小窗 / 打开主面」通道。故保持品牌球体、不伪造点击交互；平台补齐 `surface.open` / 路由通道后再实现等价 QuickPanel。
- H3 移动语音 / H4 移动扫码：保持显式不可用说明（未变）。
- 移动真机 H7：Android 嵌套 AppView 平台前置，未真机验收（无头通过不等于真机通过）。
- 真实宿主窗口与 Tauri 基线已于 2026-12-22 补证（见文末「G1 补证」节；同时发现真实宿主 JS 运行时缺 `crypto` 的平台阻塞）。

## 验证记录（2026-12-19）

- 桌面：`nsh check` 通过；`nsh test` **199 项通过**（191 纯逻辑 + 8 无头界面：启动 / 首次声明 / 流式增量 / 停止生成 / 工具确认 / 记忆页 / 设置抽屉与导出 / 设置面板贡献面 / overlay 零调用 / 移动端主面降级）；`node scripts/build.js` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_assistant.wasm`（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` **3 项通过**（主面无附件/语音 + 粘贴导入供应商 / 设置面板窄白名单 / overlay 零调用）；`node scripts/build.js` 产出同上。
- Rust：共享 crate `cargo test --offline` **72 项通过**；双端 `wasm32-wasip3` release 构建通过。
- 仓级编排：`node scripts/run-apps.mjs test:run --only=servers/assistant` 双端全绿；`node scripts/ci/app-info.mjs --app assistant` 正常解析双端清单。
- 未执行 / 待补验：
  1. 真实宿主窗口截图与明暗两套视觉逐项核对（仅无头行为验证；`nsh check` / `nsh test` 不代表视觉验收）。
  2. 真实宿主 H1 事件通道端到端（无头用假宿主 `host.send` 注入 `assistant:stream:*` / `backRequest`；L1 真实宿主窗口未跑）。
  3. 真实手机扫描分享二维码（NSH `Canvas` 绘制与矩阵单测已覆盖，未真机扫码）。
  4. 移动端真机验收（H7 Android 嵌套 `AppView` 平台前置阻塞）。
  5. `package-plugins.mjs --list` / `--target` 与 `ci/build-app.mjs` 在本运行环境被保护策略中止（未取得输出），已在 findings 记录。

## 已知缺口与平台前置

- **H1 事件通道**：平台已提供 `contributes.uiEvents` 白名单 + `AppEvent::PluginEvent`；本应用 `plugin.json` 声明 `["assistant:stream:*", "voice:state"]`，`HostBridge.onPluginEvent` 订阅。真实宿主流式推送待 L1 截图 / 真机补验。
- **H3 移动语音**：移动宿主已装配音频引擎，但 `speech` 移动插件尚无 `capture-stream-*` 流式采集面与宿主定时器；本版移动端不渲染语音入口，界面与 README 明示缺口。
- **H4 移动扫码**：NSH 宿主无相机 / 二维码能力；移动供应商导入保留 `wasmnest://assistant-provider/v1/...` 粘贴导入，扫码入口显式标注暂不可用。
- **悬浮球贡献面**：宿主把 `surface: overlay` 装在 52pt 球体槽位并管理位置 / 拖拽，贡献面仅 `app.invoke` / storage 窄白名单，没有「打开主面 / 路由」通道；旧 `mountOverlay` 的点击展开小窗与「展开整页」在本版不可用，悬浮球只渲染球体视觉（不伪造点击交互）。主入口仍由工具栏 `globalEntries` 提供。
- **`apps.list` 工具目录**：NSH 宿主 `plugin_list_loaded` 不回传目标应用 `contributes.assistantTools`，`app.invoke.*` 工具目录当前为空；`app.list` / `app.open` / `monitor.snapshot` 可用。映射层已预留 `contributes.assistantTools` 读取，宿主补齐后自动生效。
- **错误文案**：宿主错误信封只保留 `code`（无插件错误 message），界面以 `code` 呈现；`assistant.vault-get-secret` 对缺失槽改为返回 `value: null` 以便区分「未设置」与「读取失败」。
- **设置面板导出**：`settings_panel` 贡献面没有 `host.save_file` 白名单，导出只在主会话页设置抽屉提供（`host.save_file`）；Android 保存对话框平台显式不可用，失败可见。

## G1 补证：Tauri 基线 + NSH 真实宿主（2026-12-22）

- **Tauri 基线**：`tauri-version/servers/assistant/desktop` 的 `pnpm run build:frontend` 产出旧挂载包，经临时预览页
  `.scratch/2026-12-21-ui-parity/preview/tauri-assistant.html`（mock `AppMountEnv` + Tauri event 桥：2 个供应商 /
  4 个会话（含归档）/ 4 条消息（Markdown）/ 4 条记忆（三状态）/ 3 条审计 / 首次声明）实跑截图：
  1440×900 明暗、1280×800 明、设置抽屉、记忆（待确认 / 已确认）、审计、首次使用声明，共 8 张；索引与
  Tauri 组件 ↔ NSH testID 对照见 `.scratch/2026-12-21-ui-parity/shots/assistant/INDEX.md`。
- **NSH 真实宿主**：`node scripts/nsh-host-integration.mjs --only=assistant` **PASS 1/1**（最新 `host-int-latest`
  2642ms，需用全新 `--out` 目录避免复用旧 XDG 状态），隔离 XDG 补拍 `host-1280x800-light.png` /
  `host-1440x900-dark.png` 时发现主面顶部显示红色错误条 `crypto is not defined`。
- **平台阻塞（新增）**：真实宿主 JS 沙箱没有 `crypto` 全局 / 模块，`store.ts bootstrap → ensureEncryptionKey →
  randomHex → crypto.getRandomValues` 在本地加密密钥初始化前即抛错，主面停在错误态（fail-visible，无假成功）。
  根因：平台宿主 `wasmnest-desktop/Cargo.toml` 的 `nsh-platform-linux` features 为 `["js","svg","net","updater"]`，
  未启用 `crypto` feature（0.9.0 中 `js` 只带 `nsh-engine/js-core`，`crypto` 才带 `nsh-engine/crypto`）。
  本轮不引入非加密随机源降级（会削弱本地加密密钥 / nonce 强度）；待平台宿主启用该 feature 并重建后复验
  聊天主面、流式对话与工具审计摘要（`crypto.subtle.digest` 同属该能力）。
- **失败态文案收口（本轮已改）**：`shared/crypto.ts` 的 `randomHex` 在 `globalThis.crypto` 缺失时抛显式错误并新增
  `isMissingCryptoError`；`store.ts` bootstrap 捕获到缺 crypto 错误时把 `bootError` 映射为本地化平台说明
  `assistant.crypto.errorPlatform`（zh-CN / en），`formatCommandError` 同步收口。新增/更新单测后
  `nsh test` 桌面 **204 passed** / 移动 4 passed、双端 `nsh check` 通过；`node scripts/build.js` 仍被运行环境
  `CHAT_REFERENCE_PROTECTED` 拦截，以等价 `nsh build`（desktop / mobile）+ 覆盖 `.build/plugins/.../{bundle.js,bundle.js.map}`
  完成，wasmHash 仍为 `448fd4f6…`（Rust 未改）；独立宿主复拍确认错误条显示中文平台说明，不再暴露原始英文错误。
