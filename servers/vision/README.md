# 图像识别（`com.wasmnest.vision`）

图像理解服务：给平台内其他应用提供「图片 + 提示词 → 文本」的能力。桌面端既可调用本机自建 Ollama（图片不出本机），也可调用国内视觉供应商；移动端只有供应商远端通道，请求本地会显性拒绝而不是静默上传。

本服务页不是识图产品：只负责配置、通道探测、页内测试与元数据记录；正式识别由其他应用经互调 API 或助手工具发起。

|          | 桌面                                             | 移动                                                  |
| -------- | ------------------------------------------------ | ----------------------------------------------------- |
| 入口     | `desktop/App.tsx`（NSH TSX，共享界面 `shared/`）  | `mobile/App.tsx`（NSH TSX，共享界面 `shared/`）       |
| 插件形态 | `full`，`type: internal-business`（服务型 wasm） | 同左                                                  |
| 宿主位置 | 系统服务页 `/vision`                             | 宿主「服务」页运行面                                  |
| Rust     | `rust/plugin` + 共享核 `rust/core`               | `mobile/rust` + 共享核 `rust/core`                    |
| 产物     | `bundle.js` + `wasmnest_plugin_vision.wasm`      | 同名 `bundle.js` + `.wasm`（NSH 宿主运行面）           |
| 通道     | 本地 Ollama + 国内供应商                         | 仅国内供应商；无本地通道                              |

## 为什么不是「OpenAI 兼容」

本服务按**国内供应商预设**建模：每家供应商有自己的默认端点、默认模型与协议形状，切换供应商就是切换真实服务，不存在一个被模糊成「兼容」的通用适配器。凭据也按供应商分键，切换供应商不会把 A 家的 Key 静默发给 B 家。

| 供应商                 | 标识      | 协议                                    | 默认模型                     |
| ---------------------- | --------- | --------------------------------------- | ---------------------------- |
| 阿里云百炼 · 通义千问 VL | `qwen`    | DashScope 多模态原生接口                | `qwen-vl-max-latest`         |
| 智谱 · GLM 视觉          | `zhipu`   | 视觉对话接口                            | `glm-4.6v-flash`             |
| 火山方舟 · 豆包视觉      | `doubao`  | 视觉对话接口                            | `doubao-seed-1-6-vision-250815` |
| 腾讯混元 · 视觉理解      | `hunyuan` | 视觉对话接口（TokenHub）                | `hy-vision-2.0-instruct`     |
| 本地 Ollama（仅桌面）    | —         | Ollama `/api/chat`（`images` 裸 base64） | `qwen2.5vl:7b`               |

端点与模型都可在服务页覆盖（自建代理 / 新模型上线时无需改代码）；留空即使用预设。预设真源是 `rust/core/src/providers.rs`，前端只做展示与占位。

## 功能特性

### 识别通道

- **本地（仅桌面）**：对接本机 Ollama 原生 `/api/chat`。宿主不需要内置推理能力，图片只在 loopback 上流转；本地服务默认无鉴权，可选填密钥。
- **国内供应商远端**：请求体是 UTF-8 JSON（图片以 data URL 或裸 base64 内联），经宿主 `http_fetch` 发出。响应按供应商协议归一为纯文本。
- **通道路由**：`auto` / `local-only` / `remote-only`。`auto` 只在请求开始前选一次：本地已启用且端点合法 → 本地，否则远端已启用且凭据存在 → 远端，两者都不可用才显性失败；**一旦选中本地，本地失败不回退云端**（静默上传图片是隐私红线）。
- **探测**：返回 `not-enabled` / `not-configured` / `missing-credentials` / `credential-unreadable` / `ready`，逐项列出缺失条件；探测不发真实请求，页面打开不触网。
- **凭据**：桌面走宿主 secret-store（`auth` 权限），按供应商分键（`vision.remote.key.<provider>`）；移动端用应用自持密钥 + XChaCha20-Poly1305 加密后存插件私有 KV。命令、日志、记录与界面均不回显明文。

### 输入与结果

- 图片以 base64 传入（前端文件选择读取），支持 PNG / JPEG / WebP / GIF / BMP，解码后上限 8 MiB。
- 提示词可选，缺省使用内置提示词（描述内容 + 提取可见文字），上限 4096 字符；输出 token 上限 32–8192。
- 识别是同步调用，返回时任务已终态；仍保留 `jobId` + `recognize-result` 的两段式形状，调用方可以只读结果。
- **不自动重试、不自动上传**：失败按稳定分类返回，是否重试由调用方决定。

### 记录

- 最近 200 条元数据（时间 / 通道 / 供应商 / 模型 / 图片字节 / 结果字符数 / 耗时 / 错误分类 / 调用方标签）。
- **不存图片、不存文本**；记录用于排查「这次为什么走远端 / 为什么失败」。

## 使用方式

**桌面**：系统服务页打开「图像识别」→ 选择模式（自动 / 仅本地 / 仅远端）→ 本地模式先在本机启动 Ollama 并拉取视觉模型；远端模式选供应商、按需覆盖端点与模型、填 API Key → 保存后点「探测通道」确认就绪 → 用「测试识别」选图验证。其他应用通过互调 API 使用正式识别。

**移动**：宿主「服务」页打开「图像识别」→ 选择国内供应商并填 API Key → 保存 → 探测 → 「测试识别」选图。之后由其他应用经跨应用调用面发起识别。

## 实现结构

| 路径                                                   | 职责                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| `rust/core/src/providers.rs`                           | 国内供应商预设、请求构造、响应归一、错误码映射               |
| `rust/core/src/settings.rs`                            | 双端设置模型、补丁合并与校验                                 |
| `rust/core/src/route.rs`                               | 通道路由：auto / local-only / remote-only 与不可用判定       |
| `rust/core/src/image.rs` / `pick.rs` / `request.rs` / `error.rs` | 图片形状校验、选图字节校验与 MIME 推断、请求解析、错误分类 |
| `rust/core/src/records.rs` / `mobile.rs`               | 记录结构与 FIFO 裁剪；移动端本地通道拒绝判据                 |
| `rust/plugin/src/api.rs`                               | 互调 API 与页面命令共用的内部实现                            |
| `rust/plugin/src/commands.rs` / `pick.rs`              | 页面命令分派、桌面选图命令（`platform_pick_files` + `fs_stat` / `fs_read`） |
| `rust/plugin/src/remote.rs`                            | 一次识别调用（请求 → `http_fetch` → 归一）                   |
| `rust/plugin/src/settings.rs` / `records.rs` / `jobs.rs` | 设置 KV、凭据分键、200 条记录、任务表                        |
| `mobile/rust/src/service.rs`                           | 移动端设置 / 探测 / 识别 / 记录编排                          |
| `mobile/rust/src/store.rs` / `crypto.rs`               | 移动端设置、凭据密文、记录与凭据加密                         |
| `shared/VisionApp.tsx`                                 | 双端根组件（按平台切换本地 Ollama 卡 / 移动不可用说明）        |
| `shared/store.ts`                                      | signal store：设置 / 探测 / 识别 / 记录 / 图片选择与凭据初始化 |
| `shared/form.ts` / `errors.ts` / `credentialKey.ts`    | 设置表单与补丁校验、错误分类与宿主信封可读化、凭据密钥持久化   |
| `shared/components/` / `shared/labels.ts` / `shared/format.ts` | 分区卡片、展示映射与格式化                              |
| `shared/i18n/` / `shared/ui/`                       | 双端文案与轻量翻译器；应用自有 styled 组件层                  |
| `desktop/` / `mobile/`                                 | NSH 入口 `App.tsx`、`nsh.json`、`theme.json`、`plugin.json`、构建脚本与无头测试 |

### 关键约定

- 共享核 `rust/core` 不依赖任何宿主 SDK：请求、解析、路由与校验都是纯逻辑，native 单测直测。
- 桌面与移动均以 `wasm32-wasip3` 直出 Component（移动 `mobile/rust`）。`mobile/rust/getrandom-stub` 仅为组件化解码提供最小替身，凭据加密的随机源由前端注入。
- 记录只存长度与分类；图片 / 文本不落库、不进日志。
- 失败一律分类返回：`local-unavailable-on-mobile` / `no-channel` / `provider-not-configured` / `auth-failed` / `rate-limited` / `protocol-mismatch` / `image-invalid` / `image-too-large` / `egress-denied` 等，不静默降级。

## 命令面与互调面

| 面             | 规模 | 说明                                                                                                       |
| -------------- | ---- | ---------------------------------------------------------------------------------------------------------- |
| 桌面命令       | 8    | 设置 / 探测 / 记录 / 提交 / 结果 / 取消 / 选图（`vision.pick-image`）                                      |
| 桌面互调 api   | 7    | `vision.recognize-submit` / `result` / `cancel`、`settings-get` / `set`、`channels-probe`、`records-list` |
| 移动命令       | 9    | 设置 / 凭据初始化 / 探测 / 记录 / 识别 / 结果 / 服务状态 / 选图（`vision.pick-image`）                      |
| 移动助手工具   | 3    | `vision.recognize-remote`（write）、`vision.recognize-result`（read）、`vision.service-status`（read）      |

提交请求形状：

```jsonc
{
  "image": { "mime": "image/png", "dataBase64": "..." },
  "prompt": "描述图片内容，并提取其中文字",   // 可选
  "preference": { "mode": "auto" },           // 只覆盖 mode
  "maxTokens": 1024,                          // 可选
  "callerTag": "bedcode"                      // 排障用
}
```

## 测试

- **共享核**：50 个（设置 / 路由 / 图片 / 选图校验 / 请求 / 供应商请求与响应 / 错误 / 记录）。
- **桌面插件**：20 个（任务表 / 设置 / 命令 / 选图拒绝路径 / 远端链路约束）。
- **移动插件**：21 个（设置 / 凭据 / 探测 / 本地拒绝 / 识别 / 记录 / 选图拒绝路径）。
- **NSH 界面**：桌面 30 项（纯逻辑 20 + 无头界面 10）、移动 27 项（纯逻辑 20 + 无头界面 7）；`nsh check`、`nsh test` 与 `nsh build` 通过（桌面产物以等价步骤更新 `.build/plugins/com.wasmnest.vision`）。
- **选图**：新增后端命令 `vision.pick-image`（`platform_pick_files` + `fs_stat` / `fs_read`，校验 MIME 与 8 MiB 上限，返回 `{ mime, dataBase64, bytes }` 或稳定错误码）；`plugin.json` 增补 `fs:pick` / `fs:read` 权限与命令声明。已知平台限制：发布版 SDK 0.0.5 的 `HostFs::fs_read` 只返回 UTF-8 文本，二进制图片在真实宿主会落到 `image-read-failed`；宿主未装配选择器（当前 NSH host-real `platform_picker: None`）时返回 `pick-unavailable`——界面都显性提示，不伪造图片。
- **桌面页面命令错误语义**：NSH `host.call` 信封不携带技术明细，桌面页面命令把业务失败包装为 `{ ok: false, error: { kind, message } }` 成功回执以保留稳定错误分类；互调 API 仍返回 `Err` 串，成功回执形状不变。
- **真实宿主目验**：真实供应商凭据与本地 Ollama 属外网 / 本机依赖，按服务页人工步骤验证。

## 排障

| 现象                                 | 原因 / 处理                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| 本地通道不可用                       | 本机未启动 Ollama、端点不是 `/api/chat`，或模型未 `ollama pull`。移动端没有本地通道，属预期                        |
| Ollama 返回 404                      | 端点写成了 `/v1/chat/completions`；本地预设是原生 `/api/chat`                                                      |
| 远端显示 `missing-credentials`       | 该供应商的 Key 未保存；切换供应商后必须重新录入（凭据按供应商分键）                                               |
| 远端返回 `auth-failed`               | Key 不正确或无该模型权限；先核对供应商控制台的模型开通状态                                                        |
| 返回 `protocol-mismatch`             | 端点被覆盖成非该供应商协议（例如把 Ollama 地址填到远端），或供应商改了响应形状                                     |
| 返回 `image-too-large`               | 解码后超过 8 MiB；压缩或缩小尺寸后重试                                                                            |
| 移动端返回 `local-unavailable-on-mobile` | 请求显式指定了 `local-only`；移动端只有远端通道，改 `auto` 或 `remote-only`                                     |
| 记录页为空                           | 记录只在真实识别调用时写入；配置、探测与页面打开不产生记录                                                        |
| 移动端提示「本次会话有效」           | 应用私有 KV 不可用，只有会话密钥；重启后需要重新录入密钥                                                          |

## NSH 迁移说明（2026-12-19）

- 界面由 Vue + Vite 改为 NSH TSX（入口根 `App.tsx` + `nsh.json` + `theme.json`，产物 `bundle.js`）；`plugin.json` 移除旧 `main`，补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- 识别调用带 `{ timeout: 120000 }`（桌面 `recognize-submit` / 移动 `recognize-remote`），避免超过 `host.call` 默认 30 秒被截断；桌面结果仍走 `recognize-result` 两段式。
- 移动端凭据密钥持久化从 WebView `localStorage` 改为经 `app.storage.get/set`（`nsh.json` 声明 `app.storage.get/set`）保存 32 字节 hex 密钥，启动时调用 `vision.crypto-init`；存储不可用时退化为会话密钥并显性提示。
- 选图：前后端走 `vision.pick-image`，`plugin.json` 增补 `fs:pick` / `fs:read` 权限；`pick-unavailable` / `image-invalid` / `image-too-large` / `image-read-failed` 均有对应文案；native 单测覆盖拒绝路径。
- 2026-12-22 UI 对齐：按 Tauri `VisionView.vue` 逐屏重排（单选卡模式、复选行、卡内双列字段、记录表容器折叠、移动端就绪徽标与卡内操作区），真实宿主 1440/1280/390 明暗截图与对照见 `.scratch/2026-12-21-ui-parity/shots/vision/INDEX.md` 与 `DESIGN.md`。
- 已知缺口：真实宿主选择器未装配（`platform_picker: None`）且 SDK 0.0.5 `fs_read` 仅支持 UTF-8 文本，真实选图需平台侧补齐二进制读取 / 选择器能力；移动真机验收受 Android 嵌套 `AppView`（H7）平台前置阻塞；Tauri 宿主窗口实跑待 G1。

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`
- 版本变更：`servers/vision/CHANGELOG.md`
- 语音服务已于 2026-12-07 取消本地通道，可对照：`docs/adr/0015-speech-desktop-drops-local-channel.md`（本服务的本地 Ollama 通道仍保留）
