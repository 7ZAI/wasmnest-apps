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
- **双端同构**：桌面宽屏双列配置（本地 / 远端），移动单列堆叠；控件只用语义组件。

## 主题与 token

`theme.json` 是 vision 的语义 token 真源（浅色 / 深色各一套），与宿主壳同一暖色系：

| 角色 | token |
| --- | --- |
| 页面 / 卡片 / 浮层 | `background` / `card` / `popover` |
| 文字 | `foreground` / `muted-foreground` / `text-secondary` |
| 边框 / 输入 / 焦点 | `border` / `border-strong` / `input` / `ring` |
| 主操作 / 次操作 | `primary` / `secondary` / `accent` |
| 状态 | `success` `success-ink` `warning` `warning-ink` `danger-ink` `info` `info-ink` 及对应 `*-light` |
| 圆角 / 字体 | `radius` / `font-sans` / `font-mono` |

展示代码只使用语义 token class 与 Tailwind 间距/字号档位；不写裸色值与任意圆角。

## `ui` 层（`shared/ui.tsx`）

所有界面只组合 `ui` 组件，不直接使用 `nsh/base` 控件：

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | 主/次/幽灵/危险按钮，sm/md，busy/disabled，hover/pressed/focus-visible |
| `Card` / `SectionHeader` | `View` / `Text` | 卡片与分区标题 |
| `Field` | `Input` | 可见标签 + 输入 / 多行文本 / 密码框 + 帮助/错误行 |
| `SelectField` | `Select` | 供应商选择（弹层/手机 sheet 由元素负责） |
| `Segmented` | `ToggleGroup` + `Toggle` | 通道模式（auto / local-only / remote-only） |
| `Switch` | `Switch` | 启用开关 / 清除密钥开关（完整 track/thumb 样式） |
| `Tag` / `MetaItem` | `View` / `Text` | 就绪徽标 / 标签值对 |
| `ErrorNotice` / `EmptyState` | `View` | 错误横幅 / 空态 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 保存 / 刷新 / 探测 / 识别 busy 文案与禁用态 | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 模式分段选中 | `Toggle` `pressed` 样式切换（`transition-colors`） | 150ms ease-out | 即时 |
| 开关 track / thumb 切换 | `transition-colors` / `transition-transform` | 150ms ease-out | `motion-reduce:transition-none` |
| 就绪徽标状态变化 | `Tag` 语义色切换 | 150ms ease-out | 即时 |
| 错误 / 已保存提示出现 | 条件渲染 | 即时 | 即时 |
| 结果区与记录列表更新 | 条件渲染 + `List`/`Each` | 即时 | 即时 |
| 供应商 Select 弹层 | `nsh/base Select` 原生进入/退出 | 原生 | 原生立即到位 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- 桌面：`nsh check` 通过；`nsh test` 27 项通过；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_vision.wasm`（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` 27 项通过；`pnpm run build` 产出同上。
- Rust：共享核 `cargo test --offline` 通过（库 crate，无独立测试目标）；桌面插件 20 项、移动插件 21 项通过；双端 `wasm32-wasip3` release 构建通过。
- 未执行：真实宿主窗口截图 / 明暗两套视觉逐项核对（本机无可用桌面宿主产物与浏览器，仅完成无头行为验证）；Finishing checklist 中依赖真实渲染的像素级项目保留为待补验。
- 已知限制（见 README）：发布版 SDK 0.0.5 的 `HostFs::fs_read` 仅返回 UTF-8 文本，真实宿主二进制图片选图会落到 `image-read-failed`；当前 NSH host-real 未装配 `platform_picker` 时返回 `pick-unavailable`，界面显性提示。
