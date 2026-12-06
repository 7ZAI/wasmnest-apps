# 语音输入（`com.wasmnest.speech`）

语音识别服务：给平台内其他应用提供「音频字节 → 文本」的识别能力。桌面走本地 `host-stt`（whisper.cpp，离线）与远端 OpenAI 兼容 / 讯飞实时转写；移动宿主没有 `host-audio` / `host-stt`，只提供远端通道，本地请求显性拒绝而不静默改道。

本服务页不是听写产品：只负责配置、模型管理、通道探测、元数据记录与诊断；真正的识别由其他应用经互调 API 或助手工具发起。

|           | 桌面                                             | 移动                                       |
| --------- | ------------------------------------------------ | ------------------------------------------ |
| 入口      | `src/entry.ts` → `mountApp`                      | `src/index.ts` → `activate` / `deactivate` |
| 插件形态  | `full`，`type: internal-business`（服务型 wasm） | 同左                                       |
| 宿主位置  | 系统服务页 `/speech`                             | 宿主「服务」页运行面                       |
| Rust 来源 | `rust/plugin` + 共享核 `rust/core`               | `mobile/rust` + 共享核 `rust/core`         |
| 产物      | `wasmnest_plugin_speech.wasm`                    | 同名 `.wasm`（移动组件化）                 |
| 通道      | 本地 + 远端（OpenAI 兼容 / 讯飞 RTASR）          | 仅远端；无本地识别                         |

## 功能特性

### 识别通道

- **本地 `host-stt`（仅桌面）**：whisper.cpp 离线识别，16 kHz 单声道 16-bit PCM；模型由宿主管理，服务页提供模型列表、下载、状态轮询与移除。
- **OpenAI 兼容远端**：`POST /v1/audio/transcriptions`，multipart 上传音频；桌面与移动都把 multipart 音频以 `bodyBase64` 交给宿主 `host.http_fetch` 发送。适配器支持 `openai-compatible` 与 `custom`。
- **讯飞实时转写 RTASR**：桌面 `wss://` 流式、binary 帧直发、边采边出字；移动端使用官方 `ws://` 端点，提供 `speech.capture-start` / `push` / `stop` / `status` / `cancel` 采集会话命令。Rust 层按当前供应商选择流式或整段通道，并完成 Float32 → 重采样 → PCM16/WAV、分帧与实时文本合并；也保留 `speech.transcribe-remote` 的整段「提交 + 轮询」两段式任务。
- **通道路由**：`auto` / `local-only` / `remote-only` 三种模式。`auto` 只在请求开始前选一次：本地已启用且模型已安装 → 本地，否则远端已配置 → 远端，两者都不可用才显性失败；**一旦选中本地，本地失败不回退云端**（静默上传音频是安全红线）。
- **通道探测与就绪**：返回 `not-enabled` / `not-configured` / `missing-credentials` / `clock-unavailable` / `ready` / `last-failed`，逐项列出缺失条件。
- **凭据**：桌面远端密钥走宿主 secret-store（`auth` 权限）；移动端 OpenAI API Key 与讯飞 APPID / APIKey 以应用自持随机密钥 + XChaCha20-Poly1305 加密后存插件私有 KV，命令、日志、记录与界面均不回显明文。

### 流式听写与诊断

- **桌面诊断录音**：服务页的录音 / 试识别与调用方正式听写共用同一条 `capture-stream-*` 链路；实时文本包含已定稿段与未定稿尾串，100 ms 拉取周期，首个字符可见目标 800 ms。
- **移动测试验证**：服务页在宿主 WebView 内请求麦克风，把原始 Float32 样本按 200 ms 分片交给 Rust 采集会话（上限 60 秒）；Rust 层按当前供应商选择讯飞流式或 OpenAI 兼容整段通道，并完成重采样、PCM16 / WAV 编码与文本合并。讯飞录音中实时显示已定稿与未定稿文字，OpenAI 兼容在停止后显示结果。音频只留在内存，不落盘。录音权限被拒、无麦克风、无音频与识别失败分别给出显性提示。
- **音频缓存重试**：失败会话的 PCM 临时缓存 24 小时 / 64 MB（`.wasmnest/speech/replay`），可按会话 `replay-retry` 或 `replay-clear`；缓存是诊断辅助，不是转写历史库。
- **不自动发送、不自动重试**：识别结果只回给调用方，是否采用由调用方决定。
- **记录**：最近 200 条元数据（时间 / 通道 / 供应商 / 模型 / 语种 / 音频字节 / 文本字符数 / 耗时 / 错误分类 / 调用方标签），**不存音频与文本**。

### 跨端配置共享

- **桌面生成分享二维码**：把当前远端配置编码为 `wasmnest://speech-remote/v2/<base64url(JSON)>`，同时支持 OpenAI 兼容与讯飞 RTASR；v1 旧载荷仍可导入。载荷包含凭据，只在用户确认后临时展示，关闭或 60 秒后销毁。
- **移动扫码导入**：解析后展示供应商 / 端点 / 模型 / 语种核对摘要，一键写入并启用远端通道；凭据自动加密保存。导入不限同一网络，长期免重复扫码。
- **移动限制**：WebSocket 只支持 `ws://`；讯飞只接受 16 kHz 单声道 16-bit PCM 或 PCM WAV，其他容器显性返回 `audio-invalid`，不做静默转码；单次音频上限 8 MB（约 262 秒）。
- **移动时钟**：插件自身没有系统时钟，经移动 SDK `HostConfig::CurrentTimeMs`（`system.time_ms`）读取宿主 Unix 毫秒，用于讯飞握手签名与记录时间；宿主时间不可用时显性返回 `clock-unavailable`。

### 服务页

- **桌面**：通道状态、模式切换、本地模型卡片、远端供应商 / 端点 / 模型 / 语种 / 凭据、分享二维码、探测与录音诊断、识别记录。
- **移动**：远端就绪状态与缺失项、扫码导入、供应商 / 端点 / 模型 / 语种 / 凭据配置、页内测试录音与识别结果、记录；常驻「本地识别不可用」说明。

## 使用方式

**桌面**：系统服务页打开「语音输入」→ 选择模式（自动 / 仅本地 / 仅远端）→ 本地模式先下载模型；远端模式填端点、模型与密钥（或讯飞 APPID / APIKey）→ 点通道探测确认就绪 → 用诊断录音验证。其他应用通过互调 API 使用正式听写。

**移动**：宿主「服务」页打开「语音输入」→ 从桌面分享二维码扫码导入，或手动配置远端供应商与凭据 → 就绪探测 → 用「测试验证」录一段话，讯飞通道可实时看到识别文字；之后由其他应用经跨应用调用面发起识别。

## 实现结构

### 工程布局

| 路径                                                             | 职责                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `rust/core/src/settings.rs`                                      | 双端设置模型、模式 / 供应商 / 适配器校验与合并                             |
| `rust/core/src/route.rs`                                         | 通道路由：auto / local-only / remote-only 与不可用判定                     |
| `rust/core/src/request.rs` / `audio.rs` / `error.rs`             | 远端请求构造、音频形状校验、错误分类                                       |
| `rust/core/src/xfyun/`                                           | 讯飞 RTASR 鉴权、帧格式、状态机、会话、错误映射、时长 / 音量限制           |
| `rust/core/src/mobile/`                                          | 移动端远端设置、multipart、响应归一、RTASR 任务状态机、记录与宿主时钟      |
| `rust/plugin/src/lib.rs`                                         | 桌面插件入口：激活订阅互调 topic、命令分派、WS 消息转发                    |
| `rust/plugin/src/api.rs`                                         | 互调 API 实现（提交 / 结果 / 取消 / 设置 / 模型 / 探测 / 流式采集 / 记录） |
| `rust/plugin/src/commands.rs`                                    | 页面命令分派                                                               |
| `rust/plugin/src/capture.rs`                                     | 诊断录音与流式采集链路                                                     |
| `rust/plugin/src/jobs.rs` / `remote.rs`                          | 识别任务管理与远端 OpenAI / 讯飞调用                                       |
| `rust/plugin/src/settings.rs` / `records.rs` / `replay_cache.rs` | 设置 KV、200 条记录 FIFO、失败音频缓存                                     |
| `mobile/rust/src/`                                               | 移动插件：远端设置 / 凭据加密 / 提交轮询 / 记录                            |
| `desktop/src/views/SpeechView.vue`                               | 桌面服务页（配置 / 模型 / 分享 / 探测 / 诊断 / 记录）                      |
| `desktop/src/composables/useSpeechService.ts`                    | 桌面取数与动作、100 ms 采集轮询                                            |
| `mobile/src/components/SpeechSurface.vue`                        | 移动服务页（扫码导入 / 远端配置 / 记录）                                   |
| `mobile/src/utils/credentialKey.ts`                              | 移动凭据密钥持久化与降级                                                   |

### 关键约定

- 共享核 `rust/core` 不依赖任何宿主 SDK：请求、解析、状态机与路由判据都是纯逻辑，native 单测直测。
- 桌面与移动使用不同宿主编译目标：桌面 `wasm32-wasip3` 直出 Component；移动 `wasm32-unknown-unknown` + 组件化（`mobile/rust` 独立 crate）。`mobile/rust/getrandom-stub` 仅为组件化解码提供最小替身，凭据加密的随机源由前端注入。
- 服务不是转写历史库：记录只存长度与分类，音频 / 文本不落库、不进日志。
- 失败一律分类返回：`local-unavailable-on-mobile` / `provider-unsupported-on-mobile` / `egress-denied` / `clock-unavailable` / `audio-invalid` / `auth-failed` / `provider-not-configured` 等，不静默降级。

## 命令面与互调面

| 面                                 | 规模 | 说明                                                                                                                     |
| ---------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------ |
| 桌面命令（`contributes.commands`） | 18   | 设置 / 分享 / 模型 / 记录 / 探测 / 任务 / 诊断录音 / 缓存重试                                                            |
| 桌面互调 api                       | 15   | `speech.transcribe-submit` / `result` / `cancel`、设置、模型、探测、`capture-stream-*`、`records-list`                   |
| 移动命令                           | 12   | `settings-get` / `settings-set` / `crypto-init` / `channels-probe` / `records-list` / `transcribe-remote` / `job-result` / `capture-start` / `capture-push` / `capture-stop` / `capture-status` / `capture-cancel` |
| 移动助手工具                       | 8    | `speech.transcribe-remote`（write）、`speech.transcribe-result`（read，轮询）、`speech.service-status`（read）、`speech.capture-start` / `push` / `stop` / `cancel`（write）、`speech.capture-status`（read） |

桌面命令按用途分：

| 用途        | 命令                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| 设置 / 分享 | `speech.settings-get`、`speech.settings-set`、`speech.share-create`                          |
| 模型        | `speech.models-list`、`speech.model-download`、`speech.model-status`、`speech.model-remove`  |
| 通道 / 任务 | `speech.channels-probe`、`speech.test-submit`、`speech.job-result`、`speech.job-cancel`      |
| 流式采集    | `speech.capture-start`、`speech.capture-pull`、`speech.capture-stop`、`speech.capture-abort` |
| 缓存 / 记录 | `speech.replay-retry`、`speech.replay-clear`、`speech.records-list`                          |

移动端不暴露本地模型与宿主诊断录音命令；页内测试录音在 WebView 内完成，统一走 `speech.capture-*` 采集会话，Rust 层按供应商选择讯飞流式或 OpenAI 兼容整段通道。本地 / 自动通道请求显性返回 `local-unavailable-on-mobile`。

## 数据与存储

| 数据       | 桌面                                       | 移动                                                            |
| ---------- | ------------------------------------------ | --------------------------------------------------------------- |
| 非敏感设置 | 插件 KV `speech.settings`                  | 插件 KV `speech.settings`                                       |
| 远端凭据   | 宿主 secret-store（`auth`）                | 插件 KV 密文（XChaCha20-Poly1305；密钥持久化 WebView 本地存储） |
| 识别记录   | 插件 KV `speech.records`，200 条 FIFO      | 同左                                                            |
| 音频缓存   | `.wasmnest/speech/replay`，24 小时 / 64 MB | 无（页内测试录音只在内存，不落盘）                              |
| 本地模型   | 由宿主 `host-stt` 管理                     | 无                                                              |

记录与设置均不包含音频与文本正文；凭据只以存在性 / `unreadable` 状态呈现。

## 权限

| 端   | 权限                        | 用途                                   |
| ---- | --------------------------- | -------------------------------------- |
| 桌面 | `audio:capture`、`audio:io` | 诊断录音 / 采集                        |
| 桌面 | `stt:infer`、`stt:model`    | 本地识别与模型管理                     |
| 桌面 | `auth`                      | 宿主 secret-store 读写远端凭据         |
| 桌面 | `network:http`、`ws:client` | OpenAI 兼容 HTTP 与讯飞 WebSocket      |
| 桌面 | `fs:read`、`fs:write`       | 音频缓存与导出                         |
| 桌面 | `storage`                   | 设置与记录                             |
| 移动 | `network:http`、`ws:client` | 远端 HTTP / 讯飞 WebSocket             |
| 移动 | `storage`、`bus`            | 设置 / 记录 / 凭据密文与跨应用调用事件 |

## 开发与构建

> 包管理器一律 pnpm；`test:run` 而非 `test`。桌面产物默认写 `servers/speech/desktop/.build/plugins/<appId>/`。

### 桌面（`servers/speech/desktop/`）

| 命令                                                   | 说明                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- |
| `pnpm install`                                         | 安装依赖                                                 |
| `pnpm run dev`                                         | `build.js --watch`                                       |
| `pnpm run dev:host`                                    | 起真实桌面宿主（产物写 `.dev-host/plugins`）             |
| `pnpm run build`                                       | vite → cargo（`wasm32-wasip3`）→ 产物写出并注入 wasmHash |
| `pnpm run build:frontend` / `build:rust`               | 分段构建                                                 |
| `pnpm run test:run`                                    | vitest 单测                                              |
| `cargo test --manifest-path ../rust/core/Cargo.toml`   | 共享核 native 单测                                       |
| `cargo test --manifest-path ../rust/plugin/Cargo.toml` | 桌面插件 native 单测                                     |

### 移动（`servers/speech/mobile/`）

| 命令                                         | 说明                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `pnpm install`                               | 安装依赖                                                                            |
| `pnpm run dev`                               | SDK dev-shell（命令走 mock，不跑 WASM）                                             |
| `pnpm run build`                             | 直接调平台仓 `wasmnest-mobile/scripts/plugin-build.js --plugin com.wasmnest.speech` |
| `pnpm run test:run`                          | vitest 单测                                                                         |
| `cargo test --manifest-path rust/Cargo.toml` | 移动插件 native 单测                                                                |

### 测试

- **桌面单测**（4 个文件）：入口契约、设置表单校验、采集生命周期、讯飞 i18n。
- **移动单测**（11 个文件）：激活 / 凭据密钥、扫码分享载荷、设置校验、服务页、测试录音、错误与格式化、i18n、manifest。
- **Rust 单测**：共享核 206 个（设置 / 路由 / 音频 / 讯飞状态机 / 移动任务与响应归一）、桌面插件 18 个、移动插件 40 个。
- **E2E**：当前无 `speech.spec.ts`；真实凭据 / 真实讯飞 / 本地模型下载属于外网依赖，按服务页人工步骤验证。

## 排障

| 现象                               | 原因 / 处理                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 本地通道不可用                     | 桌面未安装模型或宿主未装配 `host-stt`；先下载模型并确认宿主能力。移动端没有本地识别，属预期                               |
| 远端就绪显示 `missing-credentials` | 未保存 OpenAI API Key 或讯飞 APPID / APIKey；重新录入后探测                                                               |
| 讯飞返回 `clock-unavailable`       | 移动宿主未提供 `system.time_ms`；宿主时间不可用时无法生成握手签名，不伪造时间                                             |
| 移动端识别报 `audio-invalid`       | 只接受 16 kHz 单声道 16-bit PCM 或 PCM WAV，且不超过 8 MB；其他容器不做静默转码。页内测试录音自动生成合规 WAV             |
| 移动端授权后仍报未获得录音权限     | 宿主 WebView 会同时请求 `RECORD_AUDIO` 与 `MODIFY_AUDIO_SETTINGS`；Android 清单缺后者会让整批授权被拒。更新移动宿主后重试 |
| 讯飞连接失败                       | 移动端只支持 `ws://`（官方 RTASR 端点）；`wss://` 供应商移动端不支持                                                      |
| 分享二维码不可用 / 已消失          | 配置缺凭据或端点时不允许分享；二维码含凭据，确认后仅展示 60 秒，关闭即销毁，需重新生成                                    |
| 移动导入后提示凭据不可读           | WebView 本地存储不可用导致只有会话密钥；重新导入或录入，界面会显性提示密钥未持久化                                        |
| 记录页为空                         | 记录只在真实识别调用时写入；服务页自身的配置 / 探测不产生识别记录                                                         |
| 桌面诊断有实时文本、调用方没有     | 诊断与正式听写共用采集链路但入口独立；调用方需经互调 API / 助手工具发起任务                                               |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`
- 版本变更：`servers/speech/CHANGELOG.md`
- 语音输入作为服务而非应用、跨端配置共享：`GLOSSARY.md` 与 `docs/adr/`
- 共享扫码栈：`shared/qr-scanner/`
