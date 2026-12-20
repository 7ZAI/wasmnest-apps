# Nest AI 助手（`com.wasmnest.assistant`）

系统级个人助手：情感陪伴对话 + 应用调度执行，独立于 BedCode。AI 语义全部在应用内，宿主只提供应用调用桥（`apps:control`）与全局入口；桌面与移动共用同一个 Rust crate 与 TS 共享核，界面按端做宿主适配。

|           | 桌面                                                                                       | 移动                                                         |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| 入口      | `desktop/App.tsx`（NSH TSX，共享界面 `shared/`，按 `surface` 渲染主面 / 设置面板 / 悬浮球） | `mobile/App.tsx`（同一份共享界面，NSH TSX）                   |
| 插件形态  | `full`，`type: internal-business`（服务型 wasm）                                           | 同左                                                         |
| 宿主位置  | 全局入口「Nest AI 助手」→ `/nest` 整页；壳级悬浮球（`globalOverlay`）；宿主设置 → 应用设置 | 宿主「服务」页打开运行面；壳级悬浮球（`globalOverlay`）；宿主设置 → 应用设置 |
| Rust 来源 | `rust/plugin`（共享 crate）                                                                | `rust/plugin`（`wasmnest.sharedRustManifest` 指向它）        |
| 产物      | `bundle.js` + `wasmnest_plugin_assistant.wasm` + `plugin.json` + `icon.svg`                | 同一份 `bundle.js` + `.wasm`                                |
| 端差异    | 附件 / 语音输入（`assistant.voice.*` + `voice:state`）/ 供应商分享二维码（`Canvas`）        | 无附件 / 无 WebView 语音（H3 显式缺口）/ 供应商粘贴导入（H4 扫码暂不可用） |

## 功能特性

### 对话

- **三家方言**：OpenAI 兼容、Anthropic Messages、Gemini `streamGenerateContent?alt=sse` 并存；请求构造与 SSE 事件映射全部收敛在 `shared/providers/`，UI 无供应商分支。
- **流式对话**：`assistant.chat-stream` 由 Rust 校验请求形状后经宿主 `host.http_fetch` raw 流式透传；SSE 语义在前端解析，增量渲染，思考内容可折叠。
- **本地 Agent 循环**：`shared/agent/agent-loop.ts` 与 `event-stream.ts` 提供与 pi-agent-core 1.5 同形的 Agent / 事件流最小实现（transcript、工具循环、`beforeToolCall`、`abort` / `waitForIdle` / `subscribe`）；shared 不再有 npm 运行时依赖（NSH bundle 只允许标准模块与相对导入）。`StreamFn` 不抛异常——网络 / 鉴权 / 流中断 / 用户中止统一编码为协议 `error` 事件。
- **事件通道**：`plugin.json.contributes.uiEvents` 声明 `["assistant:stream:*", "voice:state"]`；TSX 经 `HostBridge.onPluginEvent(topic, handler)` 订阅宿主的插件 → UI 事件，动态 topic `assistant:stream:<streamId>` 按名订阅。
- **错误处理**：发送前校验默认供应商与其密钥是否就绪，缺什么点名什么；失败消息可手动重试（移除失败消息后继续，不重放副作用）。

### 会话与人格

- **默认陪伴会话**：固定 id `nest-companion`，激活时幂等建立，不可归档；归档命令点名拒绝，恢复放行作自愈出口。
- **多会话**：新建任务会话、切换、改名、归档 / 恢复；首条用户消息自动命名（只替换创建期默认标题，不覆盖用户自设标题）。
- **上下文恢复**：按最近 N 条消息重建 transcript（默认 20）；总消息数超过摘要阈值（默认 40）时生成会话摘要补上下文，摘要只入 transcript、不进 UI 消息流。
- **人格与首次使用**：八条系统提示骨架（身份 / 关系边界 / 模式自适应 / 记忆纪律 / 工具纪律 / 安全 / 隐私 / 语言）；首次使用展示「非人」声明，阅后不再弹出；危机协议包含共情、安全询问与紧急资源，禁语清单可复跑检查。

### 记忆

- **收件箱三态**：`pending`（待确认）/ `confirmed`（已确认）/ `rejected`（已拒绝）；每轮结束后默认做一次轻量提取，只从用户消息提取，写入待确认收件箱；失败不阻断对话，界面明示「本轮未提取记忆」。
- **注入**：只注入已确认事实；默认 token 预算 800，global 优先、关键词命中提权、最近使用排序；app 作用域不注入。界面可展开「本次会带上这些记忆」清单。
- **记忆工具**：`memory.remember`（write，需确认）写收件箱；`memory.recall`（read）按 scope / 关键词召回；`memory.forget`（danger，二次确认）按 id 删除或按 scope 清空。
- **管理页**：已确认 / 待确认 / 已拒绝三视图，支持编辑、逐条删除、按应用 / 作用域过滤、清空全部；每条记忆带来源会话 / 消息与时间，敏感正文为 AEAD 密文。

### 工具运行时

- **四档风险**：`read` 自动执行；`ui` 自动 + 可见卡；`write` 暂停等内联批准；`danger` 二次确认并在第二次展示影响范围。风险只升不降：应用声明是下限，助手策略可取更高档。
- **工具目录**：`time.now`、`app.list`、`app.open`、`app.invoke.<toolId>`、`monitor.snapshot`、`system.info`、`memory.*`。应用工具按调用桥快照动态装配，工具名 / 参数 schema / 风险全部跟随目标应用声明。
- **急停**：停止生成时把在途工具确认按拒绝结算，队列中未执行的工具不再执行。
- **审计**：每次工具调用落一行（tool / app / command / risk / decision / 参数与结果摘要 sha256 + 长度），**不落参数与结果原文**；设置内审计页可查看 / 清空。

### 附件（仅桌面）与语音输入（双端）

- **附件（桌面）**：系统文件选择框 → 单文件 2 MB 上限 → 仅 UTF-8 文本 → 内联进消息正文（`--- 附件: name ---` 分隔块）；发送成功后才清空附件，拒绝 / 过大 / 不可读逐文件点名。
- **语音输入（桌面）**：消费语音服务（`com.wasmnest.speech`）的 `capture-stream-*` 流式听写，`callerTag = assistant`；麦克风按钮、录音计时与实时转写行，识别结果自动回填输入框、不自动发送。语音域由 1 秒 `assistant.tick` 推进；宿主定时器不可用时开麦显性拒绝。
- **语音输入（移动）**：NSH 无 WebView `getUserMedia`，且移动宿主当前没有插件侧流式音频采集面与宿主定时器（H3）；本版移动端不渲染语音入口（见 `DESIGN.md` 已知缺口），不伪造可用。

### 供应商与密钥

- 供应商统一存 `assistant_providers`（name / API style / base URL / model / 是否默认），API Key 只存保险库密钥槽（`provider:<id>`），**不进供应商表**。
- 本地加密：XChaCha20-Poly1305；密钥由前端 `crypto.getRandomValues` 生成 256-bit 随机值，经 `assistant.crypto-init` 首次落库，激活时自动载入进程内存，用户无需解锁。
- `assistant.vault-get-secret` 对不存在的密钥槽返回 `{ key, value: null }`（NSH 宿主错误信封只保留 `code`，无法从错误文案区分「未设置」与「读取失败」；解密 / 会话密钥未就绪仍显性报错）。
- v2 → v3 迁移直接清空旧口令库业务数据并删除旧元数据表（旧密文无法用新密钥解开，不迁移、不半迁移）。

### AI 文本服务（互调 API）

- **服务面**：`com.wasmnest.assistant.ai-service-status`（只读就绪状态）与 `com.wasmnest.assistant.generate`（无状态流式文本生成）。调用方只拿到状态与流式文本，拿不到供应商配置、Base URL 或密钥。
- **默认供应商**：只用 `assistant_providers` 中唯一的默认记录；Base URL / 模型非空且方言为 `openai-compatible` 才就绪。Anthropic / Gemini 显性返回 `provider-unsupported`，不做方言转换。
- **流式通道**：服务构造 OpenAI 兼容 `chat/completions` 请求，经宿主 `http_fetch` raw SSE 推送到 `assistant:generate:<streamId>`；SSE 解析归调用方前端。
- **调用白名单**：P0 仅 `com.wasmnest.lanbitou`；调用方身份取宿主 `host-api-call` 落章的 plugin id，`callerTag` 只作日志标签。未列入的调用方在读取供应商与触网前返回 `caller-denied`。
- **无状态**：不创建 / 读取会话、消息、记忆，不触发 Agent 工具；与 `assistant.chat-stream` 并存且互不影响。
- **并发与审计**：同一调用方同时最多 1 条生成；活动槽按宿主 HTTP 总超时（120 s）加 5 s 余量释放。受理成功写一条 `assistant_audit`（调用方 / 命令 / 决策 / 参数摘要），运行日志记录调用方、供应商、模型、输入字符数与生成参数；均不记录正文与密钥。流式分片不经过 Nest，输出摘要与输出字符数不可得，审计 `result_digest` 留空。
- **错误边界**：白名单 / 参数 / 供应商配置 / 密钥 / 受理失败返回 `assistant.ai.<kind>`；流内供应商错误（401 / 429 / 非 SSE / 空内容 / 断流）由宿主错误事件透传，分类归调用方前端。服务不自动重试、不切换供应商、不伪造进度。
- **端差异**：桌面完整实现。移动端 manifest 同步声明 API 以保持契约一致，但移动总线回调不携带调用方身份；移动端收到请求后直接 fail-closed 拒绝（不匿名放行），调用不会得到回复，宿主补齐身份通道后启用。

### 跨端供应商分享

- 桌面「分享到移动端」：把当前默认供应商 + API Key 生成 `wasmnest://assistant-provider/v1/<base64url(JSON)>` 二维码；展示前需风险确认，关闭或 60 秒后销毁。
- 移动导入：NSH 宿主暂无相机 / 二维码能力（H4），扫码入口显式标注暂不可用；保留 `wasmnest://assistant-provider/v1/...` 分享链接粘贴导入，解析后展示供应商 / Base URL / 模型 / 是否带密钥的核对摘要，确认后写入并设为默认；导入失败按导入前快照回滚，不写半配置。
- 设置面板贡献面（`surface: settings_panel`）与主会话页设置抽屉共用同一套供应商 / 通用设置组件；贡献面只调 `app.invoke` / `app.storage.*`（不含 `host.save_file`，导出仅主面设置抽屉提供）。

### 数据管理

- 会话、消息、记忆、审计、供应商、设置均自持于插件私有库；`assistant.export` 导出会话元数据 + 已确认记忆明文 + 审计摘要（**密钥不导出**），清空数据需确认且保留本地加密密钥。

## 使用方式

**桌面**：从工具栏全局入口打开整页 `/nest` → 侧栏「设置」或宿主「设置 → 应用设置」配置供应商（Base URL / 模型 / API Key）→ 回到对话开始聊天。记忆 / 审计在侧栏入口；导出在主会话页设置抽屉（`host.save_file`）。NSH 悬浮球贡献面当前只渲染球体视觉（宿主无打开主面通道，见 `DESIGN.md`）。

**移动**：宿主「服务」页打开「Nest AI 助手」→ 首次先配置供应商与模型 → 返回对话；供应商可在设置抽屉粘贴桌面生成的 `wasmnest://assistant-provider/...` 分享链接导入（扫码受 H4 限制显式暂不可用）。设置面板由宿主「设置 → 应用设置」挂载。

## 实现结构

### 工程布局

| 路径                                                       | 职责                                                                                                     |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `shared/agent/`                                            | 本地 Agent 循环（`agent-loop.ts`）/ 响应事件流（`event-stream.ts`）/ `StreamFn` 与三家映射分派             |
| `shared/pi/types.ts`                                       | pi 协议最小类型镜像（无 npm 运行时代码）                                                                 |
| `shared/chat/session.ts`                                   | 会话编排：前置校验、流式发送、上下文恢复、摘要、记忆提取、会话管理                                       |
| `shared/providers/`                                        | OpenAI 兼容 / Anthropic / Gemini 方言适配、SSE 解析与错误映射                                            |
| `shared/memory/`                                           | 记忆提取 / 注入预算 / 管理面逻辑                                                                         |
| `shared/tools/`                                            | 工具目录、四档风险、运行时、审计、应用工具、记忆工具                                                     |
| `shared/store.ts` / `settings-store.ts`                    | NSH signal store：主会话状态 / 设置面板贡献面状态                                                        |
| `shared/env.ts` / `provider-ops.ts` / `provider-import.ts` | HostBridge 适配（invoke / 事件 / apps 桥 / prefs）、供应商与密钥槽命令封装、导入回滚逻辑                 |
| `shared/voice.ts` / `attachments.ts` / `qr.ts`             | 语音控制器（100ms 拉取 + `voice:state`）/ 附件控制器 / 纯 TS QR 编码与 Canvas 规格                        |
| `shared/components/`                                       | 双端同构 NSH TSX：ChatScreen / MessageList / Composer / ToolCards / ProviderSettings / ProviderSharePanel / ProviderImportPanel / MemoryView / AuditView / SettingsPanel / OverlayBall |
| `shared/ui.tsx` / `i18n/` / `AssistantApp.tsx`             | 自有 UI 层、双语 i18n、按 `surface` 分派的根组件                                                         |
| `shared/crypto.ts` / `provider-share.ts` / `types.ts`      | 加密封装、分享载荷编解码、共享类型与默认常量                                                             |
| `desktop/App.tsx` / `mobile/App.tsx`                       | NSH 入口：`mount(AssistantApp)`（同一份共享界面）                                                        |
| `desktop/scripts/build.js` / `mobile/scripts/build.js`     | `nsh build` → cargo `wasm32-wasip3` → 复制产物到 `.build/plugins/<appId>/` → 注入 `wasmHash`              |
| `rust/plugin/src/`                                         | `lib.rs` 命令分派 / `store.rs` 数据底座 / `crypto.rs` / `chat.rs` / `ai_service.rs` / `attach.rs` / `audit.rs` / `voice/` / `tick.rs` / `export.rs` |
| `rust/getrandom-stub/`                                     | 移动组件化构建的 `getrandom` 最小替身（本 crate 从不调用随机源）                                         |

### 关键约定

- 共享核 `shared/` 不感知端：命令调用 `invoke`、事件订阅 `subscribe`、偏好 `prefs` 都由 `shared/env.ts` 从 `HostBridge` 适配（`app.invoke` / `onPluginEvent` / `app.storage.*` / `host.call("apps.*")`）；贡献面只走 `app.invoke` / storage。
- 共享 Rust crate 不属于任何一端：双端均按 `wasm32-wasip3`（NSH）构建同一份产物，两端源码同一份。
- 敏感列（消息正文 / 记忆值 / 密钥槽）一律 AEAD 密文落库，store 不持有会话密钥；解密只在命令层完成。
- 默认陪伴会话是记忆跨会话共享的默认落点，归档 / 删除有守卫；恢复允许，用于脏数据自愈。

## 命令面

桌面 37 条、移动 29 条；移动不声明附件与 `assistant.voice.*` 命令（移动语音经 `apps:control` 桥调语音服务的 `speech.transcribe-remote` / `speech.job-result`），其余同名。

| 用途              | 命令                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 对话 / 健康       | `assistant.chat-stream`、`assistant.ping`                                                                                                                                                                                 |
| 本地加密 / 保险库 | `assistant.crypto-init`、`assistant.vault-get-secret`、`assistant.vault-set-secret`、`assistant.vault-delete-secret`                                                                                                      |
| 供应商            | `assistant.providers-list`、`assistant.providers-upsert`、`assistant.providers-set-default`、`assistant.providers-delete`                                                                                                 |
| 设置              | `assistant.settings-get`、`assistant.settings-set`                                                                                                                                                                        |
| 会话 / 消息       | `assistant.conversations-list`、`assistant.conversations-create`、`assistant.conversations-rename`、`assistant.conversations-archive`、`assistant.messages-append`、`assistant.messages-list`、`assistant.messages-count` |
| 记忆              | `assistant.memory-list`、`assistant.memory-upsert`、`assistant.memory-delete`、`assistant.memory-set-status`、`assistant.memory-clear`                                                                                    |
| 审计              | `assistant.audit-list`、`assistant.audit-record`、`assistant.audit-clear`                                                                                                                                                 |
| 数据              | `assistant.export`、`assistant.clear-data`                                                                                                                                                                                |
| 附件（桌面）      | `assistant.attach-pick`                                                                                                                                                                                                   |
| 语音（桌面）      | `assistant.voice.probe`、`assistant.voice.start`、`assistant.voice.stop`、`assistant.voice.cancel`、`assistant.voice.status`、`assistant.voice.preview`、`assistant.voice.retry`                                          |

`assistant.tick` 是宿主定时回调的内部命令（1 秒周期），不对外声明。

**互调 API 面**（不是应用命令，不暴露给应用 UI）：`com.wasmnest.assistant.ai-service-status`、`com.wasmnest.assistant.generate`。调用方经宿主 `host-api-call` 请求；准入由目标 `plugin.json.api` 声明与 Nest 侧白名单共同裁决。`generate` 入参 `{streamId, messages, maxTokens?, temperature?, callerTag?}`，返回 `{streamId, streamEvent, provider}`。

## 数据与存储

业务数据在插件私有库（`storage` 权限），表名统一 `assistant_` 前缀，schema 版本 3。

| 表                        | 职责                                                              |
| ------------------------- | ----------------------------------------------------------------- |
| `assistant_conversations` | 会话元数据（`kind = companion / task`、归档标记）                 |
| `assistant_messages`      | 消息（`content_enc` 为 AEAD 密文；`(conversation_id, seq)` 唯一） |
| `assistant_memory_facts`  | 记忆事实（`value_enc` 密文；scope / status / 来源会话与消息）     |
| `assistant_providers`     | 供应商配置（不含密钥）                                            |
| `assistant_settings`      | 键值设置（上下文条数、摘要阈值、动效、记忆开关等）                |
| `assistant_audit`         | 工具审计（参数 / 结果只存 sha256 + 长度）                         |
| `assistant_secrets`       | 保险库密钥槽（AEAD 密文 + nonce）                                 |
| `assistant_crypto_key`    | 本地加密密钥（单行，256-bit 随机值 hex）                          |
| `schema_version`          | 迁移版本与顺序迁移账本                                            |

## 权限

| 端   | 权限                                      | 用途                                                 |
| ---- | ----------------------------------------- | ---------------------------------------------------- |
| 桌面 | `apps:control`                            | 应用调用桥：列应用 / 打开应用 / 调目标应用声明的工具 |
| 桌面 | `network:http`                            | 供应商 API 请求（含流式）                            |
| 桌面 | `storage`                                 | 插件私有库与设置                                     |
| 桌面 | `fs:pick` / `fs:read`                     | 附件选择与 UTF-8 文本读取                            |
| 桌面 | `timer:schedule`                          | 1 秒语音域 tick                                      |
| 桌面 | `ui:globalEntry`                          | 全局入口 / 壳级悬浮球                                |
| 移动 | `apps:control`、`network:http`、`storage` | 同上；无附件 / 语音（H3）/ 定时器；供应商粘贴导入     |
| 移动 | `ui:globalEntry`                          | 全局入口 / 壳级悬浮球 / 设置面板                     |

AI 文本服务的调用方不需要新增权限：`host-api-call` 无权限位，准入由目标 API 声明与 Nest 白名单裁决。

## 开发与构建

> 包管理器一律 pnpm；`test:run` 而非 `test`。桌面产物默认写 `servers/assistant/desktop/.build/plugins/<appId>/`（移动写 `servers/assistant/mobile/.build/plugins/<appId>/`）。

### 桌面（`servers/assistant/desktop/`）

| 命令                                                   | 说明                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| `pnpm install`                                         | 安装依赖                                                             |
| `nsh check`                                            | TS 类型检查（生成 `.nsh/types`）                                     |
| `pnpm run dev`                                         | `build.js --watch`（前端重建沿用上次 wasm）                          |
| `pnpm run dev:host`                                    | 起真实桌面宿主（产物写 `.dev-host/plugins`）                         |
| `pnpm run build`                                       | `nsh build` → cargo（`wasm32-wasip3`，共享 crate）→ 产物写出并注入 wasmHash |
| `pnpm run build:frontend` / `build:rust`               | 分段构建（`bundle.js` / wasm）                                       |
| `pnpm run test:run`                                    | `nsh test`（纯逻辑 + 无头界面）                                      |
| `cargo test --manifest-path ../rust/plugin/Cargo.toml` | 共享 Rust crate native 单测                                          |

### 移动（`servers/assistant/mobile/`）

| 命令                | 说明                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| `pnpm install`      | 安装依赖                                                                               |
| `nsh check`         | TS 类型检查                                                                            |
| `pnpm run dev`      | `build.js --watch`                                                                     |
| `pnpm run build`    | `nsh build` → cargo（`wasm32-wasip3`，同一共享 crate）→ 产物写出并注入 `wasmHash`      |
| `pnpm run test:run` | `nsh test` 无头测试                                                                    |

### 测试

- **桌面 `nsh test`**（199 项）：纯逻辑 191（三家 provider / SSE / 流式 StreamFn / 本地 Agent 会话切换与多会话 / 提示词 / 记忆管理·工具·提取 / 工具运行时四档与急停 / 应用工具 / 加密 / 分享载荷 / 宿主适配映射 / i18n 完整性）+ 无头界面 8（启动取数与首次声明 / 流式增量 / 停止生成 / 工具确认 / 记忆页 / 设置抽屉与导出 / 设置面板贡献面窄白名单 / overlay 零调用 / 移动端主面降级）。
- **移动 `nsh test`**（3 项）：主面无附件/语音 + 粘贴导入供应商 / 设置面板窄白名单 / overlay 零调用。
- **Rust 单测**（72 个）：加密原语、store 映射与 schema、命令参数、默认陪伴会话守卫、记忆 / 审计、附件门禁、语音状态机与 tick、AI 文本服务（请求校验 / 供应商选择 / URL 归一 / 事件名 / 错误分类 / 白名单）。
- **未执行**：真实宿主窗口截图与明暗视觉核对、真实宿主 H1 事件通道端到端、真实手机扫码、移动真机（H7）；真实模型调用不作为 CI 必跑项，验收按 `docs/verification/assistant.md` 与 `DESIGN.md` 的缺口清单执行。

## 排障

| 现象                                    | 原因 / 处理                                                                                                                 |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 启动提示「Nest 本地加密密钥初始化失败」 | `assistant.crypto-init` 写库失败或旧库迁移失败。查宿主日志与 `assistant_crypto_key` 是否可写；v3 迁移会清空旧口令库，属预期 |
| 对话发送按钮不可用 / 点名缺供应商       | 未配置默认供应商或该供应商密钥槽为空。到设置 → 应用设置配置供应商并保存 Key                                                 |
| 记忆不参与注入                          | 只有 `confirmed` 且 global / 非 app 作用域的事实参与注入；待确认收件箱需先在记忆页确认                                      |
| 工具调用卡住                            | `write` / `danger` 需用户确认；用户停止后所有在途确认按拒绝结算                                                             |
| 应用工具全部不可用                      | 宿主未注入应用调用桥（缺 `apps:control`）或目标应用未运行；NSH 宿主 `apps.list` 目前不回传 `contributes.assistantTools`，`app.invoke.*` 目录为空（`app.list` / `app.open` / `monitor.snapshot` 可用） |
| 桌面语音开麦被拒                        | 语音服务 `com.wasmnest.speech` 未安装 / 未启用，或宿主定时器注册失败；查启动日志的 `voice degraded`                         |
| 移动导入提示不是有效分享链接            | 粘贴内容不是 `wasmnest://assistant-provider/v1/...` 载荷或版本不支持；让桌面重新生成；二维码超过 60 秒自动销毁              |
| 移动没有语音入口                        | 预期：NSH 移动宿主缺少插件侧流式音频采集面与宿主定时器（H3），不渲染语音入口，也不伪造可用                                   |
| 移动没有附件入口                        | 预期：附件仅桌面声明，移动清单不含 `assistant.attach-pick`                                                                  |
| 移动设置面板没有扫码按钮                | 预期：NSH 宿主无相机 / 二维码能力（H4），面板显式标注暂不可用并提供分享链接粘贴导入                                        |
| 悬浮球点击不展开对话                    | 预期：NSH 宿主把 `overlay` 贡献面装在 52pt 球体槽位且无「打开主面」通道，本版只渲染球体视觉；从工具栏全局入口打开整页      |
| 导出失败 / 设置面板没有导出按钮         | 导出只在主会话页设置抽屉经 `host.save_file` 提供（设置面板贡献面无该白名单）；Android 保存对话框平台显式不可用，失败可见     |
| 其他应用调用返回 `not-configured`       | 未配置唯一默认供应商，或 Base URL / 模型为空；去 Nest 设置配置供应商                                                        |
| 返回 `credential-missing` / `credential-unreadable` | 默认供应商缺 `provider:<id>` 密钥槽，或本地加密密钥未就绪；重新保存 API Key / 重开 Nest                        |
| 返回 `caller-denied`                    | 调用方不在 P0 白名单（仅 `com.wasmnest.lanbitou`）；新增消费方需评审并更新白名单与测试                                      |
| 返回 `busy`                             | 同一调用方已有活动生成；等当前流结束（或宿主总超时后释放）再试，不复用已结束的 streamId                                      |
| 生成中途收到宿主错误事件                | 供应商 401 / 429 / 非 SSE / 断流由宿主透传；调用方按宿主错误串映射文案，服务不自动重试、不切换供应商                        |
| 移动端调用无回复                        | 预期：移动总线回调不携带调用方身份，移动端 fail-closed 拒绝（不匿名放行）；宿主补齐身份通道后启用                            |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`
- 设计系统、动效清单与验证记录：`servers/assistant/DESIGN.md`
- 功能验收模板与实现记录：`docs/verification/assistant.md`
- 设计真源（平台仓）：`.scratch/2026-11-11-personal-assistant/spec.md`
- 语义记忆与工具风险口径：`servers/assistant/shared/memory/`、`servers/assistant/shared/tools/risk.ts`
- 语音识别服务：`servers/speech/`（本应用消费其 `capture-stream-*` 面）

## NSH 迁移说明（2026-12-19）

- 界面由 Vue + Vite + Tauri 依赖改为 NSH TSX：根 `desktop/App.tsx` / `mobile/App.tsx`（`mount(AssistantApp)`）、`nsh.json`、`theme.json`、`shared/` 共享界面与 signal store；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }` 与 `contributes.uiEvents: ["assistant:stream:*", "voice:state"]`。
- 共享核去除 `@earendil-works/pi-agent-core` / `pi-ai` 运行时依赖：本地 Agent 循环与事件流实现保留原事件协议、工具循环、四档风险确认与中止语义（原 6k+ 行逻辑测试迁移为 `nsh test` 纯逻辑用例）。Markdown 改由 NSH `TextView` 渲染；分享二维码改为纯 TS 矩阵 + NSH `Canvas`；设置面板 / 悬浮球为独立贡献面，按宿主启动参数 `surface` 渲染。
- 宿主调用收敛：`app.invoke` / `onPluginEvent` / `app.storage.*` / `app.backResult`；应用调用桥经 `host.call("apps.list"/"apps.invoke"/"apps.open")` 适配；导出经 `host.save_file`；`nsh.json` 的 `capabilities.host` 列出实际用到的名字。
- 已知缺口（详见 `DESIGN.md`）：悬浮球贡献面仅球体视觉（宿主无打开主面通道）；`apps.list` 不回传目标应用 `assistantTools`；移动端语音（H3）与扫码（H4）显式不可用/隐藏；移动真机受 H7 阻塞；真实宿主窗口视觉与真实 H1 事件通道端到端未验。
