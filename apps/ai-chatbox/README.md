# AI Chatbox（`com.wasmnest.ai-chatbox`）

AI 大模型对话应用：接入任意 OpenAI 兼容供应商与 Anthropic / Gemini，流式输出、思考模式、多会话管理与 JSONL 对话日志落盘。双端（桌面 / 移动）共享 `shared/` 的 NSH TSX 界面、signal store、协议适配与纯逻辑；Rust 后端（wasm 插件）命令面与数据布局不变。

| | 桌面 | 移动 |
| --- | --- | --- |
| 入口 | `desktop/App.tsx` → `mount(AiChatApp)`（NSH TSX，`shared/` 共享界面） | `mobile/App.tsx` → `mount(AiChatApp)`（同一套 `shared/`） |
| 插件形态 | `full`（`platform: "desktop"`，`ui: nsh-ui/1`） | `full`（`platform: "mobile"`，`ui: nsh-ui/1`） |
| 宿主位置 | 侧边栏「AI 对话」 | 宿主壳应用列表「AI Chatbox」独立页面 |
| 后端产物 | `wasmnest_plugin_ai_chatbox.wasm`（`wasm32-wasip3`） | 同名 `rustLibrary`（移动 Rust 后端独立产物） |

## 功能特性

- **多供应商**：内置 OpenAI / Anthropic / Gemini / 自定义（OpenAI 兼容）四种方言；Base URL、API Key、模型均可配置，支持拉取模型列表与测试连接。
- **流式对话**：宿主 raw 模式推送原始 SSE 字节，前端 `SseBuffer` 跨 chunk 切包、适配层按方言解析；思考内容（reasoning）可与正文分离展示，推理强度可调。
- **限流自动重试**：429 / 503 / 529 与显式 rate limit 文本触发指数退避自动重试，最大次数与首/上限等待可配（0 = 关闭）；等待期间显示倒计时条并可终止。
- **会话管理**：多会话新建 / 切换 / 重命名 / 删除（删除前确认），消息与 token 用量随会话落盘；自动标题取首条消息前 30 字。
- **对话日志**：JSONL 追加写，首行 meta + 逐行消息（含 `reasoning` / `usage`），可追溯审计。
- **渲染**：NSH 原生 `TextView` 渲染 Markdown / GFM / 代码块（语言标签 + 复制按钮）；流式期间按块增量更新；思考过程折叠展示。
- **应用设置**：代码字号 / 行距、思考模式 / 推理强度 / 显示思考过程、限流重试参数（即改即存）；桌面端另有版本更新检查。
- **双端差异**：桌面为可折叠会话侧栏 + 顶栏设置；移动为抽屉会话列表 + 顶栏菜单 / 新建 / 设置，按钮与输入按 44pt 触控设计，顶部 / 底部避让 `safeArea()`。

## 使用方式

**桌面**：侧边栏「AI 对话」→ 首次使用点「配置模型」选模板填 API Key / Base URL / 模型（或从设置页「添加供应商」）→ 输入消息发送。顶栏「设置」进入供应商摘要与应用设置；会话侧栏可折叠、可新建 / 重命名 / 删除对话。

**移动**：宿主壳应用列表打开「AI Chatbox」→ 首次使用配置供应商与模型 → 顶栏「对话」打开抽屉切换 / 新建 / 删除会话，「设置」进入配置页。

## 实现结构

| 路径 | 职责 |
| --- | --- |
| `shared/types.ts` / `shared/config.ts` | 共享类型、常量、存储键、命令 id、配置归一化（旧行距枚举 / `apiFormat` / 非法值回退）、模型复合键、`codeBlockTextStyle` |
| `shared/adapters/` | 协议方言层：openai / anthropic / gemini / custom / registry；`sse.ts`（SSE 缓冲切包）、`usage.ts`（用量合并）、`utils.ts` |
| `shared/errors.ts` | 宿主信封 / 命令错误解析、限流判定、本地化文案映射（不输出技术详情） |
| `shared/store.ts` | signal store：配置 / 会话 / 消息 / 流式 / 限流退避 / 页面与确认框 / 返回键 / 路由自报 / 更新检查 |
| `shared/AiChatApp.tsx` + `shared/components/` | 双端主面：会话列表（侧栏 / 抽屉）、消息列表（虚拟化 `List`）、单条消息、输入区、设置页、供应商摘要 / 模板 / 表单、模型列表、设置分区 |
| `shared/ui/` | 自有 UI 层（Button / IconButton / 绘制图标 / TextField / SelectField / NumberField / SliderField / Segmented / Switch / Modal / ConfirmDialog / Notice / EmptyState 等） |
| `shared/i18n/` | 合并后的 zh-CN / en 全量文案（`{param}` 插值，跟随 `onLocaleChange`） |
| `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json` / `theme.json` | NSH 入口、宿主能力白名单、语义 token |
| `desktop/scripts/build.js` / `mobile/scripts/build.js` | 统一构建：`nsh build`（bundle.js）→ `cargo build --target wasm32-wasip3 --features wasm` → 复制产物并注入 `wasmHash` 到 `.build/plugins/<appId>/` |
| `desktop/rust/` / `mobile/rust/` | 原有 Rust 后端（8 条命令、JSONL 存储、`fs_*` / `http_fetch` / 流事件）——行为不变 |
| `desktop/go/` | 历史 Go 实验后端源码（保留原位；统一 NSH 构建链只编 Rust 后端） |

### 命令面（`plugin.json.contributes.commands`，双端同名）

| 命令 | 作用 |
| --- | --- |
| `ai-chatbox.chat-stream` / `chat-complete` | 流式 / 非流式对话（前端适配层构建 raw 载荷，Rust 透传 `http_fetch`） |
| `ai-chatbox.fetch-models` | 拉取供应商模型列表 |
| `ai-chatbox.list-conversations` / `get-messages` | 读会话索引 / 读单个会话消息 |
| `ai-chatbox.save-conversation` / `save-message` | 写会话 meta / 追加消息（`replaceLastAssistant` 覆盖旧回复） |
| `ai-chatbox.delete-conversation` | 删会话文件并从索引剔除 |

### 事件与宿主能力

- `plugin.json.contributes.uiEvents = ["ai-chatbox:stream:*"]`；发送时按 `streamId` 订阅 `ai-chatbox:stream:<id>`，载荷为 `{ chunk }` / `{ done }` / `{ error }`，`HostBridge.onPluginEvent` 订阅并在收尾 / 卸载时释放。
- `nsh.json` `capabilities.host`：两端 `app.invoke`、`app.storage.get/set`、`app.backResult`、`route`、`host.clipboard_write`；桌面另含 `app.update.check`。
- 复制消息走 `host.clipboard_write`（失败 toast 提示）；不直连网络 / 文件 / 剪贴板原语。
- `plugin.json` 已移除旧 `main: "index.js"`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。

## 权限

| 端 | 权限 | 用途 |
| --- | --- | --- |
| 桌面 | `fs:read` / `fs:write` | JSONL 会话日志读写 |
| 桌面 | `network:http` | 供应商 API 请求（含流式） |
| 桌面 | `storage` | 供应商 / 应用配置 |
| 桌面 | `clipboard:write` | 复制消息（宿主剪贴板） |
| 桌面 | `updates:check` | 设置页「检查更新」 |
| 桌面 | `ui:sidebar` / `broadcast` | 宿主侧边栏入口 / 历史广播声明 |
| 移动 | `fs:read` / `fs:write` / `network:http` / `storage` / `clipboard:write` / `ui:back` | 同上 + 返回键 |

移动端另声明预授权面：`preauthDirs` = `${downloads}/ai-chatbox`；`preauthUrls` = DeepSeek / DashScope / OpenAI / Anthropic / Gemini 地址。激活时对数据目录集中申请一次 `fs_request_auth`：同意后宿主持久化记住；拒绝或超时即激活失败（fail-closed）。

## 数据与存储

对话真源是文件系统，供应商配置真源是插件 storage。数据目录：桌面 `{HomeDir}/.wasmnest/ai-chatbox/`，移动 `{AppDownloadsDir}/ai-chatbox/`。

| 文件 / 存储键 | 职责 |
| --- | --- |
| `index.jsonl` / `conversations/<id>.jsonl` | 会话索引（updatedAt 降序）/ 首行 meta + 逐行消息（append-only） |
| `providers.json` | 默认结构占位（非配置真源） |
| storage `apiProviders` / `activeProvider` / `activeModel` / `config` | 供应商数组 / 当前供应商 / 当前模型 / `PluginConfig` |
| storage `chatSidebarCollapsed` | 桌面会话侧栏折叠状态 |

- 所有文件 IO 走宿主 `host-fs` 原语（wasip3 下不经 WASI，避免 sync-lifted 导出触发 `CannotBlockSyncTask`）。
- `index.jsonl` 损坏行跳过并记日志；文件缺失视为空列表。
- API Key 明文保存在本机 storage，界面仅按输入框掩码展示，日志与错误文案不输出；`providers.json` 改它不会改配置。

## 开发与构建

> 工具链为 `just` + Biome（Rust 原生，零 npm 依赖）；`nsh check` 类型检查，`nsh test` 无头一次性执行。

### 桌面（`apps/ai-chatbox/desktop/`）

| 命令 | 说明 |
| --- | --- |
| `nsh check` | 类型检查 |
| `nsh test` | `nsh test` 无头用例（纯逻辑 + 界面） |
| `node scripts/build.js` | `nsh build` + `cargo build`（wasm32-wasip3）→ 产物写 `.build/plugins/com.wasmnest.ai-chatbox/` 并注入 `wasmHash` |
| `node scripts/build.js --watch` / `node scripts/dev-host.js` | 前端 watch / 在真实桌面宿主中运行本 app |
| `cargo test --offline --manifest-path rust/Cargo.toml` | Rust 后端 native 单测 |
| `--out <dir>` | 改产物根目录；`--frontend-only` / `--rust-only` 分段构建 |

### 移动（`apps/ai-chatbox/mobile/`）

| 命令 | 说明 |
| --- | --- |
| `nsh check` | 类型检查 |
| `nsh test` | `nsh test` 无头用例 |
| `node scripts/build.js` | `nsh build` + `cargo build`（wasm32-wasip3）→ 产物写 `.build/plugins/com.wasmnest.ai-chatbox/`，写进宿主 resources 由平台仓移动构建负责 |
| `cargo test --offline --manifest-path rust/Cargo.toml` | Rust 后端 native 单测 |

### 仓级编排（应用仓根）

```bash
node scripts/run-apps.mjs test:run --only=apps/ai-chatbox
node scripts/ci/app-info.mjs --app ai-chatbox
node scripts/package-plugins.mjs --list
node scripts/package-plugins.mjs --target desktop --only com.wasmnest.ai-chatbox
node scripts/ci/build-app.mjs --app ai-chatbox --end desktop
```

## 测试

- **共享纯逻辑**（`logic.test.ts`，双端各一份）：适配层请求 / 解析（OpenAI / Anthropic / Gemini / custom）、SSE 跨 chunk / CRLF / 多行 data / flush、usage 合并、配置归一化（旧枚举 / 越界回退）、模型复合键、错误分类与限流判定、代码块样式、格式化、头像确定性、i18n；共 13 项。
- **桌面无头界面**（`chatbox.test.tsx`）：空态 → 模板 → 保存、发送与流式增量 / reasoning / usage / 落盘 / 重生成、停止生成、429 退避重试、缺 Key / 命令失败 / 剪贴板成功与失败、会话新建 / 重命名 / 删除确认 / 返回键、供应商编辑 / 拉取模型 / 测试连接 / 保存 / 删除确认、设置即改即存与更新检查、模型切换、思考显示 / 折叠 / locale 切换；共 10 项。
- **移动无头界面**：空态与返回键逐级消费 / 路由自报、抽屉全流程（选择 / 返回键 / 新建 / 删除确认）、发送与复制 toast、设置页不渲染更新分区；共 3 项。
- Rust 后端 native 单测：桌面 **15 passed**、移动 **17 passed**（命令契约、流转发、JSONL 存储、reasoning 落盘与覆盖）。

## 已知边界（NSH 迁移）

- **代码高亮主题**：`TextView` 使用固定语义 token 调色板并随明暗主题切换，旧 `codeTheme` 具名主题（github-light / github-dark / dracula 等）不再提供选择（仅保留配置字段兼容读取）；代码字号 / 行距仍可调并作用于 `TextView` 代码块。详见 `DESIGN.md`。
- **供应商品牌图标**：旧内联 SVG（`v-html` + `currentColor`）退役；NSH `Image` 不能按主题 token 给 SVG 染色，头像改为品牌色 / 哈希色 + 名称首字。详见 `DESIGN.md`。
- **更新检查**：仅桌面端渲染（`updates:check` + `app.update.check`）；移动端旧版无该入口，保持不显示。
- **真实宿主 / 真机**：已完成 `nsh check` / `nsh test` / `node scripts/build.js` 无头验证与真实桌面宿主截图（1440×900 / 1280×800 明暗 + 设置 / 模板 / 表单 / 空态 / 无供应商，见 `.scratch/2026-12-21-ui-parity/shots/ai-chatbox/INDEX.md`）；真实 SSE 事件经 HttpEventSink → AppView 的端到端、移动真机（Android 嵌套 `AppView` 等平台前置）待补验。
- **旧验证链**：旧 Tauri WDIO / `mountPreview` 契约已随 Tauri 退役；现行验证 = `nsh test` + 真实宿主（`node scripts/dev-host.js`）目验。
- **Go 实验后端**：`desktop/go/` 源码保留（历史试点），统一 NSH 构建脚本只构建 Rust wasm 后端，不再产出 Go 变体包。

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`
- 设计系统与验证记录：`apps/ai-chatbox/DESIGN.md`
- 结构导航 / 产物流向：`docs/CODE-MAP.md`、`docs/FRONTEND.md`、`docs/BACKEND.md`
- NSH 迁移计划与 findings：`docs/plans/2026-12-19-nsh-apps-migration.md`、`docs/plans/2026-12-19-nsh-apps-migration-findings.md`
