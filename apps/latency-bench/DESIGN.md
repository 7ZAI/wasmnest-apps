# Latency Bench 设计系统（NSH 版）

`apps/latency-bench` 桌面 NSH TSX 界面的设计、动效与验证基线。单面应用：无路由、无 i18n、无宿主权限。

## 设计目标

- **测量语义不变**：七档载荷体积（0 B / 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB）、两种回显模式（`ack` / `full`）、三段计时（`tClick` → `tResp` → `tDone`）与 `len` / FNV-1a `hash` 完整性锚点与旧 Vue 实现逐项对齐。
- **原始序列单一事实源**：NSH 无 DOM 全局，旧 `window.__benchRuns` 改为 `shared/bench.ts` 的模块级 `benchRecorder.runs` 与 `onRecord` 注入钩子；界面只展示结果行，不做统计。
- **失败可见**：`app.invoke` 失败时结果行显示 `失败：<错误码>`，不显示假的成功；命令错误经 `describeHostError` 转成稳定文本。
- **运行中互斥**：`running` 期间所有档位按钮禁用并进入 busy 状态，避免并发测量污染耗时口径。
- **零宿主权限**：`nsh.json` 只声明 `app.invoke` 与 `route`（根路径自报）；不读存储、不订阅事件。

## 主题与 token

`theme.json` 复用服务层统一的暖色语义 token（浅 / 深两套）。展示代码只用语义 token class（`bg-background`、`bg-card`、`text-muted-foreground`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角；测量数值用等宽字体 `font-mono`。

## `ui` 层（`shared/ui.tsx`）

`Button`（primary / secondary / ghost / danger，sm / md，`selected` / `busy` / `disabled`）、`Card`、`SectionHeader`、`Hint`、`Tag`、`ErrorNotice`、`EmptyState`。页面只组合这些组件，不直接用 `nsh/base` 控件或裸色值。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 回显模式切换（`selected`） | `selected` 样式切换（`border-border-strong bg-accent`） | 150ms ease-out | 即时 |
| 运行 busy / 禁用态 | Button `busy` / `disabled` 状态（`opacity-40`） | 即时 | 即时 |
| 新结果行出现 | 条件渲染 + `List` 行插入（最新在前） | 即时 | 即时 |
| 空态 → 结果列表 | `List` 的 `empty` 槽位切换 | 即时 | 即时 |
| 失败结果行 | `If` 分支切到 danger 文案 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

## 能力与差异记录

- **计时源**：NSH 0.9 全局提供 `performance.now()`（JS 上下文启动起毫秒、亚毫秒精度）与 `requestAnimationFrame`，与原实现口径一致：`tClick` = 点击 handler 进入，`tResp` = `app.invoke` 应答落手，`tDone` = 状态提交后连续两个 `rAF` 回调完成。未改变统计口径。
- **原始序列读取**：旧 `window.__benchRuns` 不再存在。模块级 `benchRecorder.runs` 通过 `shared/bench.ts` 导出，`benchRecorder.onRecord(fn)` 可注入记录钩子；界面每行显示 `#序号`、`len` 与 `hash`，无头测试可读可见文本。
- **性能注意**：8 MB 档在测试中只做档位数值断言，不在 QuickJS 测试脚本里逐字节扫描（会触发 2s 脚本预算）；载荷生成 `payloadOf` 仍在计时区间外缓存。

## 验证记录

- `nsh check`：通过。
- `nsh test`：11 项通过（纯逻辑 7 + 无头界面 4：初始渲染与根路由自报 / `0 B` 走 `bench.noop` 与记录行 / `ack` 与 `full` 命令参数及 `len`/`hash` 展示 / 宿主拒绝错误可见）。
- `pnpm run build`：通过，产物含 `bundle.js`、`plugin.json`、`icon.svg`、`wasmnest_plugin_latency_bench.wasm`，`wasmHash` 已注入。
- `cargo test --offline --manifest-path apps/latency-bench/desktop/rust/Cargo.toml`：5 项通过。
- **未执行**：真实宿主窗口截图与明暗两套视觉核对（本机仅无头验证）；旧 Tauri WDIO E2E（`e2e/specs/latency-bench.spec.ts`）随 Tauri 退役不可复用，真实宿主点击矩阵待平台 NSH 播放器可用后补验。
