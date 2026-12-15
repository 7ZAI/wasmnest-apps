# Nest AI 助手（`com.wasmnest.assistant`）

系统级个人助手：情感陪伴对话 + 应用调度执行，独立于 BedCode。AI 语义全部在应用内，宿主只提供应用调用桥（`apps:control`）与全局入口；桌面与移动共用同一个 Rust crate 与 TS 共享核，界面按端做宿主适配。

|           | 桌面                                                                                       | 移动                                                         |
| --------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| 入口      | `src/entry.ts` → `mountApp` / `mountOverlay` / `mountSettings`                             | `src/index.ts` → `activate` / `deactivate` / `mountOverlay` / `mountSettings` |
| 插件形态  | `full`，`type: internal-business`（服务型 wasm）                                           | 同左                                                         |
| 宿主位置  | 全局入口「Nest AI 助手」→ `/nest` 整页；壳级悬浮球（`globalOverlay`）；宿主设置 → 应用设置 | 宿主「服务」页打开运行面；壳级悬浮球（`globalOverlay`，快捷入口）；宿主设置 → 应用设置 |
| Rust 来源 | `rust/plugin`（共享 crate）                                                                | `rust/plugin`（`wasmnest.sharedRustManifest` 指向它）        |
| 产物      | `wasmnest_plugin_assistant.wasm`                                                           | 同一份 `.wasm`                                               |
| 端差异    | 壳级悬浮球（小窗对话）/ 附件 / 语音输入 / 供应商分享二维码                                 | 壳级悬浮球（快捷入口）/ 语音输入（WebView 录音 + 语音服务转写）/ 无附件；扫码导入供应商，输入框带键盘避让 |

## 功能特性

### 对话

- **三家方言**：OpenAI 兼容、Anthropic Messages、Gemini `streamGenerateContent?alt=sse` 并存；请求构造与 SSE 事件映射全部收敛在 `shared/providers/`，UI 无供应商分支。
- **流式对话**：`assistant.chat-stream` 由 Rust 校验请求形状后经宿主 `host.http_fetch` raw 流式透传；SSE 语义在前端解析，增量渲染，思考内容可折叠。
- **pi agent 循环**：嵌入 `@earendil-works/pi-agent-core@1.5.0` + `pi-ai`（精确版本钉死），支持工具调用、多轮循环、中止与错误重试。`StreamFn` 不抛异常——网络 / 鉴权 / 流中断 / 用户中止统一编码为协议 `error` 事件。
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
- **语音输入（移动）**：在宿主 WebView 内按 16 kHz 单声道 PCM 录音，经应用调用桥把 WAV 交给语音服务的 `speech.transcribe-remote`，讯飞任务轮询 `speech.job-result`；麦克风按钮、录音计时与转写 spinner，识别结果同样回填输入框、不自动发送。语音服务未运行 / 未配置时错误行点名原因。

### 供应商与密钥

- 供应商统一存 `assistant_providers`（name / API style / base URL / model / 是否默认），API Key 只存保险库密钥槽（`provider:<id>`），**不进供应商表**。
- 本地加密：XChaCha20-Poly1305；密钥由前端 `crypto.getRandomValues` 生成 256-bit 随机值，经 `assistant.crypto-init` 首次落库，激活时自动载入进程内存，用户无需解锁。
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
- 移动扫码导入：解析后展示供应商 / Base URL / 模型核对摘要，确认后写入并设为默认；导入失败不写半配置，回滚保持原状态。
- 移动输入框接入宿主键盘信息做键盘避让；设置面板与桌面共用 `AssistantSettingsPanel`（供应商、动效、上下文条数、摘要阈值）。

### 数据管理

- 会话、消息、记忆、审计、供应商、设置均自持于插件私有库；`assistant.export` 导出会话元数据 + 已确认记忆明文 + 审计摘要（**密钥不导出**），清空数据需确认且保留本地加密密钥。

## 使用方式

**桌面**：首次从全局入口或悬浮球打开 → 设置 → 应用设置 → 配置供应商（Base URL / 模型 / API Key）→ 回到对话开始聊天。点击悬浮球可展开壳级常驻小窗，小窗头部可拖动改变位置；「展开整页」进入 `/nest`。记忆 / 审计在对话侧栏的覆盖式页面，导出在设置面板内。

**移动**：宿主「服务」页打开「Nest AI 助手」→ 首次先配置供应商与模型 → 返回对话；供应商可从桌面分享二维码扫码导入。设置页由宿主「设置 → 应用设置」挂载。

## 实现结构

### 工程布局

| 路径                                                  | 职责                                                                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `shared/agent/`                                       | pi agent 循环与 `StreamFn` 契约                                                                                                    |
| `shared/chat/session.ts`                              | 会话编排：前置校验、流式发送、上下文恢复、摘要、记忆提取、会话管理                                                                 |
| `shared/providers/`                                   | OpenAI 兼容 / Anthropic / Gemini 方言适配、SSE 解析与错误映射                                                                      |
| `shared/memory/`                                      | 记忆提取 / 注入预算 / 管理面逻辑                                                                                                   |
| `shared/tools/`                                       | 工具目录、四档风险、运行时、审计、应用工具、记忆工具                                                                               |
| `shared/components/`                                  | 双端同构 UI：ChatView / AssistantOverlay / AssistantSettingsPanel / MemoryView / AuditView / QuickPanel / NestMascot / Composer 等 |
| `shared/crypto.ts` / `provider-share.ts` / `types.ts` | 加密封装、分享载荷编解码、共享类型与默认常量                                                                                       |
| `desktop/src/entry.ts`                                | 整页 `mountApp`、壳级浮层 `mountOverlay`、设置面板 `mountSettings`                                                                 |
| `desktop/src/components/ProviderSharePanel.vue`       | 桌面供应商分享二维码                                                                                                               |
| `mobile/src/index.ts` / `settings.ts`                 | 移动运行面激活与设置面板                                                                                                           |
| `mobile/src/components/`                              | AssistantSurface / ProviderImportPanel / ScanPanel                                                                                 |
| `rust/plugin/src/`                                    | `lib.rs` 命令分派 / `store.rs` 数据底座 / `crypto.rs` / `chat.rs` / `ai_service.rs` / `attach.rs` / `audit.rs` / `voice/` / `tick.rs` / `export.rs` |
| `rust/getrandom-stub/`                                | 移动组件化构建的 `getrandom` 最小替身（本 crate 从不调用随机源）                                                                   |

### 关键约定

- 共享核 `shared/` 不感知端：命令调用 `invoke`、事件订阅 `subscribe`、偏好 `prefs` 都由端侧注入；桌面用 Tauri `listen` 订阅 `assistant:stream:*`，移动用 SDK 事件面。
- 共享 Rust crate 不属于任何一端：桌面按 `wasm32-wasip3` 直出 Component；移动按 `wasm32-unknown-unknown` + 组件化构建，两端源码同一份。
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
| 移动 | `apps:control`、`network:http`、`storage` | 同上；语音经应用调用桥转写（无附件 / 定时器）        |
| 移动 | `ui:globalEntry`                          | 全局入口 / 壳级悬浮球 / 设置面板                     |

AI 文本服务的调用方不需要新增权限：`host-api-call` 无权限位，准入由目标 API 声明与 Nest 白名单裁决。

## 开发与构建

> 包管理器一律 pnpm；`test:run` 而非 `test`。桌面产物默认写 `servers/assistant/desktop/.build/plugins/<appId>/`。

### 桌面（`servers/assistant/desktop/`）

| 命令                                                   | 说明                                                                 |
| ------------------------------------------------------ | -------------------------------------------------------------------- |
| `pnpm install`                                         | 安装依赖                                                             |
| `pnpm run dev`                                         | `build.js --watch`                                                   |
| `pnpm run dev:host`                                    | 起真实桌面宿主（产物写 `.dev-host/plugins`）                         |
| `pnpm run build`                                       | vite → cargo（`wasm32-wasip3`，共享 crate）→ 产物写出并注入 wasmHash |
| `pnpm run build:frontend` / `build:rust`               | 分段构建                                                             |
| `pnpm run test:run`                                    | vitest 单测                                                          |
| `cargo test --manifest-path ../rust/plugin/Cargo.toml` | 共享 Rust crate native 单测                                          |
| `pnpm run preview` / `capture:preview`                 | 悬浮界面截图 / 预览工具，不进入产品产物                              |

### 移动（`servers/assistant/mobile/`）

| 命令                | 说明                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| `pnpm install`      | 安装依赖                                                                               |
| `pnpm run dev`      | SDK dev-shell（命令走 mock，不跑 WASM）                                                |
| `pnpm run build`    | 直接调平台仓 `wasmnest-mobile/scripts/plugin-build.js --plugin com.wasmnest.assistant` |
| `pnpm run test:run` | vitest 单测                                                                            |

### 测试

- **桌面单测**（32 个文件）：入口与浮层契约、会话主链路、三家 provider、SSE 切包、多会话 / 切换 / 摘要、提示词、记忆管理 / 工具 / 提取、工具运行时、应用工具、附件、语音、分享面板、设置面板、键盘与触控样式守卫。
- **移动单测**（12 个文件）：激活、运行面、设置面板、扫码导入、键盘避让、语音输入、壳级浮球装载、i18n key。
- **Rust 单测**（72 个）：加密原语、store 映射与 schema、命令参数、默认陪伴会话守卫、记忆 / 审计、附件门禁、语音状态机与 tick、AI 文本服务（请求校验 / 供应商选择 / URL 归一 / 事件名 / 错误分类 / 白名单）。
- **E2E**：当前无 `assistant.spec.ts`；真实模型调用不作为 CI 必跑项，验收按 `docs/verification/assistant.md` 的人工步骤执行。

## 排障

| 现象                                    | 原因 / 处理                                                                                                                 |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 启动提示「Nest 本地加密密钥初始化失败」 | `assistant.crypto-init` 写库失败或旧库迁移失败。查宿主日志与 `assistant_crypto_key` 是否可写；v3 迁移会清空旧口令库，属预期 |
| 对话发送按钮不可用 / 点名缺供应商       | 未配置默认供应商或该供应商密钥槽为空。到设置 → 应用设置配置供应商并保存 Key                                                 |
| 记忆不参与注入                          | 只有 `confirmed` 且 global / 非 app 作用域的事实参与注入；待确认收件箱需先在记忆页确认                                      |
| 工具调用卡住                            | `write` / `danger` 需用户确认；用户停止后所有在途确认按拒绝结算                                                             |
| 应用工具全部不可用                      | 宿主未注入应用调用桥（缺 `apps:control`），或目标应用未声明该工具 / 未运行；错误会点名缺什么                                |
| 桌面语音开麦被拒                        | 语音服务 `com.wasmnest.speech` 未安装 / 未启用，或宿主定时器注册失败；查启动日志的 `voice degraded`                         |
| 移动扫码导入失败                        | 二维码已超过 60 秒被销毁、不是 `wasmnest://assistant-provider/` 载荷、或载荷版本不支持；让桌面重新生成                      |
| 移动没有语音入口                        | 宿主未注入应用调用桥（缺 `apps:control`），或语音服务未安装 / 未运行；入口按桥能力显性隐藏，不会假装可用                    |
| 移动没有附件入口                        | 预期：附件仅桌面声明，移动清单不含 `assistant.attach-pick`                                                                  |
| 其他应用调用返回 `not-configured`       | 未配置唯一默认供应商，或 Base URL / 模型为空；去 Nest 设置配置供应商                                                        |
| 返回 `credential-missing` / `credential-unreadable` | 默认供应商缺 `provider:<id>` 密钥槽，或本地加密密钥未就绪；重新保存 API Key / 重开 Nest                        |
| 返回 `caller-denied`                    | 调用方不在 P0 白名单（仅 `com.wasmnest.lanbitou`）；新增消费方需评审并更新白名单与测试                                      |
| 返回 `busy`                             | 同一调用方已有活动生成；等当前流结束（或宿主总超时后释放）再试，不复用已结束的 streamId                                      |
| 生成中途收到宿主错误事件                | 供应商 401 / 429 / 非 SSE / 断流由宿主透传；调用方按宿主错误串映射文案，服务不自动重试、不切换供应商                        |
| 移动端调用无回复                        | 预期：移动总线回调不携带调用方身份，移动端 fail-closed 拒绝（不匿名放行）；宿主补齐身份通道后启用                            |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`
- 功能验收模板与实现记录：`docs/verification/assistant.md`
- 设计真源（平台仓）：`.scratch/2026-11-11-personal-assistant/spec.md`
- 语义记忆与工具风险口径：`servers/assistant/shared/memory/`、`servers/assistant/shared/tools/risk.ts`
- 语音识别服务：`servers/speech/`（本应用消费其 `capture-stream-*` 面）
