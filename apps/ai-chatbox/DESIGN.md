# AI Chatbox 设计系统（NSH 版）

`apps/ai-chatbox` 双端（桌面 / 移动）NSH TSX 界面的设计、交互承载、降级口径与验证基线。桌面与移动共享 `shared/` 的界面与 signal store，按 `HostBridge.params.platform` 适配侧栏 / 抽屉与触控目标。

## 设计目标

- **对话主面**：桌面为「可折叠会话侧栏 + 消息流 + 输入区」，移动为「顶栏 + 抽屉会话列表 + 消息流 + 输入区」；无供应商时显示空态并直达模板选择。
- **设置为主面内自绘二级面**：供应商摘要 → 模板选择（4 预设 + 自定义）→ 供应商表单；应用设置分区（代码渲染 / 思考 / 限流重试）+ 桌面端更新检查。路由经 `bridge.reportRoute` 上报：`/`、`/settings`、`/settings/templates`、`/settings/add`、`/settings/provider/<id>`。
- **返回键逐层消费（`onBackRequest` → `backResult`）**：删除确认框 → 移动会话抽屉 → 配置页（表单 → 模板 / 设置 → 聊天）→ 交平台；根页面返回 `consumed=false`。
- **事件接入（A1）**：`plugin.json.contributes.uiEvents = ["ai-chatbox:stream:*"]`；每次发送以独立 `streamId` 订阅 `ai-chatbox:stream:<id>`，统一经 `HostBridge.onPluginEvent` 接收 `{chunk}` / `{done}` / `{error}` 载荷；`dispose` 释放所有订阅与定时器，`setActive(false)` 时停止在途生成并清理退避等待。
- **失败可见**：命令失败、流错误、校验失败与宿主剪贴板失败均映射为本地化文案（不直接回显信封 / 技术详情）；限流 429/503/529 按指数退避自动重试并展示倒计时条；重试耗尽、终止、缺 API Key / Base URL 非法、上下文超限、授权失效均有明确提示。
- **凭据不落日志**：API Key 仅在本机 storage 保存与表单掩码展示；日志与错误文案不输出密钥。
- **双端差异**：移动端 44pt 级按钮 / 输入、抽屉滑入与 `safeArea()` 安全区避让；桌面端保留会话侧栏折叠（storage 记忆）与「检查更新」入口（`updates:check` / `app.update.check`），移动端旧版无更新入口故不渲染该分区。

## Markdown / 代码渲染（A12，TextView 替换）

- 移除 `marked` / `dompurify` / `highlight.js`（桌面）与 `shiki` 懒加载 WASM（移动），改用 NSH `nsh/base` 的 `TextView` 原生渲染：
  - `markdown` + `options={{ preserveLineBreaks: true }}`（对应旧 `breaks: true`）；无 HTML 注入 / 脚本执行。
  - 流式回复传 `options.streaming: true` + `streamingCaret`：TextView 按块增量更新，未闭合的粗体 / 行内码 / 链接 / 表格头按“将闭合”呈现；旧的 `patchIncompleteMarkdown` / `getClosedCodeBlocks` 补偿函数因此退役。
  - 代码块：语言标签与复制按钮由 `codeBlockActions={[{ id: "copy" }]}` 提供；字号与行距经 `styles.codeBlockCode` = `codeBlockTextStyle(config)` 生效（行距 = 字号 × 倍数）。
  - **能力差异**：TextView 使用固定的语义 token 调色板并随宿主明暗主题切换，无法按旧 `codeTheme`（github-light / github-dark / dracula 等）映射高亮配色。因此设置页不再提供失效的主题下拉（避免假选项），改为固定说明文案；`codeTheme` 配置字段保留兼容读取但不再影响渲染。
- 思考过程（`reasoning`）是模型 scratchpad，不按 Markdown 渲染：按行拆成纯文本段落展示；可折叠，流式开始时对应消息默认展开，用户可切换；`showReasoning=false` 时整体不渲染（配置加载完成前按隐藏处理，避免首帧闪现）。

## 主题与 token

`theme.json` 复用统一暖色语义 token（浅 / 深两套），并新增 `brand-foreground`（`#ffffff`，明暗一致）用于供应商首字头像上的文字。展示代码只用语义 token class，不写裸色值或任意圆角。

供应商头像使用数据取色 + 名称首字（预设映射 `D / Q / O / A`，品牌色 `deepseek #4D6BFE`、`qwen #615CED`、`anthropic #D97757`；其他按名称 FNV-1a 哈希取色），字体 `text-brand-foreground`。旧的内联品牌 SVG 图标（依赖 `v-html` 与 `currentColor` 染色）退役；NSH `Image` 不支持按主题 token 给 SVG 染色，避免深色主题下不可见。

## `ui` 层（`shared/ui/`）

`Button`（primary / secondary / ghost / danger；sm / md / lg；busy / disabled / selected / justify）、`IconButton`、`RoundIconButton`（圆形发送 / 停止按钮）、`Card`、`SectionHeader`、`FieldLabel`、`Hint`、`Tag`、`Notice`、`EmptyState`、`TextField`（单行 / 多行 / masked / 尾部操作）、`SelectField`（`nsh/base` Select + 自绘 trigger；`variant="chip"` 为输入框内模型选择器）、`NumberField` / `NumberStepper`（设置行紧凑步进器）、`SliderField` / `InlineSlider`（设置行 label 左、滑轨 + 数值右）、`Segmented`（`ToggleGroup` + `Toggle`，`aria-pressed` 状态样式）、`Switch`、`Modal`、`ConfirmDialog`。图标为绘制型 `PlusGlyph` / `MinusGlyph` / `CloseGlyph` / `ChevronGlyph` / `PencilGlyph` / `TrashGlyph` / `GearGlyph` / `MenuGlyph` / `SendGlyph` / `StopGlyph` / `CopyGlyph` / `UserGlyph` / `BotGlyph` / `BubbleGlyph`，不使用字体字符充当按钮图标。页面只组合这些组件。

## 状态与流式实现

- `shared/store.ts` 为 signal store：配置（供应商、activeProvider/activeModel、插件配置）、会话与消息、流式状态、限流退避、页面 / 配置子视图、确认框、toast、更新检查。
- 发送流：`SseBuffer` 跨 chunk 切包 → 各协议 adapter 解析（OpenAI / Anthropic / Gemini）→ `requestAnimationFrame` 合并写回 `streamingContent` / `streamingReasoning` 与最后一条 assistant 消息；`done` / 停止 / 失败时同步 flush 缓冲，幂等收尾并落盘（含 reasoning 与 usage）；停止生成保存已接收内容。
- 限流重试：未收到任何内容且 `maxRetries > 0` 时，按 `初始等待 × 2^(attempt-1)` 封顶退避，旧订阅先释放，以新 `streamId` 重发；等待期间滑出条展示倒计时与「终止」；耗尽或终止按对应文案收尾。
- 生命周期：`dispose` 清定时器 / rAF / 流订阅 / 宿主监听；`setActive(false)` 时若在途生成则按停止路径收尾；异步结果回来前检查实例守卫，避免卸载后写状态。
- 持久化与历史版本一致：`apiProviders`、`activeProvider`、`activeModel`、`config`、`chatSidebarCollapsed`；旧 `apiFormat` / 旧行距枚举 / 非法值均在读取时归一化。

## 动效清单（Motion inventory）

| 变化 | 工具 | token / 时长 | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | 颜色过渡 + `active:scale-95` | `duration-150 ease-out` | `motion-reduce:transition-none` / 不缩放 |
| 分段选择（思考模式 / 推理强度 / 显示思考） | `Toggle` 的 `aria-pressed:` 背景 + 文字色切换 | `duration-150 ease-out` | `motion-reduce:transition-none` |
| 会话行 hover / 选中 | `hover:bg-muted` / 选中 `bg-accent` 颜色切换 | `duration-150 ease-out` | 即时 |
| 确认框 / 设置页二级面 | `nsh/base` Dialog / 条件渲染 | 原生 | 原生 |
| 流式光标 / 思考块出现 | `streamingCaret` + 条件渲染（TextView 原生增量） | 原生 | 原生 |
| 限流重试等待条 / 复制 toast | 条件渲染 + 倒计时文本更新 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 → `setColorScheme`（nsh-sdk）+ token 切换 | 原生 | 原生 |

## 验证记录

- 桌面：`nsh check` 通过；`nsh test` **25 passed**（纯逻辑 13 + 无头界面 12）；`node scripts/build.js` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_ai_chatbox.wasm`（`wasmHash` 注入）；`cargo test --offline` 插件 native **15 passed**。
- 移动：`nsh check` 通过；`nsh test` **16 passed**（纯逻辑 13 + 移动界面 3）；`node scripts/build.js` 产出同上（同一 `rustLibrary` 名、按移动后端独立摘要）；`cargo test --offline` 插件 native **17 passed**。
- 覆盖：空态 → 模板 → 表单保存与返回、发送（raw 请求形状 / 跨 chunk SSE / 思考过程 / usage / 落盘 / 自动标题）、重新生成覆盖、停止生成（推理-only 与已接收正文落盘）、429 退避重试与终止、缺 API Key / 命令失败可见、剪贴板成功与失败 toast、会话新建 / 切换 / 重命名 / 删除确认 / 返回键消费、供应商编辑 / 拉取模型 / 测试连接（成功与失败）/ 保存 / 删除确认、模型切换持久化、思考显示开关与折叠、locale 事件切换、移动抽屉全流程与路由自报、移动不渲染更新检查分区。
- **真实宿主截图（2026-12-22）**：Tauri 基线（`ChatView` / `ChatMessage` / `ChatInput` / `ConversationList` / `ProviderConfigPage` / `ProviderForm` / `AppSettingsSection` 旧挂载包预览实跑：1440×900 / 1280×800 明暗 + 设置 / 模板 / 表单 / 空态 / 无供应商）与 NSH 真实宿主截图（1440×900 / 1280×800 × 明暗 + 设置 / 模板 / 表单 / 空态 / 无供应商）入
  `.scratch/2026-12-21-ui-parity/shots/ai-chatbox/`（含 `INDEX.md`）。按 Tauri 重排：侧栏 208 / 折叠 36、顶栏标题 + 齿轮按钮、移动顶栏图标化、抽屉 288 / 280 上限、输入区圆角容器 + 模型 chip + 32/40px 圆形发送 / 停止、用户消息白底气泡 + 人形头像、思考块浅色折叠条、模板 2 列 92px 卡、设置页 768 内容列 + 48px 行高 + 紧凑步进器 / 行内滑块、版本更新单行卡。
- **未执行**：真实宿主 `ai-chatbox:stream:*` 经 HttpEventSink → AppView 的端到端（仅假宿主事件驱动）；真实供应商网络流式对话；移动真机验收（Android 嵌套 `AppView` 平台前置，A6）。旧 Tauri 验证路径已退役。
- **已知差异 / 平台阻塞**：代码主题（`TextView` 固定 token 色板，旧 highlight.js / shiki 六档不可用，设置页保留说明）；供应商品牌图标以首字头像替代（`Image` 不支持按主题 token 染色）；桌面会话行 / 消息操作按钮常显（NSH `group-hover` 实测不生效）；表单输入框 44px vs Tauri 38px（触摸优先）。
