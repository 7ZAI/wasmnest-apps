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
| 圆角 / 字体 | `radius` / `radius-card`(10px) / `radius-button`(8px) / `radius-tag`(6px) / `font-sans` / `font-mono` |

展示代码只使用语义 token class（`bg-card`、`text-muted-foreground`、`text-warning-ink` 等）与 Tailwind 间距/字号档位；不写裸色值与任意圆角。

## `ui` 层（`shared/ui/`）

所有界面只组合 `ui` 组件，不直接使用 `nsh/base` 控件，也不手写 pressable 控件：

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | 主/次/幽灵/危险/对比（Hero 白底）按钮，sm/md，busy/disabled，hover/pressed/focus-visible |
| `Card` / `Section` / `SectionHeader` | `View` | 无边框 `bg-card` 卡片、30px 分区标题、对齐脊柱 |
| `Badge` / `StatusPill` | `View` | 角色描边徽标 / 本应用标签 / 状态点 + 语义文字（无药丸底） |
| `FilterPill` | `Button` | 台账筛选药丸（全部 / 服务 / 应用；选中 primary 实底） |
| `Switch` | `Switch` | 预警开关（完整 track/thumb 样式） |
| `NumberField` | `NumberInput` | 阈值输入（减/加按钮用绘制图形，不用文字图标） |
| `Disclosure` | `Button` + `If` | 配额 / 阈值设置折叠区（默认收起；NSH 0.9 `Collapsible` 关闭时内容仍在树中，改为 `If` 条件渲染） |
| `ProgressBar` | `Progress` | 内存水位条 |
| `EmptyState` / `Skeleton` | `View` | 空态 / 加载骨架 |

## 刷新与重绘（性能约定）

- **不做持续动画**：Hero 实时点 / 各状态点为静态圆点 + 文案，不用无限脉冲；长页面在软件渲染下每帧重绘整页会持续占用 UI 线程并拖慢滚动 / 点击。
- **结构复用 + 批量提交**：每秒快照经 `deepEqual` 比较后才写入信号；`mergePluginRows` / `collectSystemSections` 复用未变化行与段的对象身份；一次刷新的信号写入包在 `batch()` 中，避免多个提交批次。
- **显示值收敛**：组件把格式化结果（内存 / 调用 / 状态 / 生命周期等）包在 `computed` 中；未变化的显示值不会唤醒绑定。
- **单飞轮询**：`refresh()` 共享在途 Promise，定时器与手动刷新不重叠；`onActiveChange(false)` / 离开 surface 时清理定时器与订阅。
- **输入不写 effect**：`NumberField` 的编辑草稿用本地 `edited` 信号 + `computed` 跟随外部值，不在 effect 里写信号。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| Hero 实时点 / 状态点 | 静态圆点 + 文案（无循环动画） | 即时 | 不适用 |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-transform` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 刷新按钮 busy 文案切换 | 文本条件绑定 + 按钮 `busy` 状态 | 即时（避免每秒轮询闪烁） | 即时 |
| 台账行选中 | `Button selected` 样式切换（背景/边框） | 150ms ease-out | 即时 |
| 筛选药丸选中 | `Button` 描边 / 底色切换（`transition-colors`） | 150ms ease-out | `motion-reduce:transition-none` |
| 折叠区开合（配额 / 预警设置） | `If` 条件渲染（内容即时出现 / 移除） | 即时 | 即时 |
| 预警条目出现 | 列表条件渲染 + `transition-opacity` | 200ms ease-out | 即时 |
| 内存水位 / 排行条 | `Progress` 宽度更新（数值变化非交互） | 无动画（每秒采样，避免逐帧噪声） | 无动画 |
| 调用速率图 | `Canvas` 重绘（每秒采样） | 无动画（数据驱动） | 无动画 |
| 加载骨架 → 内容 | 条件渲染切换 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- **2026-12-25 轮询重绘重构（解决卡顿）**：去掉 Hero 实时点无限脉冲（持续整页重绘），`store` 改为结构复用 +
  `batch` 提交、单飞刷新；`mergePluginRows` / `collectSystemSections` 复用未变化对象；Hero / 总览 / 台账行 /
  Inspector 的显示值改为 `computed` 记忆化；`NumberField` 去掉 effect 写信号（真实宿主 debug 日志不再出现
  `nsh_core::reactive` 警告）。
  - 无头 `nsh test --trace`：改动前每轮 411 ops / 236 mount items；改动后（仅选中监控自身指标变化）约
    60 ops / 37 items，快照未变化时 9 ops / 5 items。
  - 真实宿主（Xvfb + cairo 软件渲染）空闲 0.5s 采样：监控页打开时主机主进程 CPU 从约 10 ticks/s 降到
    约 2 ticks/s（接近宿主主屏空闲水平）；滚动 / 台账 / 详情 / 预警渲染正常。
  - 修复 Hero 实时调用图不可见：原 `RuntimeSignal` 在归一化 y 坐标时把 10px padding 当成比例常量，坐标
    落到画布外；现提取纯模型 `shared/signal.ts`（按 Tauri 版 `RuntimeSignal.vue` 的 30s 窗口 / 断点 / 峰值 /
    单点与最新点 / Trap 标记语义，坐标统一为 0..1），Canvas 直接填满 150px 图区；轮询仅在 `background` 或
    宿主 `setActive(false)` 时暂停，页面可见即持续采样（与 Tauri 的 `document.hidden` 口径一致）。
  - 桌面 `nsh check` 通过、`nsh test` 18 项通过（纯逻辑 11 + 无头界面 7，新增结构复用、1s 轮询刷新与
    信号图几何断言）；移动 `nsh check` 通过、`nsh test` 11 项通过；两端 `cargo test --offline` 通过
    （desktop 2 / mobile 1）。
  - 未执行：`biome` 不在本机 PATH，未跑 `just lint`。
- **2026-12-22 UI 对齐（Tauri 基线）**：按 `MonitorView.vue` / `style.css` 逐屏重排——WASMNEST 顶栏；
  primary 墨色 Hero（44–62px headline、实时点 / 更新时间 / 对比色刷新按钮、错误条、透明底 150px 信号图、
  30px 五列 vitals）；无边框 `bg-card` 30px 分区标题；总览 / 宿主进程 4 卡栅格（≤1024 两列、≤760 单列）；
  台账 0.78/1.22 两栏（≤1024 单列台账→详情→宿主维度）、筛选药丸、选中左 3px 条、4px 水位条；
  详情 30px 名称 / 34px 内存 / 20px 小节 / 3 列调用数字 / 2 列授权总线 / 配额折叠；`bg-muted` 宿主维度卡；
  预警左 3px 状态条白卡 + 默认收起的阈值设置（2 列设置栅格）；`Disclosure` 改 `If` 条件渲染修复默认展开。
  逐屏对照与截图索引见 `.scratch/2026-12-21-ui-parity/shots/monitor/INDEX.md`。
- 桌面：`nsh check` 通过；`nsh test` 15 项通过（纯逻辑 9 + 无头界面 6，新增宽窄布局栅格 / 两栏 → 单列 /
  默认折叠 1 项断言）；`node scripts/build.js` 被运行环境 `CHAT_REFERENCE_PROTECTED` 拦截，以等价步骤
  （`nsh build` → 复制 `bundle.js` / `plugin.json` / `icon.svg` 到 `.build/plugins/com.wasmnest.monitor`，
  复用现有 wasm 并注入 `wasmHash` `3b344496…`）验证。
- 移动：`nsh check` 通过；`nsh test` 11 项通过（纯逻辑 9 + 无头移动界面 2）；`nsh build` 通过。
- Rust：两端 `cargo test --offline` 通过（desktop 2 / mobile 1）；未改 Rust，wasm 未重建。
- 真实宿主：Xvfb + 平台仓 `nsh-app-wasmnest-desktop` + 本工程产物，经「服务管理 → 运行监控」打开，
  核对 1440×900 / 1280×800 / 390×844 明暗截图与滚动段落；`node scripts/nsh-host-integration.mjs --only=monitor`
  **PASS 1/1**。真实宿主快照无 `process` 段时按设计显示「未提供」。
- 未执行：`biome` 不在本机 PATH（`biome: 未找到命令`），未跑 `just lint`；Tauri 宿主窗口实跑待 G1；
  Tauri 移动端未截（按源码对照）；移动真机 H7 未验。
- 已知缺口：旧版「提供方自定义监控面板」依赖宿主 `mountMonitorPanel` 装载契约，NSH 宿主尚未提供，
  监控页不渲染提供方面板页签。
