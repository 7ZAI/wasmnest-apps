# 语音输入（`com.wasmnest.speech`）

语音识别服务：给平台内其他应用提供「音频字节 → 文本」的识别能力。桌面端与移动端都只提供远端通道：OpenAI 兼容的 `/v1/audio/transcriptions` 与讯飞实时语音转写 RTASR。**桌面端已取消本机识别**，不再安装模型、不再在宿主进程内推理；任何识别都经远端供应商服务完成。

本服务页不是听写产品：只负责远端配置、通道探测、元数据记录与诊断；真正的识别由其他应用经互调 API 或助手工具发起。

|           | 桌面                                             | 移动                                       |
| --------- | ------------------------------------------------ | ------------------------------------------ |
| 入口      | `desktop/App.tsx`（NSH TSX，共享界面 `shared/`） | `mobile/App.tsx`（NSH TSX，共享界面 `shared/`） |
| 插件形态  | `full`，`type: internal-business`（服务型 wasm） | 同左                                       |
| 宿主位置  | 系统服务页 `/speech`                             | 宿主「服务」页运行面                       |
| Rust 来源 | `rust/plugin` + 共享核 `rust/core`               | `mobile/rust` + 共享核 `rust/core`         |
| 产物      | `bundle.js` + `wasmnest_plugin_speech.wasm`      | 同名 `bundle.js` + `.wasm`（NSH 运行面）   |
| 通道      | 仅远端（OpenAI 兼容 / 讯飞 RTASR）               | 仅远端（OpenAI 兼容 / 讯飞 RTASR）         |

## 功能特性

### 识别通道

- **OpenAI 兼容远端**：`POST /v1/audio/transcriptions`，multipart 上传音频；桌面与移动都把 multipart 音频以 `bodyBase64` 交给宿主 `host.http_fetch` 发送。适配器支持 `openai-compatible` 与 `custom`；语种取 `remote.language`。
- **讯飞实时转写 RTASR**：桌面 `wss://` 流式、binary 帧直发、边采边出字；移动端使用官方 `ws://` 端点，提供 `speech.capture-start` / `push` / `stop` / `status` / `cancel` 采集会话命令。Rust 层按当前供应商选择流式或整段通道，并完成 Float32 → 重采样 → PCM16/WAV、分帧与实时文本合并；也保留 `speech.transcribe-remote` 的整段「提交 + 轮询」两段式任务。
- **无通道路由/回退**：服务只使用设置中的远端供应商；未启用、端点缺失或凭据不全时显性失败（`no-channel` / `provider-not-configured`），不会改道或静默降级。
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

- **桌面**：远端供应商 / 端点 / 模型 / 语种 / 凭据、就绪探测、分享二维码、诊断录音与识别记录；**不再有模式切换、本机模型卡片或模型下载**。
- **移动**：远端就绪状态与缺失项、扫码导入、供应商 / 端点 / 模型 / 语种 / 凭据配置、页内测试录音与识别结果、记录；常驻「本地识别不可用」说明。

## 使用方式

**桌面**：系统服务页打开「语音输入」→ 选择远端供应商，填端点、模型、语种与密钥（或讯飞 APPID / APIKey）→ 点通道探测确认就绪 → 用诊断录音验证。其他应用通过互调 API 使用正式听写。

**移动**：宿主「服务」页打开「语音输入」→ 从桌面分享二维码扫码导入，或手动配置远端供应商与凭据 → 就绪探测 → 用「测试验证」录一段话，讯飞通道可实时看到识别文字；之后由其他应用经跨应用调用面发起识别。

## 实现结构

### 工程布局

| 路径                                                             | 职责                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `rust/core/src/settings.rs`                                      | 双端设置模型、供应商 / 适配器校验与合并                                   |
| `rust/core/src/request.rs` / `audio.rs` / `error.rs`             | 远端请求构造、音频形状校验、错误分类                                       |
| `rust/core/src/xfyun/`                                           | 讯飞 RTASR 鉴权、帧格式、状态机、会话、错误映射、时长 / 音量限制           |
| `rust/core/src/mobile/`                                          | 移动端远端设置、multipart、响应归一、RTASR 任务状态机、记录与宿主时钟      |
| `rust/plugin/src/lib.rs`                                         | 桌面插件入口：激活订阅互调 topic、命令分派、WS 消息转发                    |
| `rust/plugin/src/api.rs`                                         | 互调 API 实现（提交 / 结果 / 取消 / 设置 / 探测 / 流式采集 / 记录）        |
| `rust/plugin/src/commands.rs`                                    | 页面命令分派                                                               |
| `rust/plugin/src/capture.rs`                                     | 诊断录音与讯飞流式采集链路                                                 |
| `rust/plugin/src/jobs.rs` / `remote.rs`                          | 识别任务管理与远端 OpenAI / 讯飞调用                                       |
| `rust/plugin/src/settings.rs` / `records.rs` / `replay_cache.rs` | 设置 KV、200 条记录 FIFO、失败音频缓存                                     |
| `mobile/rust/src/`                                               | 移动插件：远端设置 / 凭据加密 / 提交轮询 / 记录                            |
| `shared/SpeechApp.tsx`                                           | 双端根组件（桌面诊断 / 分享二维码；移动导入 / 设备录音缺口说明）           |
| `shared/store.ts`                                                | signal store：设置 / 探测 / 分享 / 100 ms 采集轮询 / 任务轮询 / 导入       |
| `shared/form.ts` / `validation.ts` / `speechShare.ts` / `qr.ts`  | 表单与校验、分享载荷解析、纯 TS QR 矩阵与画布规划                          |
| `shared/logic.ts` / `i18n/` / `shared/ui/`                           | 回执归一、错误分类、格式化、凭据密钥、文案与 styled 组件层                 |
| `desktop/` / `mobile/`                                           | NSH 入口 `App.tsx`、`nsh.json`、`theme.json`、`plugin.json`、构建脚本与测试 |

### 关键约定

- 共享核 `rust/core` 不依赖任何宿主 SDK：请求、解析、状态机与就绪判据都是纯逻辑，native 单测直测。
- 桌面与移动使用不同宿主编译目标：桌面 `wasm32-wasip3` 直出 Component；移动 `wasm32-unknown-unknown` + 组件化（`mobile/rust` 独立 crate）。`mobile/rust/getrandom-stub` 仅为组件化解码提供最小替身，凭据加密的随机源由前端注入。
- 服务不是转写历史库：记录只存长度与分类，音频 / 文本不落库、不进日志。
- 失败一律分类返回：`local-unavailable-on-mobile` / `provider-unsupported-on-mobile` / `egress-denied` / `clock-unavailable` / `audio-invalid` / `auth-failed` / `provider-not-configured` 等，不静默降级。

## 命令面与互调面

| 面                                 | 规模 | 说明                                                                                                                     |
| ---------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------ |
| 桌面命令（`contributes.commands`） | 14   | 设置 / 分享 / 记录 / 探测 / 任务 / 诊断录音 / 缓存重试                                                                    |
| 桌面互调 api                       | 12   | `speech.transcribe-submit` / `result` / `cancel`、设置、探测、`capture-stream-*`、`records-list`                          |
| 移动命令                           | 12   | `settings-get` / `settings-set` / `crypto-init` / `channels-probe` / `records-list` / `transcribe-remote` / `job-result` / `capture-start` / `capture-push` / `capture-stop` / `capture-status` / `capture-cancel` |
| 移动助手工具                       | 8    | `speech.transcribe-remote`（write）、`speech.transcribe-result`（read，轮询）、`speech.service-status`（read）、`speech.capture-start` / `push` / `stop` / `cancel`（write）、`speech.capture-status`（read） |

桌面命令按用途分：

| 用途        | 命令                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| 设置 / 分享 | `speech.settings-get`、`speech.settings-set`、`speech.share-create`                          |
| 通道 / 任务 | `speech.channels-probe`、`speech.test-submit`、`speech.job-result`、`speech.job-cancel`      |
| 流式采集    | `speech.capture-start`、`speech.capture-pull`、`speech.capture-stop`、`speech.capture-abort` |
| 缓存 / 记录 | `speech.replay-retry`、`speech.replay-clear`、`speech.records-list`                          |

移动端不暴露宿主诊断录音命令；页内测试录音在 WebView 内完成，统一走 `speech.capture-*` 采集会话，Rust 层按供应商选择讯飞流式或 OpenAI 兼容整段通道。本地 / 自动通道请求显性返回 `local-unavailable-on-mobile`。

## 数据与存储

| 数据       | 桌面                                       | 移动                                                            |
| ---------- | ------------------------------------------ | --------------------------------------------------------------- |
| 非敏感设置 | 插件 KV `speech.settings`                  | 插件 KV `speech.settings`                                       |
| 远端凭据   | 宿主 secret-store（`auth`）                | 插件 KV 密文（XChaCha20-Poly1305；密钥持久化 WebView 本地存储） |
| 识别记录   | 插件 KV `speech.records`，200 条 FIFO      | 同左                                                            |
| 音频缓存   | `.wasmnest/speech/replay`，24 小时 / 64 MB | 无（页内测试录音只在内存，不落盘）                              |

记录与设置均不包含音频与文本正文；凭据只以存在性 / `unreadable` 状态呈现。

## 权限

| 端   | 权限                        | 用途                              |
| ---- | --------------------------- | --------------------------------- |
| 桌面 | `audio:capture`、`audio:io` | 诊断录音 / 采集                   |
| 桌面 | `auth`                      | 宿主 secret-store 读写远端凭据    |
| 桌面 | `network:http`、`ws:client` | OpenAI 兼容 HTTP 与讯飞 WebSocket |
| 桌面 | `fs:read`、`fs:write`       | 音频缓存与导出                    |
| 桌面 | `storage`                   | 设置与记录                        |
| 移动 | `network:http`、`ws:client` | 远端 HTTP / 讯飞 WebSocket        |
| 移动 | `storage`、`bus`            | 设置 / 记录 / 凭据密文与跨应用调用事件 |

## 开发与构建

> 工具链为 `just` + Biome（Rust 原生，零 npm 依赖）；`nsh test` 为无头一次性执行。桌面产物默认写 `servers/speech/desktop/.build/plugins/<appId>/`。

### 桌面（`servers/speech/desktop/`）

| 命令                                                   | 说明                                                     |
| ------------------------------------------------------ | -------------------------------------------------------- |
| `nsh check`                                       | 类型检查                                                 |
| `node scripts/build.js --watch`                                         | `build.js --watch`                                       |
| `node scripts/dev-host.js`                                    | 起真实桌面宿主（产物写 `.dev-host/plugins`）             |
| `node scripts/build.js`                                       | nsh build → cargo（`wasm32-wasip3`）→ 产物写出并注入 wasmHash |
| `node scripts/build.js --frontend-only` / `--rust-only`               | 分段构建                                                 |
| `nsh test`                                    | `nsh test` 无头单测                                      |
| `cargo test --manifest-path ../rust/core/Cargo.toml`   | 共享核 native 单测                                       |
| `cargo test --manifest-path ../rust/plugin/Cargo.toml` | 桌面插件 native 单测                                     |

### 移动（`servers/speech/mobile/`）

| 命令                                         | 说明                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------- |
| `nsh check`                             | 类型检查                                                                            |
| `node scripts/build.js --watch`                               | `build.js --watch`（watch 构建）                                                    |
| `node scripts/build.js`                             | 移动端 `node scripts/build.js`（`nsh build` + cargo wasm）                         |
| `nsh test`                          | `nsh test` 无头单测                                                                 |
| `cargo test --manifest-path rust/Cargo.toml` | 移动插件 native 单测                                                                |

### 测试

- **桌面单测**（4 个文件）：入口契约、设置表单校验、采集生命周期、讯飞 i18n。
- **移动单测**（11 个文件）：激活 / 凭据密钥、扫码分享载荷、设置校验、服务页、测试录音、错误与格式化、i18n、manifest。
- **Rust 单测**：共享核 210 个（设置 / 音频 / 讯飞状态机 / 移动任务与响应归一）、桌面插件 18 个、移动插件 46 个。
- **真实宿主目验**：真实凭据 / 真实讯飞属于外网依赖，按服务页人工步骤验证。

## 排障

| 现象                               | 原因 / 处理                                                                                                               |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| 桌面提示 `no-channel`              | 远端供应商未启用、端点缺失或凭据不全；在服务页补齐后重新探测                                                              |
| 远端就绪显示 `missing-credentials` | 未保存 OpenAI API Key 或讯飞 APPID / APIKey；重新录入后探测                                                               |
| 讯飞返回 `clock-unavailable`       | 移动宿主未提供 `system.time_ms`；宿主时间不可用时无法生成握手签名，不伪造时间                                             |
| 移动端识别报 `audio-invalid`       | 只接受 16 kHz 单声道 16-bit PCM 或 PCM WAV，且不超过 8 MB；其他容器不做静默转码。页内测试录音自动生成合规 WAV             |
| 移动端授权后仍报未获得录音权限     | 宿主 WebView 会同时请求 `RECORD_AUDIO` 与 `MODIFY_AUDIO_SETTINGS`；Android 清单缺后者会让整批授权被拒。更新移动宿主后重试 |
| 讯飞连接失败                       | 移动端只支持 `ws://`（官方 RTASR 端点）；`wss://` 供应商移动端不支持                                                      |
| 分享二维码不可用 / 已消失          | 配置缺凭据或端点时不允许分享；二维码含凭据，确认后仅展示 60 秒，关闭即销毁，需重新生成                                    |
| 移动导入后提示凭据不可读           | WebView 本地存储不可用导致只有会话密钥；重新导入或录入，界面会显性提示密钥未持久化                                        |
| 记录页为空                         | 记录只在真实识别调用时写入；服务页自身的配置 / 探测不产生识别记录                                                         |
| 桌面诊断有实时文本、调用方没有     | 诊断与正式听写共用采集链路但入口独立；调用方需经互调 API / 助手工具发起任务                                               |

## NSH 迁移说明（2026-12-19）

- 界面由 Vue + Vite 改为 NSH TSX（入口根 `App.tsx` + `nsh.json` + `theme.json`，产物 `bundle.js`）；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- 桌面分享二维码改为纯 TS 矩阵编码（`shared/qr.ts`，byte 模式 / 纠错 M） + NSH `Canvas` 绘制，保留风险确认、60 秒倒计时自动销毁与手动关闭；`speech.share-create` 命令不变。
- 桌面诊断录音通过 `speech.capture-start` / `capture-pull`（100 ms）/ `capture-stop` / `capture-abort` 驱动，`setActive(false)` 暂停轮询，`cleanup` 时中止并释放；任务轮询 600 ms。
- 移动端凭据密钥持久化从 WebView `localStorage` 改为 `app.storage.get/set`（`nsh.json` 声明），启动时调用 `speech.crypto-init`；存储不可用时显示仅本次会话有效。
- 移动端分享导入：扫码入口显式标注暂不可用（H4），保留粘贴 `wasmnest://speech-remote/v2/...` 分享链接 → 预览 → 确认导入并启用；保存携带 nonce。
- 移动端页内测试录音：宿主无麦克风采集能力（H3），页面显式展示「当前平台不支持页内测试录音」，保留设置 / 探测 / 记录可用；不再使用 `getUserMedia` / `AudioContext`。
- 已知缺口：真实宿主窗口截图 / 明暗视觉核对未在本机执行；真实手机扫码未验证；移动真机验收受 Android 嵌套 `AppView`（H7）平台前置阻塞。
- NSH 无需新增权限：`nsh.json` 的 `capabilities.host` 仅有 `app.invoke` / `app.backResult` / `route`（移动另有 `app.storage.get/set`）；`plugin.json` 权限集合保持不变。

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`
- 版本变更：`servers/speech/CHANGELOG.md`
- 语音输入作为服务而非应用、跨端配置共享：`GLOSSARY.md` 与 `docs/adr/`
- 扫码：NSH 宿主无相机 / 扫码能力（H4），移动端显式不可用；旧 Vue 共享扫码栈已随 Tauri 退役删除。
