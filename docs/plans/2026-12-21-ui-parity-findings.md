# UI 对齐共享前置 findings（G1 / G2 子集，2026-12-21）

> 本文件记录 UI 对齐计划（`docs/plans/2026-12-21-nsh-ui-parity-with-tauri.md`）中 G2 的**小件 copy-in 子集**探针结论；
> 大库 nshm 探针尚未执行，G2 看板状态保持「待认领」，待后续 owner 按 §3.2 完整验证。

## 1. G2 子集：shadcn-nsh v0.20.0 `Card` copy-in 探针

- **来源**：`https://github.com/aningdev/shadcn-nsh` tag `v0.20.0` 的 `packages/ui/card.tsx`
  （仓库 MIT；该文件头注明源自 NSH `examples/nsh-gallery-ui`，Apache-2.0, © Longbridge, modified）。
  版本线核对：计划 §3.1 记录 shadcn-nsh v0.20.x 要求 NSH CLI v0.9.0，与本仓 `nsh 0.9.0 (24aaed6)` 一致。
- **源码结构**：`Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardAction` / `CardContent` / `CardFooter`，
  依赖该库自己的 `../theme`、`./lib/look`、`./lib/sizes`、`./lib/surface`（`SurfaceFrame`、density、cardSurface 等）。
  因此**不能只拷一个文件直接用**；直接拷整库会带入其主题 / 密度系统，与本仓 `theme.json` 语义 token 冲突。
- **本仓落地方式**：在 `apps/latency-bench/shared/ui/card.tsx` 按同一部件命名与组合思路重写：
  - `Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardContent` / `CardFooter`
  - 新增 G3 要求的 `CardGrid`（CSS grid + `onLayout` 实测宽度断点：≥1100pt wide，≥760pt medium，其余单列；
    `gridTemplateColumns: repeat(N, minmax(0, 1fr))`）与纯函数 `cardColumns`。
  - 样式全部改绑本 app `theme.json` 语义 token（`bg-card` / `border-border` / `rounded-(--radius)` / `text-*`），
    零第三方运行时依赖，未改 `nsh.json` / `nsh.lock` / `package.json`。
  - 参考页面：`apps/latency-bench/shared/BenchApp.tsx` 的七档位卡（`CardGrid columns={{ wide: 4, medium: 2 }}`）。
- **验证（latency-bench 工程）**：
  - `nsh check` 通过；`nsh test` 14 项通过（含新增栅格断点 / 4-2-1 列 layout / 390 宽换行断言）；
  - `node scripts/build.js` 通过（`bundle.js` 26.6 KB js + 64.6 KB bytecode；wasmHash 未变）；
  - `biome lint .`（@biomejs/biome 2.6.11）0 error；新增 `shared/**` 文件无诊断；
  - 无网络 / 无 DOM API / 无 npm 运行时；真实 NSH 宿主装载与交互验证通过（见 `apps/latency-bench/DESIGN.md`）。
- **结论**：**小件 copy-in 路线可行**（按需重写部件并改绑本仓 token；不引入外部包）。
  `Card` 系列目前只落在 latency-bench `shared/ui/`，其它 app 可按同一 API 拷贝引用（G3 交付口径）。

## 2. G1 子集：latency-bench Tauri 基线截图

- Tauri 应用 worktree 的 `apps/latency-bench/desktop` 安装依赖并 `pnpm run build:frontend` 出旧挂载包
  `dist/index.js`，在临时预览页（mock `AppMountEnv`）里用 Chromium 实跑截图：1440×900 / 1280×800 / 390×844。
- **未起 Tauri 宿主窗口**（该 worktree 无 `node_modules` / 宿主构建产物，且旧 Tauri 宿主为独立大构建）；
  latency-bench 是整面视图，应用面不依赖宿主 chrome。其它 11 个端点的 G1 截图归档仍待认领。
- 截图与索引：`.scratch/2026-12-21-ui-parity/shots/latency-bench/`（含 `INDEX.md`）。

## 3. 未执行的 G2 完整清单（待后续 owner）

- nshm / 大库探针：`nsh add` 复现性与 `nsh.lock`、`nsh-flow@0.1.x`、`nsh-o11y@0.3.0`、Nacre、`nsh-ui-sdk`、
  `nsh-icon`、`nsh-system-controls`、`nsh-thinking-orbs@0.7.0`、`nsh-gpu-lexer` 等候选的兼容 / 体积 / 主题冲突验证；
- 打包（`scripts/ci/build-app.mjs` / `package-plugins.mjs`）、无网络冷缓存构建；
- 若采用 nshm，更新 `AGENTS.md` §2 与 `docs/FRONTEND.md` 的依赖口径与允许清单。

## 4. 其他观察（供后续 owner）

- 平台宿主 `test-host` 自动化在当前工作树仍会在启动期弹出无关插件（语音输入服务）的「文件访问授权」弹窗
  （`docs/integration-testing.md` §4.6 第 3 项），会遮挡后续场景交互；本次 latency-bench 的自动交互步即因此失败，
  隔离 XDG + 手动点「拒绝」后同一宿主二进制 / 真实产物交互正常。
- `scripts/lib/host-integration-scenarios.mjs` 的 latency-bench 点击坐标依赖布局，已从 `[76, 242]` 更新为 `[180, 213]`
  （按 1280×800 截图像素测算 0 B 档位卡中心）；后续改档位区布局时需同步更新该坐标。
- `nsh test --target web` 在本机不可用：缺 `~/.local/share/nsh-glibc/.../runtime/web` 运行时；
  三档宽度视觉核对改用真实 NSH 宿主窗口 resize + Xvfb 1440×900。

## 5. 其他观察（net-config，2026-12-22）

- **NSH 真实宿主没有 WebCrypto，也没有标准 `crypto` 模块**：实测宿主 JS 沙箱里
  `globalThis.crypto` 为 `undefined`，`import ... from "crypto"` 在装载 bundle 时报
  `Error loading module 'crypto'`（`nsh test` 无头引擎两者都有，所以单测发现不了）。
  net-config 的「本地复算 PeerId 指纹」因此改走纯 TS SHA-256
  （`servers/net-config/shared/relay/sha256.ts`），口径不变（`sha256(ed25519 公钥)`）。
  其它使用 `crypto.subtle` 的代码（如 `servers/assistant/shared/tools/runtime.ts`）在真实宿主
  可能同样受影响，请各 owner 在真宿主目验时核对。
- **真实宿主 `host_settings` 暗色种子**：在隔离 `XDG_DATA_HOME/wasmnest/wasmnest.db` 的
  `plugin_storage` 表插入 `('__system__', 'host.settings.v1', '{"appearance":"dark"}')` 即可让
  宿主以暗色启动（`Settings` 有 `#[serde(default)]`）；`plugin_storage` 的 `value` 是 JSON 文本，
  业务插件 KV（如 net-config 的 `network.relay` / `network.wanPolicy`）同样按
  `plugin_id = <插件 id>` 预置即可得到配置态截图。

## 6. 其他观察（news，2026-12-22）

- **真实宿主 `nsh/base` `Tabs` / `Tab` 渲染为空白**：news 顶栏改用 `Tabs`（`indicatorClass`）后，`nsh check` / `nsh test` 均通过，但真实桌面宿主里整个 AppView 内容区空白（无任何 JS 错误日志）。回退为 `View` + `Text` + `role="tab"` 自绘后正常。后续 owner 在真实宿主使用 `nsh/base` 的 `Tabs` 前先做真宿主探针。
- **NSH 的 `lineHeight` 是像素值，不是倍数**：`style={{ fontSize: 26, lineHeight: 1.28 }}` 会让文字行高塌成 1.28px、标题与相邻行重叠；应写 `lineHeight: 33`（26×1.28）。`text-*` 的 Tailwind 行高类（`leading-7`）是像素口径，可正常用。
- **`text-secondary` 类映射到背景色 token `secondary`（#efede7）**，不是 Tauri 的 `--text-secondary` 文字色；次级文字统一用 `text-muted-foreground`。
- **真实宿主授权弹窗**：news 首次装载会按网络地址逐个弹「网络访问授权」；隔离 XDG 时复制真实宿主 `~/.local/share/com.wasmnest.app/wasmnest.db` 到 `xdg/data/wasmnest/wasmnest.db` 可复用已有 `plugin_auth_records`（network allow）与免手动点击。
- **news 插件私有库种子**：`<XDG_DATA_HOME>/<WASMNEST_USER_PLUGINS_DIR>/com.wasmnest.news/plugin.db`（宿主 `plugin_db_root` = `user_plugins_dir`），表结构见 `apps/news/rust/core/src/store.rs` 的 `SCHEMA`；预置时须同时写 `meta.schema_version=4` 与 `meta.seeded=4`（否则 activate 会重复播种导致 `UNIQUE constraint failed: circles.id`），并把 sources 的 `enabled` 置 0 避免宿主联网刷新覆盖种子。
- **深色截图种子**：在隔离宿主主库 `plugin_storage` 插入 `('__system__', 'host.settings.v1', '{"appearance":"dark"}')` 即可深色启动。

## 7. 其他观察（monitor，2026-12-22）

- **G1 子集（monitor）**：Tauri 桌面 `monitor` 旧挂载包在预览页（`.scratch/2026-12-21-ui-parity/preview/tauri-monitor.html`）
  以 mock `monitor.snapshot`（6 插件 + `task` + `process` 段）与 `plugin_list_loaded` 实跑，截 1440×900 / 1280×800
  明暗 + 390×844 明暗与 3 个滚动段落；Tauri 移动端组件树未截（H7）。截图与映射见
  `.scratch/2026-12-21-ui-parity/shots/monitor/INDEX.md`。
- **NSH 0.9 `Collapsible` 的 `content` 在 `open=false` 时仍留在树中且真实宿主可见**：monitor 原 `Disclosure`
  传 `open={open()} reveal content={...}` 时，阈值设置 / 配额区默认展开（无头 `app.shows` 与真实宿主截图均可见）。
  改用 `open` 信号 + `<If when={open()}>` 条件渲染内容后，默认收起正确、无头与真实宿主一致；其它 owner 使用
  `Collapsible` 做默认折叠区前请先在真实宿主确认。
- **monitor 真实宿主快照可能没有 `process` 段**：NSH 宿主当前 `monitor.snapshot` 返回插件指标与 `task` 段，
  `process` 缺失时页面按设计显示「未提供」文案，不伪造数字（截图 `host-1280-light-s12` 可见）。
- **真实宿主暗色种子同 net-config**：`plugin_storage` 插入 `('__system__', 'host.settings.v1', '{"appearance":"dark"}')`；
  隔离 XDG 下打开服务面用 `xdotool` 经「服务管理」第 3 张卡（`[237,532]`，1280×800）进入，再 resize 到目标尺寸。
