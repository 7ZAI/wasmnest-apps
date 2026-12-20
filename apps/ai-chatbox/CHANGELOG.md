# Changelog

本文件记录 **AI Chatbox**（`com.wasmnest.ai-chatbox`）的版本变更。桌面与移动端共用同一版本号与发布 tag。

- 版本真源：`apps/ai-chatbox/{desktop,mobile}/plugin.json` 的 `version`，双端必须一致。
- 发布 tag：`ai-chatbox-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md) §2。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 变更

- 前端整体迁移到 NSH TSX（`nsh-ui/1`）：双端共享 `apps/ai-chatbox/shared/`（signal store、协议适配、i18n、自有 `ui` 层与界面组件），入口改为 `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json` / `theme.json`；`plugin.json` 去 `main`、补 `ui` 与 `contributes.uiEvents = ["ai-chatbox:stream:*"]`。
- 构建 / 测试链改为 `nsh build` + cargo wasm32-wasip3（`scripts/build.js` 注入 `wasmHash`）与 `nsh test`；移除 Vue / Vite / Vitest / Tailwind / `vue-i18n` / `marked` / `dompurify` / `highlight.js` / `shiki` / 旧 SDK 与 `preview` 运行面。
- Markdown 与代码块改用 NSH `TextView` 原生渲染（流式增量、语言标签与复制按钮）；代码字号 / 行距经 `TextView` 样式生效；固定 token 色板替代旧 `codeTheme` 具名主题选择并显式说明。
- 流式事件经 `HostBridge.onPluginEvent` 按 `streamId` 订阅；保留 SSE 跨 chunk 切包、思考过程分离、停止生成、429/503/529 指数退避重试与终止、usage 合并、JSONL 落盘与重生成覆盖语义。
- 设置页改为主面内自绘二级面并 `reportRoute` 自报路由；返回键逐层消费（确认框 → 移动抽屉 → 配置页 → 交平台）；复制消息改走 `host.clipboard_write` 并在失败时提示。
- 桌面端保留会话侧栏折叠与「检查更新」（声明 `updates:check`）；移动端为抽屉会话列表、44pt 触控与安全区适配。
- 供应商头像改为品牌色 / 哈希色 + 名称首字（原内联品牌 SVG 图标退役）。
- 新增共享纯逻辑测试与双端无头界面测试（桌面 23 项、移动 16 项），Rust 后端 native 单测保持通过（桌面 15 / 移动 17）。

### 已知边界

- 仅完成无头验证；真实宿主窗口截图 / 真实流事件端到端 / 移动真机验收待补。
- `TextView` 固定色板不映射旧具名代码主题；`codeTheme` 配置字段仅兼容读取。
- 历史 Go 实验后端源码保留，但统一 NSH 构建脚本不再构建 Go 变体包。

## [0.0.2] - 2026-11-18

### 新增

- 应用内检查更新：双端接入宿主 `appUpdate`，`plugin.json` 声明 GitHub Release 更新源。

### 变更

- 桌面后端改为 Go + Rust 双后端：Go（TinyGo wasip2）与 Rust 两份同时编译、打包（`--backend go|rust|both`、`--install <go|rust>`），宿主默认加载 Rust，Go 为可选变体；命令面与存储布局保持不变。缺 Go 工具链时构建告警并只装 Rust 后端，沿用上一份产物（wasmnest-apps#21）。
- 应用图标还原为渐变底版本（含 sparkle / 白设备元素）。
- 设置页「版本更新」固定在最后，并在检查前显示当前版本号（取自随包 `plugin.json`）。

### 安全

- i18n 消息改为构建期预编译，移除运行时编译与 CSP `unsafe-eval` 前提（安全审查 #50）。

## [0.0.1] - 2026-10-27

### 新增

- 多供应商对话：OpenAI / Anthropic / Gemini / 自定义（OpenAI 兼容），Base URL、API Key、模型均可配置。
- 流式对话：SSE 增量渲染，思考内容可与正文分离展示，推理强度可调。
- 限流自动重试：429 / 503 / 529 与显式 rate limit 文本触发指数退避，最大次数与首 / 上限等待可配（0 = 关闭）。
- 多会话管理：新建 / 切换 / 重命名 / 删除，消息与 token 用量随会话落盘。
- 对话日志：JSONL 追加写，可追溯审计。
- Markdown 渲染 + 代码高亮；代码字号、行距、高亮主题可调。
- 设置页集中管理供应商、代码渲染、思考模式与限流重试。
- 桌面 + 移动双端发布；移动端使用 Shiki 高亮引擎。
- 桌面端支持多任务卡片只读预览（`mountPreview`）。
