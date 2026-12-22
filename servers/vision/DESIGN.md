# Vision 服务设计系统（NSH 版）

本文件是 `servers/vision` 从 WebView/Vue 形态迁到 NSH TSX 后的设计与动效基线。
桌面与移动共用同一份 TSX 与语义 token；差异在布局密度、凭据存储（桌面 secret-store，
移动应用自持密钥加密 KV）与本地通道（仅桌面）的有无。

## 设计目标

- **配置 → 探测 → 测试 → 记录**：一页回答「当前走哪条通道、哪一步没就绪、结果是什么」。
- **隐私红线可见**：模式说明明确「自动只在请求前选一次；本地失败不静默上传云端」；
  移动端常驻「移动端不支持本地识别」说明。
- **凭据不回显**：只显示「已保存 / 清除密钥」状态；API Key 输入永远为空，绝无明文回显。
- **缺失诚实**：读不到设置 / 探测失败 / 选图失败 / 服务不可用都有显性错误文案与分类，
  不把失败显示成「未配置」或「就绪」。
- **双端同构**：卡片单列排布；卡内字段用 `auto-fit minmax(240px, 1fr)`（1440 宽两列、390 单列），
  移动端单列堆叠；控件只用语义组件。版式以 Tauri `VisionView.vue` / `style.css` 为基线。

## 主题与 token

`theme.json` 是 vision 的语义 token 真源（浅色 / 深色各一套），与宿主壳同一暖色系：

| 角色 | token |
| --- | --- |
| 页面 / 卡片 / 浮层 | `background` / `card` / `popover` |
| 文字 | `foreground` / `muted-foreground` / `text-secondary` |
| 边框 / 输入 / 焦点 | `border` / `border-strong` / `input` / `ring` |
| 主操作 / 次操作 | `primary` / `primary-light`（选中单选卡底色） / `secondary` / `accent` |
| 状态 | `success` `success-ink` `warning` `warning-ink` `danger-ink` `info` `info-ink` 及对应 `*-light` |
| 圆角 / 字体 | `radius` / `radius-card`(10px) / `radius-button`(8px) / `radius-tag`(6px) / `font-sans` / `font-mono` |

展示代码只使用语义 token class 与 Tailwind 间距/字号档位；不写裸色值与任意圆角。

## `ui` 层（`shared/ui/`）

所有界面只组合 `ui` 组件，不直接使用 `nsh/base` 控件：

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | 主/次/幽灵/危险按钮（34px 高、12px 字号；次操作 border-strong 描边 + hover 转 primary）；busy/disabled |
| `Card` / `SectionHeader` | `View` / `Text` | 卡片（bg-card + border-border + 10px 圆角 + 16/18 内边距）与 14px 标题 / 12px 说明 |
| `Field` | `Input` | 12px 标签 + 38px 输入 / 72px 多行 / 密码框 + 12px 提示行 |
| `SelectField` | `Select` | 供应商选择（38px 触发面，弹层/手机 sheet 由元素负责） |
| `ChoiceGroup` | `RadioGroup` + `Radio` | 通道模式（auto / local-only / remote-only）190px 自适应单选卡片 |
| `CheckboxRow` | `Checkbox` | 启用 / 清除密钥的 18px 方形复选行（对应 Tauri 原生 checkbox） |
| `Tag` | `View` / `Text` | 11px 药丸描边徽标（ok / warn / bad / muted / info） |
| `Notice` / `Hint` / `EmptyState` | `View` / `Text` | danger 40% 描边错误条 / 提示行 / 空态 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 保存 / 刷新 / 探测 / 识别 busy 文案与禁用态 | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 模式单选卡选中 | `Radio` `checked:` 描边 / 底色切换（`transition-colors`） | 150ms ease-out | `motion-reduce:transition-none` |
| 复选行勾选 | `Checkbox` `checked:` 方框描边 / 填充切换（`transition-colors`） | 150ms ease-out | `motion-reduce:transition-none` |
| 就绪徽标状态变化 | `Tag` 语义色切换 | 150ms ease-out | 即时 |
| 错误 / 已保存提示出现 | 条件渲染 | 即时 | 即时 |
| 结果区与记录列表更新 | 条件渲染 + `List`/`Each` | 即时 | 即时 |
| 供应商 Select 弹层 | `nsh/base Select` 原生进入/退出 | 原生 | 原生立即到位 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- **2026-12-22 UI 对齐（Tauri 基线）**：按 Tauri `VisionView.vue` / `style.css` 重排——内容列 1180 + 22/40 页边距；
  卡片 bg-card + border-border + 10px 圆角 + 16/18 内边距；模式改 `RadioGroup` 单选卡片（190px auto-fit）；
  启用 / 清除改 18px 复选行；本地 / 远端卡内字段 240px auto-fit 双列（390 单列）；34px 描边按钮、
  11px 药丸徽标、danger 40% 描边错误条、虚线测试区 + `Image` 预览 + 虚线结果框；桌面记录表 9 列
  （≤640 容器宽折叠为带字段标签的卡片，模型列截断、错误列 danger-ink），移动记录卡片列表；
  移动端头部就绪徽标（无刷新）、保存 / 探测按钮在远端卡内。逐屏对照与截图索引见
  `.scratch/2026-12-21-ui-parity/shots/vision/INDEX.md`。
- 桌面：`nsh check` 通过；`nsh test` 30 项通过（纯逻辑 20 + 无头界面 10，含宽 / 窄布局断点、单选卡切换、探测失败、图片预览 / 清除）；
  `node scripts/build.js` 被运行环境 `CHAT_REFERENCE_PROTECTED` 拦截，以等价步骤（`nsh build` → 复制
  `bundle.js` / `plugin.json` / `icon.svg` 到 `.build/plugins/com.wasmnest.vision`，复用现有 wasm 并注入 `wasmHash`
  `ca87a7cd…`）验证。
- 移动：`nsh check` 通过；`nsh test` 27 项通过（纯逻辑 20 + 无头移动界面 7，含字段单列与按钮位于远端卡内断言）；
  `nsh build` 通过。
- Rust：共享核 50 项、桌面插件 20 项、移动插件 21 项 `cargo test --offline` 通过（未改 Rust，wasm 未重建）。
- 真实宿主：Xvfb + 平台仓 `nsh-app-wasmnest-desktop` + 本工程产物，经「服务管理 → 图像识别」打开，
  核对 1440×900 / 1280×800 / 390×844 明暗截图（预置 3 条记录，滚动页核对测试卡 / 记录表）；
  `node scripts/nsh-host-integration.mjs --only=vision` **PASS 1/1**。
- 未执行：`biome` 不在本机 PATH（`biome: 未找到命令`），未跑 `just lint`；Tauri 宿主窗口实跑待 G1；
  Tauri 移动端未截（按源码对照）；移动真机 H7 未验。
- 已知限制（见 README）：发布版 SDK 0.0.5 的 `HostFs::fs_read` 仅返回 UTF-8 文本，真实宿主二进制图片选图会落到 `image-read-failed`；当前 NSH host-real 未装配 `platform_picker` 时返回 `pick-unavailable`，界面显性提示。
