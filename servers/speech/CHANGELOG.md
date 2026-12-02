# Changelog

本文件记录 **Speech**（`com.wasmnest.speech`）的版本变更。桌面与移动端共用同一版本号与发布 tag。

- 版本真源：`servers/speech/{desktop,mobile}/plugin.json` 的 `version`，双端必须一致。
- 发布 tag：`speech-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md) §2。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 新增

- 移动端（`servers/speech/mobile`）：只提供远端供应商识别（OpenAI 兼容 `/v1/audio/transcriptions`，multipart 经宿主 HTTP 出站）。
- 移动端跨应用调用面：`contributes.assistantTools` 声明 `speech.transcribe-remote`（`risk=write`），经宿主 `apps:control` 桥调用；服务只接收调用方传入的音频字节。
- 移动端服务页：远端就绪状态与缺失项、端点 / 模型 / 语种 / 适配器配置、凭据存在性、元数据记录与探测；常驻「本地识别不可用」说明。
- 移动端凭据以应用自持随机密钥 + XChaCha20-Poly1305 加密后存插件私有 KV；任何命令、日志、记录与界面均不回显明文。
- 共享核新增仅远端设置、multipart 组装、响应归一、状态码映射、不可用通道判定与记录 FIFO；新增错误分类 `local-unavailable-on-mobile` / `provider-unsupported-on-mobile` / `egress-denied`。
- 桌面端「分享到移动端」：把当前 OpenAI 兼容远端配置（端点 / 适配器 / 模型 / 语种 / API Key）生成 `wasmnest://speech-remote/v1/…` 二维码，供移动端扫码导入；二维码含 API Key，仅在用户确认后临时展示并在关闭或 60 秒后销毁。
- 移动端「从桌面导入」：扫码解析配置、展示核对摘要后一键写入并启用远端通道；导入的 API Key 自动加密保存。
- 移动端凭据密钥改为持久化到 WebView 本地存储：导入或录入一次后，应用重启仍可解密已保存的 API Key；本地存储不可用时退化为会话密钥并显性提示。

### 说明

- 移动宿主没有 `host-audio` / `host-stt`，本地识别、自动通道与录音 / 试识别入口整体不存在；本地请求显性返回 `local-unavailable-on-mobile`，不改走远端。
- 移动 WebSocket 引擎只支持 `ws://`，讯飞等 wss 供应商显性返回 `provider-unsupported-on-mobile`。
- 移动插件是 `wasm32-unknown-unknown` 组件，没有宿主时钟；记录 `createdAt` 与 `elapsedMs` 为 0 时按「未知」展示，不伪造时间。
- 移动端 `plugin.json` 的 `storage` 由 SDK 构建链在扫描到存储调用后自动补入（该权限默认授予）。

## [0.0.1] - 2026-10-27

### 新增

- 桌面端语音识别服务：本地 `host-stt`（whisper.cpp，16 kHz 单声道 PCM）、OpenAI 兼容 `/v1/audio/transcriptions`（multipart）与讯飞实时语音转写 RTASR（wss 流式）。
- 桌面端模型管理、通道探测、凭据走宿主 secret-store、元数据记录与互调 API。