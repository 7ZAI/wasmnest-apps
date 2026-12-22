# 测试规范 —— NSH 测试分层与真实宿主集成验证

> 本文件是本仓**测试规范的唯一入口**：测试分层与选型、无头测试（`nsh test`）的本仓落点、
> 真实宿主集成测试（`just test-host`）的运行方式 / 判据 / 场景 / 当前实测与阻塞，
> 以及新增工程时怎么补。
>
> 真源分工（不复制）：
>
> - **NSH 测试模型与 API**（`nsh/test` 的 `open` / 选择器 / 步骤 / 模拟网络 / 手动时钟 /
>   `--target` / `--trace` / `testID`）：<https://nsh.dev/zh-CN/docs/testing-and-trace/>。
>   本机 `nsh` CLI 为 0.9.0，选项以 `nsh test --help` 为准（官方文档对应当前主线版本，
>   个别能力如 `--headless` 本机 0.9.0 未列出）。
> - **通用测试底线**（禁止交付 / 锁纪律 / 验证底线）：`../wasmnest/docs/public/testing.md`。
> - 前端测试口径：`docs/FRONTEND.md` §6；Rust 后端：`docs/BACKEND.md` §7。

## 1. 分层：无头测试 ≠ 能看到界面的集成测试

| 层 | 命令 | 形态 | 证明什么 | 看到界面？ |
| --- | --- | --- | --- | --- |
| 应用逻辑 / 界面流程（无头） | 工程内 `nsh test`；仓根 `just test-run` 逐工程串行 | NSH 无头引擎（真实响应式图 / 渲染器 / 组件 / 布局 / 列表虚拟化 / QuickJS，60 Hz 帧）**不启动窗口、不启动宿主**；宿主由 `open(..., { host: { params, handlers } })` 的假宿主扮演 | 逻辑、store、组件、完整用户流程（真实命令名 / 参数、屏幕文本与选择器断言） | 无窗口；断言的是视图模型与 `app.texts()` |
| NSH 真实平台窗口 | `nsh test --target linux`（NSH 自带开发宿主，真实 GTK 窗口） | 平台自己的输入（点击 / 键入 / 滚轮）+ `app.screenshot()` | 平台输入 / 渲染 / 主题等平台行为 | 有窗口；**当前不用于本仓宿主验证**（见下方注） |
| **真实宿主集成（本仓 e2e）** | **`just test-host`**（= `node scripts/nsh-host-integration.mjs`） | **Xvfb + 平台仓真实 NSH 桌面宿主 `nsh-app-wasmnest-desktop` + 本仓真实 `.build/plugins/<pluginId>` 产物**；`xdotool` 驱动真实窗口；日志 + 像素断言 + 截图 | 宿主能装载插件、app 能打开（AppView 真加载）、wasm 插件真激活、首屏真渲染、无致命错误；可选一次真实点击 → 命令 → 界面回流 | **有窗口（虚拟显示器）+ 截图落盘** |
| 手工看界面 / 调试 | 工程内 `node scripts/dev-host.js` | 本机显示器上的真实宿主窗口 + `build.js --watch` 热重载 | 开发时目验 | 有窗口，可直接操作 |
| Rust 后端 | `cargo test --manifest-path <crate>/Cargo.toml` + wasm 目标构建 | native 单测 + wasm 构建 | 业务核、命令面、权限 | 无 |
| 跨端协议互连 | `../wasmnest-test/cross-end-tests` `cargo test` | 真实桌面 / 移动插件 over TCP | 配对 / 认证 / 终端流 / 事件通道等协议级互连 | 无 |

口径：

- 本仓说「**e2e / 集成测试 / 能启动宿主**」= 第 3 行 `just test-host`：起的是**平台仓的
  WasmNest 桌面宿主**，加载的是**本仓构建出来的真实插件产物**（wasm + TSX bundle）。
- `nsh test`（无头）是快回归层：不启动宿主、不启动窗口，`host.call` / `host.post` 由测试里的
  假宿主回答。它**不能替代**真实宿主集成——真实 wasm 插件在宿主里激活、真实权限链
  （目录授权 / 网络授权）、真实 AppView 装载与渲染只能在 `test:host` 里验。
- 旧 Tauri / WDIO E2E（`e2e/`、`scripts/e2e*.mjs`、`docs/E2E.md`、`docs/verification/`）
  已随 NSH 化删除，不要恢复。

> 为什么不用 `nsh test --target linux` 做宿主集成：`--target` 跑的是 NSH 自带的开发宿主
> （本机 `nsh-linux-host` 还缺 `libwebkitgtk-6.0.so.4`），不是 WasmNest 宿主；它既没有
> `host.call` 的 WasmNest 协议，也不会加载插件 / wasm 后端。真实宿主验证必须起平台仓的
> `wasmnest-desktop` 宿主（`test:host` 做法）。

## 2. 无头测试（`nsh test`）

### 2.1 落点与命令

- 测试文件：`apps/<slug>/<end>/src/__tests__/*.test.ts(x)`；`apps/bedcode/<end>/tests/*.test.ts(x)`
  （多文件，`tests/index.test.ts` 汇总导入，`test:run` 传该入口）。`servers/<slug>/<end>/src/__tests__` 同此。
- 跑法：工程内 `nsh check`（类型检查）与 `nsh test`（无头一次性执行）；
  仓根 `just check` / `just test-run`（`scripts/run-apps.mjs` 逐工程串行）。
- 每 app 至少覆盖：契约（`mount` 入口 / 命令名与参数）、关键逻辑（纯函数 / store / 状态机）、
  边界与错误路径。
- 禁止：无断言 / 恒真断言 / 只测 mock / 快照替代行为断言（`../wasmnest/docs/public/testing.md` §2）。

### 2.2 本仓写法：`open` + 假宿主

app 是挂在 WasmNest 宿主里的插件：TSX bundle 经 `host.call` / `host.post` 与宿主通信
（`app.invoke` 等命令）。无头测试用 `nsh/test` 的 `open()` 起应用，并用 `host.handlers` 扮演宿主：

```tsx
import { expect, open, test } from "nsh/test";

const app = await open("../../App.tsx", {
  host: { params, handlers: backend.handlers }, // 假宿主：按名字回答 app.invoke / route / app.backResult …
  width: 1200,
  height: 820,
  platform: "linux",
});
await app.waitFor("id:chat-view");
await app.press("id:bench-run-0");
expect(app.texts()).toContain("#1 · 0 B (noop) · noop");
expect(app.host.calls()).toContainEqual({ name: "app.invoke", data: { command: "bench.noop", args: null } });
```

- `handlers` 没有列出的名字调用会失败（与「不处理任何调用的宿主」一致），因此
  `app.host.calls()` / `app.host.posts()` 的断言同时锁住「app 调了什么命令、带什么参数」。
  各 app 的 `makeHost` / `makeBackend` / `openParams` 夹具（如 `shared/__tests__/fakeHost`）
  就是本仓的「假 WasmNest 宿主」。
- `open` 选项（`storage` / `network` / `clock` / `modules` / `viewport` / `locale` / `colorScheme` / `url` …）、
  选择器（`id:` / `label:` / `text:` / `role:` / `view:`、`>>`、`nth=`）、步骤（`press` / `longPress` /
  `type` / `clear` / `submit` / `scroll` / `hover` / `wheel` / `rightClick` / `paste` / `drag` /
  `keyboard.*` / `waitFor` / `waitUntil` …）、断言（`expect` 系列）、模拟网络、手动时钟、
  `onDialog` / `onPick`、失败码（`ERR_NSH_TEST_NOT_FOUND` / `ERR_NSH_TEST_DISABLED` /
  `ERR_NSH_TEST_COVERED` / `ETIMEDOUT` / `ERR_NSH_TEST_NO_BACK` / `ERR_NSH_TEST_UNSUPPORTED`）：
  **语义一律以 NSH 官方文档为准**，本文不复述 API 表。
- 断言错误时匹配 `code`，不要匹配会变的 message。
- 分组 / 钩子 / 变体：`describe`、`beforeEach` / `afterEach`、`beforeAll` / `afterAll`、
  `test.skip` / `test.only` / `test.todo`（Jest 用法）；超时默认 30 s，可用 `test(name, body, 60_000)` 覆盖。
- 诊断与报告：`nsh test --filter <name>` 只跑名字含该子串的测试；失败会打印抛出的内容、位置与
  当时屏幕文字（超出几 KB 截断，`-v` 看全部）；`--coverage` 写 `.nsh/coverage/lcov.info`（仅无头）；
  `--junit <FILE>` 写 JUnit XML。

### 2.3 无头层的边界

无头引擎只扮演 NSH 协议规定的平台角色：不绘制窗口、不启动宿主 / 插件 / wasm 后端，
`host.*` 由测试的 handler 回答。所以它能验证「app 在给定宿主回答下怎么表现」，**不能**验证
「真实宿主是否给对回答、权限链是否放行、wasm 插件是否激活、AppView 是否装载」——那些归 `test:host`。

## 3. 真实平台窗口（`nsh test --target <platform>`）

NSH 支持 `nsh test --target macos|linux|windows|gpui|ios|android|web|tui`：同一份测试在平台自己的
开发宿主窗口里跑，用平台自己的输入，`app.screenshot()` 截真实窗口；`--headless` 不显示窗口
（本机 0.9.0 的 `nsh test --help` 未列出，以本机 CLI 为准）；`--attach` 可驱动正在运行的
`nsh run` / `nsh dev` 会话；给应用入口而不给测试文件时，步骤可由标准输入给出。

本仓现状：

- **不用于宿主验证**（原因见 §1 注）：它起的是 NSH 自带开发宿主，不是 WasmNest 宿主。
- 仅当需要验证 TSX 组件在真实 GTK 窗口 / 真实输入下的平台行为、且补齐 `nsh-linux-host` 依赖
  （`libwebkitgtk-6.0.so.4`）时才可作补充手段；它不等于「app 在 WasmNest 宿主里能用」。
- `--attach` 针对 `nsh run` / `nsh dev` 的 NSH 会话；本仓插件形态的宿主是 `wasmnest-desktop`，用不上。

## 4. 真实宿主集成测试（`just test-host`）

### 4.1 前置

- Linux 桌面环境（工具脚本依赖 `Xvfb`、`xdotool`、`ffmpeg`；脚本自起隔离 Xvfb，
  不要求当前有显示器）。
- **平台仓的 NSH 桌面宿主二进制**已构建：
  `../wasmnest/wasmnest-desktop/target/{debug,release}/nsh-app-wasmnest-desktop`
  （平台仓按自己的 README 先装 GTK4 开发依赖 / sysdeps 后 `cargo build --offline`）。
  也可用 `--host <二进制|产物目录>` 或 `WASMNEST_HOST_BIN` 显式指定。
- 12 个 desktop 工程（6 app + 6 service）的 `.build/plugins/<pluginId>/` 产物存在；
  缺产物时先跑 `node scripts/build.js`，或给本命令加 `--build`（逐工程 `node scripts/build.js`）。

### 4.2 用法

```bash
# 全部 desktop 工程（apps + servers）
just test-host

# 只跑部分工程（按目录 slug）
just test-host --only=news,vision

# 先重建再跑
just test-host --build --only=latency-bench

# 指定宿主 / 输出目录 / 装载等待上限（ms）
just test-host --host /path/to/nsh-app-wasmnest-desktop --out target/host-integration/run1 --timeout 45000

# 看场景表
just test-host --list
```

> 参数直接追加即可（`just` 透传给脚本）：`just test-host --only=…`；脚本本体是
> `node scripts/nsh-host-integration.mjs --only=…`。

### 4.3 自动化流程（`scripts/nsh-host-integration.mjs`）

1. **产物校验（起宿主前 fail-visible）**——`scripts/lib/host-integration.mjs`
   逐工程校验 `.build/plugins/<id>/`：`plugin.json`、`ui.contract = nsh-ui/1`、
   `bundle.js`、`<rustLibrary>.wasm`、`wasmHash` 复算一致、`plugin.json.workers[]`
   声明的 `worker/<file>` 存在（宿主扫描期硬校验，缺 worker 的 bedcode 会直接装载失败）。
2. **暂存全部 desktop 产物**到本次运行输出目录的 `plugins/`（隔离副本；宿主只读它）。
3. 起 **Xvfb**（自动挑空闲 `:90..:129`，1280×800）→ 起 **宿主**：
   隔离的 `XDG_*`、`WASMNEST_PLUGINS_DIR=<out>/plugins`、
   `WASMNEST_USER_PLUGINS_DIR=<out>/user-plugins`（空）、`WASMNEST_LOG_DIR=<out>/logs`、
   `RUST_LOG=info`；去掉 `LD_LIBRARY_PATH`（宿主/ffmpeg 会因注入的旧 libstdc++ 起不来）。
4. 等日志 `first_frame` 与 `host startup chain complete`（启动链完成前输入会被宿主吞掉；
   首启遇插件 fs 授权 30s 等待时会晚于首帧完成），校验 `[PluginLoader] Scanned N dir(s), loaded N plugin(s)`
   与暂存插件数一致，并定位 1280×800 的 `WasmNest` 窗口。
5. **逐场景**（`scripts/lib/host-integration-scenarios.mjs`）：
   - **app**：`ctrl+shift+h` 回主屏 → `xdotool type <query>` → `Enter`
     （主屏 type-to-search 按插件 id / 名称过滤，`Enter` 打开首个匹配）；
   - **service**：主屏输入 `services` → `Enter` 进「服务管理」→ 按固定布局点卡片的
     「服务详情」（后两张先滚轮 8 格）。服务面日志是 `surface service`；
   - 断言：
     - 窗口日志出现 `loaded AppView surface <main|service> for <id> (bundle.js)`；
     - **首屏渲染**：内容区（去掉工具栏 50px / 底部 30px）非背景像素占比
       ≥ `0.015`（空白画面实测 ≈ 0.002，真实界面 0.03–0.09；不靠固定 sleep）；
     - 宿主日志有 `Plugin activated successfully plugin_id=<id>` +
       该应用的激活 / 初始化功能日志（`expect` 正则）；
     - 场景窗口内**无**该应用的致命日志：`shell action failed`、
       `Plugin activate() failed`、`Failed to instantiate WASM component`、
       `Plugin runtime error`；
     - 可选 `interaction`：打开并渲染后按坐标点击一次（如 latency-bench 点
       「0 B (noop)」触发 `bench.noop`），断言内容区像素变化 ≥ 阈值（真实
       `app.invoke` → wasm → 界面回流）；
     - 截图落 `screenshots/<序号>-<slug>.png`（交互另有 `-after.png`）。
6. 结束停宿主 / Xvfb，写 `report.json`（每场景 steps / errors / warnings /
   screenshot / 耗时），打印汇总；任一失败退出码 1。

### 4.4 场景覆盖（12 个 desktop 工程）与最近实测

最近一轮全量实测：**2026-12-21 11:31–11:38**（宿主 debug 构建，输出
`target/host-integration/verify-now/`）：**PASS 6 / FAIL 6**。

| slug | 打开方式 | 应用功能证据（日志） | 本轮 | 备注 |
| --- | --- | --- | --- | --- |
| ai-chatbox | 主屏搜索 | `Plugin activated (wasm, host-fs access)` | ❌ 目录授权被拒 | 首启要目录授权 |
| bedcode | 主屏搜索 | `WasmNest plugin activated (auth center role moved …)` | ❌ guest 事件 trap | 首次激活编译 8.8MB wasm，`openWaitMs=140s`；worker 产物校验 |
| file-transfer | 主屏搜索 | `File Transfer plugin activating …` + `mdns self-browse started` | ❌ AppView 装载超时 45s | 真实 peer-net / mDNS 启动 |
| lanbitou | 主屏搜索 | `lanbitou scratch ready` + `Lanbitou plugin activated …` | ❌ 目录授权被拒 | 首启要目录授权 |
| latency-bench | 主屏搜索 | `Latency bench activated (noop/echo, no host capabilities)` | ✅（含交互） | **含交互**：点 `0 B (noop)` → 结果行 |
| news | 主屏搜索 | `News plugin activating …` + `news: schema ready` | ✅ | 首屏刷新走网络授权（本轮网络授权仍被拒/超时，渲染通过） |
| assistant | 服务管理 → 服务详情 | `Nest assistant activated (data foundation ready)` | ❌ AppView 装载超时 45s | surface=service |
| vision | 同上 | `vision activated: mode=…` | ❌ AppView 装载超时 45s | 同上 |
| monitor | 同上 | `Plugin activated (runtime metrics, read-only)` | ✅ | |
| auth-center | 同上 | `auth records store ready …` + `auth center registered:` | ✅ | |
| speech | 滚动后点服务详情 | `speech activated: remote_enabled=…` | ✅ | |
| net-config | 滚动后点服务详情 | `net-config activated (relay keys: …)` | ✅ | |

- 场景表 / 坐标 / 期望正则的真源是 `scripts/lib/host-integration-scenarios.mjs`；本表随实测更新。
- `scripts/__tests__/nsh-host-integration.test.mjs` 锁住「每个 desktop 工程都有场景、
  id/slug/查询与 `plugin.json` 对齐、坐标在视口内」，新增工程漏接会红。

### 4.5 输出

```
target/host-integration/<时间戳>/
├─ report.json           每场景 status / steps / errors / warnings / screenshot / durationMs
├─ host.log              宿主 stdout+stderr（含 wasmnest / wasm-core / 宿主日志）
├─ logs/app.log          宿主文件日志（WASMNEST_LOG_DIR）
├─ screenshots/          01-<slug>.png / -after.png / -failed.png
├─ plugins/              本次暂存并交给宿主的插件产物副本
└─ xdg/ user-plugins/    隔离的 XDG 数据 / 用户插件目录
```

### 4.6 当前已知阻塞（平台宿主侧；2026-12-21 实测）

全量 12 场景在平台仓当前工作树（NSH 宿主迁移 WIP）上的实测：**6 通过 / 6 失败**。
6 个失败均为宿主侧未接完的能力，不是应用逻辑失败。本轮通过：`latency-bench`、`news` 与
`monitor` / `auth-center` / `speech` / `net-config` 4 个 service；上一轮同日实测同样 6/6，
但通过集合不同（`latency-bench` + 5 个 service）——**`news` 与服务面的通过情况存在轮次间
波动**，按下述宿主侧缺陷归因：

1. **内核授权 prompt 桥未接线**：宿主日志出现
   `auth_ledger: unknown kernel prompt event event=prompt`，随后全部按
   `network_auth: 出站授权询问超时（按拒绝）` / `fs_request_auth: denied by user`
   （30s 超时）处理。`wasmnest-host-real` 的 `set_event_forwarder` 没有被调用。
   影响：`lanbitou` / `ai-chatbox` 激活期目录授权被拒（activate failed）；
   `news` 首屏刷新网络授权 30s 超时、界面长时间停在加载态。
2. **插件 guest 事件 dispatcher 未注入**：`WASM guest events unwired: host injected
   no dispatcher (topic …)` → `file-transfer` 收到 `mdns:found` / `peer:relay-devices`
   即 trap、`api_call` 回执超时（`host.call(app.invoke) rejected: ERR_INTERNAL`），
   `net-config` 在 `relay-config` / `wan-register` 上 trap，`bedcode` 在宿主
   `dispatch_process_done`（`on-process-done`）上报时 trap。
3. **自动化应答授权**：即使 prompt 桥修好，自动化里也需要宿主把授权弹窗落到可点击
   的界面（或提供测试态自动策略），否则仍需人工点「允许 / 拒绝」。
4. **服务面 AppView 装载超时**：本轮 `assistant` / `vision` 等待
   `loaded AppView surface service for … (bundle.js)` 45s 超时；同轮紧随其后的
   `monitor` / `auth-center` / `speech` / `net-config` 通过。宿主侧时序 / 状态问题待平台仓定位。
5. **移动端（`*/mobile`）不在本宿主内运行**：受 Android 嵌套 `AppView` 等平台前置
   阻塞，边界仍是 `nsh check` / `nsh test` / `node scripts/build.js`（见 `docs/FRONTEND.md` §2.3）。
6. **CI 尚未安装 `nsh` / 宿主产物 / `xvfb` / `xdotool` / `ffmpeg`**，属 M7 收口项；
   当前以本地 `just test-host` 实跑为准。

### 4.7 看到界面

- `test:host` 的宿主窗口在 Xvfb（1280×800）上真实渲染，逐场景截图在
  `<out>/screenshots/`：`NN-<slug>.png`（交互另 `-after.png`，失败 `-failed.png`）。
- 要在**本机显示器**上直接看真实宿主界面：在单个桌面工程里 `node scripts/dev-host.js`
  （真实宿主窗口 + 本 app 热重载），按 README「在真实宿主中调试」准备宿主产物；
  需要交互式点按时用它。
- 自动化固定用 Xvfb 是为了可重复与隔离，不是「无头测试」——它跑的是真实宿主进程。

## 5. `--trace` 与性能断言

- NSH `nsh test --trace`（或 `nsh test App.tsx --trace`）打印应用每次 mount batch
  （`── step: N items`：Create / Insert / Frame / Text / ViewStyle …）与 `perf` 行
  （commit 的 ops / mount items / 节点数 / 耗时、首帧、事件 JS 耗时）；`--target` 时
  跟踪来自真实平台宿主。
- `app.workCounts()`（`ops` / `commits` / `mountItems` / `layouts` / `textMeasures`）是
  跨机器确定的计数，可把工作量写成断言（如「换色不重排也不重测文本」）；`perf` 耗时
  同机多次比较取最小，**不要**写进 CI 门槛。
- 本仓现状：尚未把 `--trace` / `workCounts` 接入测试或门禁（`scripts/`、测试文件无引用）；
  需要性能回归时按官方文档接入（计数可进门槛，耗时不可）。

## 6. `testID`

- 无头 / 真实平台测试的 `id:` 选择器按 TSX 的 `testID` 匹配（如 `id:latency-bench-root`）。
  关键按钮 / 输入框 / 列表项 / 结果区都设 `testID`：kebab-case、app 内唯一；`testID`
  不改变无障碍读出的内容（那用 `accessibilityLabel`）。

## 7. CI

- `.github/workflows/ci.yml`：Biome + 逐工程 `check`（`nsh check`）与 `test:run`（`nsh test`）+ 各 crate
  `cargo test --manifest-path`（native）。`just test-scripts`（`scripts/` 自身单测，
  含宿主集成脚本的单测）是本地入口，当前不在 CI。
- `test:host` 尚未进 CI：需要 `nsh` / 宿主二进制 / `xvfb` / `xdotool` / `ffmpeg`，属 M7 收口项；
  当前以本地 `just test-host` 实跑为准。

## 8. 扩展 / 维护

- **新增 desktop app / server**：在 `scripts/lib/host-integration-scenarios.mjs`
  加一条场景（`open` / `expect` / `maxRenderWaitMs`，可按需 `interaction`），
  跑一次 `just test-host --only=<slug>`。场景表不全时
  `just test-scripts`（`nsh-host-integration.test.mjs`）会失败。
- **宿主壳布局变更**（服务卡片顺序 / 尺寸 / 主屏行为）：更新
  `services-card` 的 `scrollClicks` / `click` 坐标（1280×800 固定窗口）与注释。
- **判据常量**：`scripts/lib/host-integration.mjs` 的
  `RENDER_NON_BG_THRESHOLD` / `CONTENT_TOP` / `CONTENT_BOTTOM`；
  渲染 / 帧差纯函数有单测覆盖（空白 / 内容 / 工具栏三态，`scripts/__tests__/`）。
- **不改宿主仓**：本测试只把宿主当黑盒运行；宿主缺陷按 §4.6 记录并归平台仓修复。
- **文档字面 ≠ 事实**：改脚本 / 场景后同步本文与 `just test-host --list` 输出。
