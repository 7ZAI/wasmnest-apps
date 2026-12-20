# Monitor 服务设计系统（NSH 版）

本文件是 `servers/monitor` 从 WebView/Vue 形态迁到 NSH TSX 后的设计与动效基线。
桌面与移动共用同一份 TSX 与语义 token；差异只在布局密度与换行。

## 设计目标

- **只读运行监控**：一屏回答「平台现在是否健康、哪个 wasm 服务/应用异常、宿主进程占多少」。
- **诚实数据**：缺失 / 不可采样显示 `—` 或「未提供」，不用 0 冒充；刷新失败保留旧快照并显式标注过期。
- **高密度但不拥挤**：桌面双列（台账 + 详情），移动单列堆叠；数字使用 `tabular-nums`。
- **状态不只靠颜色**：每个状态点旁边都有文案（运行中 / 降级 / 待授权 / 错误 / 未运行 / 未知）。

## 主题与 token

`theme.json` 是 monitor 的语义 token 真源（浅色 / 深色各一套），与宿主壳同一暖色系：

| 角色 | token |
| --- | --- |
| 页面 / 卡片 / 浮层 | `background` / `card` / `popover` |
| 文字 | `foreground` / `muted-foreground` / `text-secondary` |
| 边框 / 输入 / 焦点 | `border` / `border-strong` / `input` / `ring` |
| 主操作 / 次操作 | `primary` / `secondary` / `accent` |
| 状态 | `success` `success-ink` `warning` `warning-ink` `danger-ink` `info` `info-ink` 及对应 `*-light` |
| 图表 | `chart-1` … `chart-5` |
| 圆角 / 字体 | `radius` / `font-sans` / `font-mono` |

展示代码只使用语义 token class（`bg-card`、`text-muted-foreground`、`text-warning-ink` 等）与 Tailwind 间距/字号档位；不写裸色值与任意圆角。

## `ui` 层（`shared/ui/`）

所有界面只组合 `ui` 组件，不直接使用 `nsh/base` 控件，也不手写 pressable 控件：

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | 主/次/幽灵/危险按钮，sm/md，busy/disabled，hover/pressed/focus-visible |
| `Card` / `Section` / `SectionHeader` | `View` | 卡片、分区标题、对齐脊柱 |
| `Badge` / `StatusDot` | `View` | 状态徽标 / 状态点（配文案） |
| `Tabs` | `Tabs` + `Tab` | 台账筛选（全部 / 服务 / 应用） |
| `Switch` | `Switch` | 预警开关（完整 track/thumb 样式） |
| `NumberField` | `NumberInput` | 阈值输入（减/加按钮用绘制图形，不用文字图标） |
| `CollapsibleSection` | `Collapsible` | 配额 / 阈值设置折叠区（`reveal`） |
| `ProgressBar` | `Progress` | 内存水位条 |
| `EmptyState` / `Skeleton` | `View` | 空态 / 加载骨架 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-transform` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 刷新按钮 busy 文案切换 | 文本条件绑定 + 按钮 `busy` 状态 | 即时（避免每秒轮询闪烁） | 即时 |
| 台账行选中 | `Button selected` 样式切换（背景/边框） | 150ms ease-out | 即时 |
| 筛选页签选中 | `Tabs` 原生滑动指示器 | 原生 spring | 原生立即到位 |
| 折叠区开合（配额 / 预警设置） | `Collapsible reveal` | 原生 spring | 原生立即到位 |
| 预警条目出现 | 列表条件渲染 + `transition-opacity` | 200ms ease-out | 即时 |
| 内存水位 / 排行条 | `Progress` 宽度更新（数值变化非交互） | 无动画（每秒采样，避免逐帧噪声） | 无动画 |
| 调用速率图 | `Canvas` 重绘（每秒采样） | 无动画（数据驱动） | 无动画 |
| 加载骨架 → 内容 | 条件渲染切换 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- 桌面：`nsh check` 通过；`nsh test` 14 项通过；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / wasm（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` 11 项通过；`pnpm run build` 产出同上（移动 wasm）。
- Rust：两端 `cargo test --offline` 通过（desktop 2 / mobile 1）；`wasm32-wasip3` release 构建通过。
- 未执行：真实宿主窗口截图 / 明暗两套视觉逐项核对（本机无可用桌面宿主产物与浏览器，仅完成无头行为验证）。
  因此 Finishing checklist 中依赖真实渲染的像素级项目（圆角/对齐/对比度/真实焦点与键盘路径）尚未确认。
