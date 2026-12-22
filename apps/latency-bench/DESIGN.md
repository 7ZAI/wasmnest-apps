# Latency Bench 设计系统（NSH 版）

`apps/latency-bench` 桌面 NSH TSX 界面的设计、动效与验证基线。单面应用：无路由、无 i18n、无宿主权限。

## 设计目标

- **测量语义不变**：七档载荷体积（0 B / 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB）、两种回显模式（`ack` / `full`）、三段计时（`tClick` → `tResp` → `tDone`）与 `len` / FNV-1a `hash` 完整性锚点与旧 Vue 实现逐项对齐。
- **原始序列单一事实源**：NSH 无 DOM 全局，旧 `window.__benchRuns` 改为 `shared/bench.ts` 的模块级 `benchRecorder.runs` 与 `onRecord` 注入钩子；界面只展示结果行，不做统计。
- **失败可见**：`app.invoke` 失败时结果行显示 `失败：<错误码>`，不显示假的成功；命令错误经 `describeHostError` 转成稳定文本。
- **运行中互斥**：`running` 期间所有档位按钮禁用并进入 busy 状态，避免并发测量污染耗时口径。
- **零宿主权限**：`nsh.json` 只声明 `app.invoke` 与 `route`（根路径自报）；不读存储、不订阅事件。

## 主题与 token

`theme.json` 复用服务层统一的暖色语义 token（浅 / 深两套）。展示代码只用语义 token class（`bg-background`、`bg-card`、`text-muted-foreground`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角；测量数值用等宽字体 `font-mono` + `tabular-nums`。旧 Tauri `BenchView.vue` 的配色是硬编码暗色（`#141a20` / `#232a32` / `#ffd166` 等，只有一套外观）；NSH 版改由语义 token 驱动，明 / 暗两套都在真实宿主截图核对（见下）。

## `ui` 层（`shared/ui/`）

| 组件 | 文件 | 说明 |
| --- | --- | --- |
| `Button` | `button.tsx` | primary / secondary / ghost / danger；sm / md / tile；`selected` / `busy` / `disabled`。`tile` 用于档位卡（`min-h-11`，保证指针与触控目标）。 |
| `Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardContent` / `CardFooter` | `card.tsx` | **G3 自适应卡片参考实现**：部件划分对齐 shadcn-nsh v0.20.0 `card.tsx`，样式改绑本 app 语义 token；`CardContent` 占满剩余高度，`CardFooter` 换行靠尾对齐，等高卡片底部操作区落在同一基线。 |
| `CardGrid` | `card.tsx` | CSS grid 自适应栅格：按栅格自身 `onLayout` 实测宽度切换列数（≥1100pt → `wide` 默认 3；≥760pt → `medium` 默认 2；其余单列）；`minmax(0, 1fr)` 防长内容撑破；导出纯函数 `cardColumns` 与断点常量 `CARD_GRID_WIDE_MIN` / `CARD_GRID_MEDIUM_MIN`。其它 app 可按同一 API 拷贝本文件并改绑自家 token。 |
| `Segmented` | `segmented.tsx` | 分段单选控件：包装 `nsh/base` 的 `ToggleGroup` + `Toggle`（键盘焦点、方向键、`aria-pressed` 语义由 base 提供），外观与仓内其它 app 的 `Segmented` 一致。 |
| `SectionHeader` / `Hint` / `Tag` / `ErrorNotice` / `EmptyState` | `surface.tsx` | 页头与通用反馈块。 |

页面只组合这些组件与布局原语（`View` / `Text` / `List`），不直接用 `nsh/base` 控件或裸色值。

## 逐屏对照 Tauri 基线（2026-12-21）

Tauri 基线源：`tauri-version` worktree `apps/latency-bench/desktop/src/components/BenchView.vue`；截图来自该 worktree 旧挂载包（`pnpm install --frozen-lockfile && pnpm run build:frontend` 产出的 `dist/index.js`）在临时预览页（mock `AppMountEnv`）里的 Chromium 实跑。**未起 Tauri 宿主窗口**：本 app 是整面视图、不依赖宿主 chrome，应用面即全部对照范围；Tauri 宿主窗口实跑待 G1 统一补证。截图与索引见 `.scratch/2026-12-21-ui-parity/shots/latency-bench/INDEX.md`。

| 区块 | Tauri 基线（`BenchView.vue`） | NSH 实现 / testID | 结论 |
| --- | --- | --- | --- |
| 页头标题 / 说明 | `h1` 16px + 13px muted 说明；文案「…原始序列在 `window.__benchRuns`」 | `SectionHeader`（`bench-header`）；说明改为「…原始序列在模块级记录器（`benchRecorder.runs`）」 | 排版对齐；原始序列载体文案按 NSH 事实改（无 DOM 全局） |
| 回显模式 | `role="radiogroup"`「回显模式」+ 两个按钮（ack / full），选中态高亮，运行中禁用 | `Segmented`（`bench-modes`，项 `bench-mode-ack` / `bench-mode-full`），`ToggleGroup` + `Toggle`，`aria-pressed` 可见 + 无障碍语义，运行中禁用 | 已对齐（选中态与禁用态可见；分段形态沿用仓内规范） |
| 七档载荷按钮组 | `.sizes` 换行按钮行（85×33，gap 8，圆角 8），运行中禁用 | `CardGrid columns={{ wide: 4, medium: 2 }}`（`bench-sizes`）+ `Button size="tile"`（`bench-run-<id>`）；宽 4 列 / 中 2 列 / 窄 1 列，`min-h-11`，`disabled` + `busy` | 按计划改自适应档位卡（4 / 2 / 1）；按钮形态、运行中禁用对齐 |
| 结果列表 | 顶部分隔线 + gap 4；空态 muted 文案；行：键列 `min-width:150px`（muted）+ 三段耗时文本；失败行红色 | 结果区 `border-t border-border pt-3` + `List`；行 `bench-result-<seq>`：键列 `min-w-36`，三段耗时 `tabular-nums`，`len`/`hash` `font-mono tabular-nums`；失败行 `text-danger-ink`；空态 `EmptyState`（`bench-empty`） | 已对齐；窄窗 `flex-wrap` 换行不溢出；额外显示 `len`/`hash` 数据锚点 |
| 运行中 / 失败态 | 运行中所有按钮 disabled（opacity .5）；失败文本「失败：<error>」 | `Button` disabled + `busy`（opacity-40）；失败行「失败：<describeHostError>」 | 已对齐 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press（档位卡） | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 分段控件 hover / 选中切换 | `hover:bg-accent/60`、`aria-pressed:bg-primary` + `transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 运行 busy / 禁用态 | Button `busy` / `disabled`（`opacity-40`） | 即时 | 即时 |
| 新结果行出现 | `List` 行插入（最新在前） | 即时 | 即时 |
| 空态 → 结果列表 | `List` 的 `empty` 槽位切换 | 即时 | 即时 |
| 失败结果行 | `If` 分支切到 danger 文案 | 即时 | 即时 |
| 卡片栅格列数随窗口断点变化 | `onLayout` 更新 `gridTemplateColumns` 后重排（窗口尺寸由用户控制，不做位移动画） | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

## G3 自适应卡片 / 栅格验收

- 断点按**栅格自身宽度**（`onLayout`）判定：≥ 1100pt → `wide`，≥ 760pt → `medium`，其余 1 列；默认 3 / 2 / 1，latency-bench 档位区用 4 / 2 / 1。
- 无头测试 `size tiers adapt 4 / 2 / 1 columns to the card grid width` 用 `app.layout()` 在 1440×900、1000×800、390×844 三档断言列位置与不裁切；`result rows wrap inside a 390pt window without clipping` 断言 390 宽下结果行换行（行高 > 24pt）、不裁切、不出视口。
- 真实宿主截图覆盖 1440×900 / 1280×800 / 390×844 的明 / 暗两套（见验证记录）；长标题 / 长路径靠 `minmax(0, 1fr)` + 文本自然换行处理；`CardFooter` 用 `justify-end` + `flex-wrap`，`CardContent` `flex-1` 让等高卡片底部对齐。

## 能力与差异记录

- **计时源**：NSH 0.9 全局提供 `performance.now()`（JS 上下文启动起毫秒、亚毫秒精度）与 `requestAnimationFrame`，与原实现口径一致：`tClick` = 点击 handler 进入，`tResp` = `app.invoke` 应答落手，`tDone` = 状态提交后连续两个 `rAF` 回调完成。未改变统计口径。
- **原始序列读取**：旧 `window.__benchRuns` 不再存在。模块级 `benchRecorder.runs` 通过 `shared/bench.ts` 导出，`benchRecorder.onRecord(fn)` 可注入记录钩子；界面每行显示 `#序号`、`len` 与 `hash`，无头测试可读可见文本。
- **性能注意**：8 MB 档在测试中只做档位数值断言，不在 QuickJS 测试脚本里逐字节扫描（会触发 2s 脚本预算）；载荷生成 `payloadOf` 仍在计时区间外缓存。
- **G2 子集探针**：G3 的 `Card` 部件划分参考了 shadcn-nsh v0.20.0 `packages/ui/card.tsx`（NSH 0.9 兼容线）的公开源码结构，未拷入其主题 / 依赖模块，零第三方运行时依赖；记录见 `docs/plans/2026-12-21-ui-parity-findings.md`。

## 验证记录

- `nsh check`：通过。
- `nsh test`：**14 项通过**——纯逻辑 7 项 + 无头界面 7 项（原有 4 项：初始渲染与根路由自报 / `0 B` 走 `bench.noop` 与记录行 / `ack` 与 `full` 命令参数及 `len`/`hash` 展示 / 宿主拒绝错误可见；新增 3 项：`cardColumns` 断点 / 档位栅格 4-2-1 列实测 / 390 宽结果行换行不裁切）。
- `node scripts/build.js`：通过，产物含 `bundle.js`、`plugin.json`、`icon.svg`、`wasmnest_plugin_latency_bench.wasm`，`wasmHash` 已注入（`ea2ff878…231d3`，wasm 未变）。
- `cargo test --offline --manifest-path apps/latency-bench/desktop/rust/Cargo.toml`：5 项通过。
- Biome lint（`@biomejs/biome` 2.6.11，`biome lint .`）：**0 error**（166 条 warning 为仓内既有）；本次新增 / 修改的 `shared/**` 文件无诊断。
- `node --test scripts/__tests__/*.test.mjs`：126 项通过（含 host-integration 场景表校验；场景点击坐标已随档位卡布局从 `[76,242]` 更新为 `[180,213]`）。
- **真实宿主目验**（Xvfb 1440×900 + 平台仓 `nsh-app-wasmnest-desktop` debug 宿主 + 本工程真实 `.build/plugins/com.wasmnest.latency-bench` 产物）：
  - 初始态 / 点击 `0 B (noop)` 出结果行 / 切 `full` 并跑 `1 KB` 出第二行，均为真实命令往返；
  - 1440×900、1280×800、390×844 三档宽度 × 明 / 暗两套截图核对：档位列数 4 / 4 / 1，结果行在 390 宽换行不溢出、不裁切，暗色 token 可读；
  - 截图：`.scratch/2026-12-21-ui-parity/shots/latency-bench/nsh-*.png`（清单见同目录 `INDEX.md`）。
- **`node scripts/nsh-host-integration.mjs --only=latency-bench`**：宿主装载、AppView 首屏渲染、功能日志断言均通过；自动交互步被平台宿主启动期弹出的无关「语音输入 请求读取文件」授权弹窗遮挡（`docs/integration-testing.md` §4.6 第 3 项：宿主 prompt 无自动应答），非本 app 缺陷。同宿主二进制 + 真实产物在隔离 XDG 下点「拒绝」后交互已手工验证通过。待平台补 prompt 自动应答后再跑自动门禁。
- **未执行 / 缺口**：Tauri 宿主窗口实跑（基线截图来自旧挂载包预览实跑，见上）；旧 Tauri WDIO E2E 随 Tauri 退役不可复用。
