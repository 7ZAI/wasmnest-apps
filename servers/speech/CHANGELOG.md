# Changelog

## [Unreleased]

### 变更

- NSH 迁移（双端）：桌面与移动界面统一为 NSH TSX（共享 `shared/`，入口根 `App.tsx` + `nsh.json` + `theme.json`），`nsh build` 产出 `bundle.js`；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- 分享二维码改为纯 TS 矩阵编码（`shared/qr.ts`）+ NSH `Canvas` 绘制（移除 `qrcode` DOM 依赖），保留确认、60 秒销毁与关闭。
- 桌面诊断录音由 NSH store 驱动 100 ms 拉取，`setActive(false)` 暂停、`cleanup` 中止；移动端凭据密钥改存 `app.storage`。
- 移动端增加分享链接粘贴导入（预览 → 确认 → 启用）；页内测试录音与扫码入口因平台能力缺口显式提示不可用，不再使用 `getUserMedia` / `AudioContext`。
- Rust SDK 依赖切到已发布 `wasmnest-plugin-api(-mobile) =0.0.5`。

### 移除

- 旧 Vue/Vite 前端链（`entry.ts`、`index.ts`、Vue 组件、`preview/`、Vite/Vitest 配置与 `qrcode` / Vue / Tauri 依赖）。

### 已知缺口

- 移动端页内测试录音（H3）与扫码导入（H4）待宿主能力落地；真实手机扫码未验证。
- 真实宿主窗口截图 / 明暗两套视觉核对未在本机执行（仅无头验证）；移动真机验收受 Android 嵌套 `AppView` 阻塞。

本文件记录 **Speech**（`com.wasmnest.speech`）的版本变更。桌面与移动端共用同一版本号与发布 tag。

- 版本真源：`servers/speech/{desktop,mobile}/plugin.json` 的 `version`，双端必须一致。
- 发布 tag：`speech-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md) §2。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 移除

- 桌面端取消本机识别：删除 `local` 设置（启用 / 模型 / 语种）、`mode`（`local-only` / `auto` / `remote-only`）、模型清单 / 下载 / 状态 / 删除命令与互调 API，以及服务页的模型管理 UI；插件不再调用宿主 `host-stt`，`plugin.json` 移除 `stt:infer` / `stt:model` 权限。识别全部走远端供应商；旧配置中的 `mode` / `local` 字段按未知字段忽略，不再写回。
- 桌面端本机识别退场后，OpenAI 兼容通道的语种改由 `remote.language` 提供（默认 `auto`）；讯飞仍使用 `remote.xfyun.language`。

### 新增

- 移动端（`servers/speech/mobile`）：支持讯飞实时语音转写（RTASR，`ws://`）与 OpenAI 兼容 `/v1/audio/transcriptions` 双远端供应商；语音服务默认优先国内供应商。
- 移动端跨应用调用面：`contributes.assistantTools` 声明 `speech.transcribe-remote`（`risk=write`）、`speech.transcribe-result`（轮询，`risk=read`）、`speech.service-status`（read）与 `speech.capture-start` / `push` / `stop` / `status` / `cancel` 采集会话命令，经宿主 `apps:control` 桥调用。前端只提交 WebView 采集的 Float32 样本；供应商路由、重采样、PCM16 / WAV 编码、分帧、实时文本合并与超时判定全部在 Rust 层完成。讯飞支持录音中持续返回实时文本，OpenAI 兼容路径在停止时整段识别。
- 移动端服务页：远端就绪状态与缺失项、供应商 / 端点 / 模型 / 语种 / 适配器配置、凭据存在性、元数据记录与探测；常驻「本地识别不可用」说明。
- 移动端凭据以应用自持随机密钥 + XChaCha20-Poly1305 加密后存插件私有 KV；支持 OpenAI API Key 与讯飞 APPID / APIKey 两组凭据，任何命令、日志、记录与界面均不回显明文。
- 共享核新增双远端供应商设置、multipart 组装、响应归一、状态码映射、不可用通道判定与记录 FIFO；新增移动端 RTASR 任务状态机、宿主时钟接入与记录 FIFO；新增错误分类 `local-unavailable-on-mobile` / `provider-unsupported-on-mobile` / `egress-denied` / `clock-unavailable`。
- 桌面端「分享到移动端」：支持把 OpenAI 兼容或讯飞 RTASR 远端配置生成 `wasmnest://speech-remote/v2/…` 二维码（v1 旧载荷仍可导入），供移动端扫码导入；二维码含凭据，仅在用户确认后临时展示并在关闭或 60 秒后销毁。
- 移动端「从桌面导入」：扫码解析双供应商配置、展示核对摘要后一键写入并启用远端通道；导入的凭据自动加密保存。
- 移动端凭据密钥改为持久化到 WebView 本地存储：导入或录入一次后，应用重启仍可解密已保存凭据；本地存储不可用时退化为会话密钥并显性提示。
- 移动端服务页新增「测试验证」：在宿主 WebView 内请求麦克风，按 200 ms 分片把原始 Float32 样本交给 Rust 采集会话（上限 60 秒）；Rust 层完成供应商路由、重采样、PCM16 / WAV 编码与文本合并。讯飞通道录音中实时显示已定稿 / 未定稿文字，OpenAI 兼容通道停止后一次性识别，展示结果与耗时；录音权限、无麦克风、无音频、识别失败与超时分别提示。音频只在内存中处理，不落盘。

### 修复

- 移动端 WebView 麦克风授权后仍报「未获得系统录音权限」：移动宿主 Android 清单补齐 `MODIFY_AUDIO_SETTINGS`。WebView 媒体采集会在同一次运行时请求中同时申请 `RECORD_AUDIO` 与 `MODIFY_AUDIO_SETTINGS`，缺任一声明会让整批授权被系统拒绝。

### 说明

- 移动宿主没有 `host-audio` / `host-stt`，本地识别与自动通道不存在；页内测试录音在 WebView 内采集，不暴露宿主的诊断录音命令。本地请求显性返回 `local-unavailable-on-mobile`，不改走远端。
- 移动 WebSocket 引擎只支持 `ws://`；讯飞 RTASR 使用其官方 `ws://` 端点。移动端不支持 `wss://` 供应商。
- 移动端讯飞识别只接受 16 kHz 单声道 16-bit PCM 或 PCM WAV 音频；其他容器显性返回 `audio-invalid`，不做静默转码。
- 移动插件是 `wasm32-unknown-unknown` 组件，自身没有系统时钟；经移动 SDK `HostConfig::CurrentTimeMs`（`system.time_ms`）读取宿主 Unix 毫秒，用于讯飞握手签名与记录时间；宿主时间不可用时显性返回 `clock-unavailable`，不伪造时间。
- 移动端 `plugin.json` 的 `storage` 由 SDK 构建链在扫描到存储调用后自动补入（该权限默认授予）。

## [0.0.1] - 2026-10-27

### 新增

- 桌面端语音识别服务：本地 `host-stt`（whisper.cpp，16 kHz 单声道 PCM）、OpenAI 兼容 `/v1/audio/transcriptions`（multipart）与讯飞实时语音转写 RTASR（wss 流式）。
- 桌面端模型管理、通道探测、凭据走宿主 secret-store、元数据记录与互调 API。
