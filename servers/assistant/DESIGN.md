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

## `ui` 层（`shared/ui.tsx`）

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

## 验证记录（2026-12-19）

- 桌面：`nsh check` 通过；`nsh test` **199 项通过**（191 纯逻辑 + 8 无头界面：启动 / 首次声明 / 流式增量 / 停止生成 / 工具确认 / 记忆页 / 设置抽屉与导出 / 设置面板贡献面 / overlay 零调用 / 移动端主面降级）；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_assistant.wasm`（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` **3 项通过**（主面无附件/语音 + 粘贴导入供应商 / 设置面板窄白名单 / overlay 零调用）；`pnpm run build` 产出同上。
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
