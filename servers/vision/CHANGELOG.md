# Changelog

本文件记录 `servers/vision` 的版本变更；版本号与 `plugin.json` 保持同号。

## [Unreleased]

### 变更

- NSH 迁移（双端）：桌面与移动界面统一为 NSH TSX（共享 `shared/`，入口根 `App.tsx` + `nsh.json` + `theme.json`），`nsh build` 产出 `bundle.js`；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- 选图新增后端命令 `vision.pick-image`（`platform_pick_files` + `fs_stat` / `fs_read`；校验 MIME 与 8 MiB 上限，返回 `{ mime, dataBase64, bytes }` 或稳定错误码 `pick-unavailable` / `image-invalid` / `image-too-large` / `image-read-failed`）；`plugin.json` 增补 `fs:pick` / `fs:read` 权限与命令声明，移除 DOM `FileReader`。
- 桌面页面命令的业务失败改为 `{ ok: false, error: { kind, message } }` JSON 回执（NSH `host.call` 信封不含技术明细），界面按稳定分类展示；互调 API 仍保持 `Err` 串。
- 识别调用经 `HostBridge.appInvoke(..., { timeout })` 传入 120 秒超时；移动端凭据密钥改存 `app.storage`，重启后可复用并调用 `vision.crypto-init`。
- Rust SDK 依赖切到已发布 `wasmnest-plugin-api(-mobile) =0.0.5`。

### 移除

- 旧 Vue/Vite 前端链（`entry.ts`、`index.ts`、Vue 组件、`preview/`、Vite/Vitest 配置与 Vue/Tauri 依赖）。

### 已知缺口

- 真实宿主窗口截图 / 明暗两套视觉核对未在本机执行（仅无头验证）。
- 发布版 SDK `0.0.5` 的 `HostFs::fs_read` 仅返回 UTF-8 文本，二进制图片在真实宿主落到 `image-read-failed`；当前 NSH host-real 的 `platform_picker` 为 `None`，选图返回 `pick-unavailable`。两者均在界面显性提示，待平台侧补齐选择器 / 二进制读取能力后补验。
- 移动真机验收受 Android 嵌套 `AppView` 平台前置限制，待真机补验。

## 0.0.1

首个版本，双端图像识别服务。

- 新增桌面服务页 `/vision` 与移动宿主「服务」页运行面：通道配置、探测、页内测试识别、元数据记录。
- 本地通道（仅桌面）：对接本机 Ollama 原生 `/api/chat`，图片只走 loopback，本地失败不回退云端。
- 远端通道：内置阿里云百炼（通义千问 VL）、智谱 GLM 视觉、火山方舟豆包视觉、腾讯混元视觉四家国内供应商预设；端点与模型可覆盖，凭据按供应商分键。
- 共享核 `wasmnest-vision-core`：图片形状校验、设置合并、通道路由、供应商请求构造与响应归一、错误分类、记录模型。
- 桌面 wasm 插件：7 条页面命令 + 7 条互调 API，凭据走宿主 secret-store。
- 移动 wasm 插件：8 条命令 + 3 个助手工具，凭据以应用自持密钥加密存插件私有 KV；本地通道显性拒绝（`local-unavailable-on-mobile`）。
- 图片输入上限 8 MiB（PNG / JPEG / WebP / GIF / BMP），提示词上限 4096 字符，输出上限 32–8192 tokens。
- 记录只存元数据（时间 / 通道 / 供应商 / 模型 / 图片字节 / 字符数 / 耗时 / 错误分类 / 调用方），不存图片与文本。
