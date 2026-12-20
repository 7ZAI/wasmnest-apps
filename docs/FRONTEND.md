# FRONTEND —— 前端规范（双端）

> 适用范围：`apps/<slug>/desktop/src/**`、`apps/<slug>/mobile/src/**`（含 `.vue` / `.ts`）。
> 结构导航见 `docs/CODE-MAP.md`；跨端裁决与硬约束见 `AGENTS.md`；后端规范见 `docs/BACKEND.md`。
>
> **形态基准 = 本仓现有 app**，不是 SDK 的 README / `template/` / `dev-shell/`（平台仓桌面 SDK 仍是旧贡献面形态，属已知漂移，本仓不代为修复）。
>
> **NSH 迁移（进行中）**：应用侧 `apps/latency-bench`、`apps/lanbitou`、`apps/news`（双端）、`apps/ai-chatbox`（双端）与 `apps/file-transfer`（双端）已迁到 NSH TSX；
> 服务侧 `servers/monitor`（双端）、`servers/auth-center`（桌面）、`servers/net-config`（双端）、`servers/vision`（双端）、
> `servers/speech`（双端）与 `servers/assistant`（双端）已迁（入口 `App.tsx` + `nsh.json`，产物 `bundle.js`，
> 共享界面与纯函数层在各工程 `shared/`，HostBridge 在 `shared/nsh-sdk/`）；`bedcode` 分片迁移中（切片 1–7 已迁，见下），尚未迁移端点仍见下方 WebView 形态说明。
> 新迁移端点沿用 `servers/monitor/README.md` / `apps/news/README.md` 的目录、契约与验证命令。

双端前端**形态不同，不要互相套**：

| | 桌面 | 移动 |
| --- | --- | --- |
| 入口 | `src/entry.ts` → `mountApp(root, env)` | `src/index.ts` → `activate(context)` / `deactivate()` |
| 构建 | 独立挂载包，**自带全部依赖、无 externals** | SDK `wasmnestPlugin()`，共享模块**外置**为宿主全局 |
| 与宿主关系 | 运行时装载（宿主动态 `import('<dir>/<id>/index.js')`） | 运行期注册（宿主 loader 调 `activate`） |
| 预览 | 真实宿主 `pnpm run tauri:dev`（平台仓） | `pnpm run dev`（SDK dev-shell，HMR） |

---

## 0. 现代 Web 平台指南（modern-web-guidance，强制前置）

> 适用范围：`apps/<slug>/{desktop,mobile}/src/**`、`servers/<slug>/{desktop,mobile}/src/**` 中所有 HTML / CSS / 客户端 JS 的新增或修改。
> skill 落点 = `~/.agents/skills/modern-web-guidance/SKILL.md`（全局安装，覆盖 Claude Code / Codex / OpenCode / Copilot / Pi）。本仓只引用，不复制副本进仓库。

本 skill 补的是「现代平台能力**怎么用才对**」——262 项平台特性 / 204 个真实用例，带 Baseline 支持度、坑点与轻量回退。它**不替代** `ui-ux-pro-max`（定「长什么样」）与 `frontend-styles`（定「BedCode 怎么写」）；两者按各自分工叠加使用。

### 0.1 工作流（开发与审核都走）

1. **动手前**：加载 `/skill:modern-web-guidance`，用 2–5 个英文动作词检索**一个**平台能力（多特性拆多次检索）：
   ```bash
   pnpx modern-web-guidance@latest search "light dismiss dialog"
   pnpx modern-web-guidance@latest retrieve "<id>"
   ```
   无 pnpm 时用 `npx -y modern-web-guidance@latest ...`（CLI 离线、无 API key）。检索无匹配就如实说明并继续，**不硬套**指南。
2. **裁决**：按 §0.2 把指南与本仓红线对齐，再写 CSS / 组件；检索建议不得直接覆盖本仓 token / 原生 UI / 产物形态约束。
3. **审核**：对照取回的 guide 逐条核对实现（含 fallback 分支）；交付说明写明检索过的 id 与裁决结论，不写「参考了最佳实践」这类空话。

### 0.2 本仓红线优先于指南（冲突裁决）

指南面向通用 Web，本仓跑在 Tauri WebView / Android WebView 的插件沙箱里。下表冲突**一律以本仓为准**，指南对应写法视为不适用：

| 指南常见建议 | 本仓裁决 |
| --- | --- |
| 原生 `<dialog>` + `showModal()` / `<dialog popover>` / `popovertarget` | **禁用**（`frontend-styles` 原生 UI 禁令）：系统绘制弹层不吃 token / `--ui-scale`，深浅色脱钩。用 `PluginModal` / Toast（`vue-sonner`）+ `<Teleport to="body">` + safe-stack z-index；交互逻辑可借 `reka-ui` |
| `<select>` + `:user-invalid` / `input[type=date\|number\|color\|range]` | **禁用**：用宿主共享 `Select`（`@binblink/wasmnest-plugin-sdk-desktop/ui`）/ token 化 `TextInput` / `@vuepic/vue-datepicker` / 自绘滑块 |
| `frontend-styles` safe-stack 表：弹层 `z-50` / 全屏 `z-[100]` / 紧急 `z-[9999]` | **以 §8.4 为准**：应用弹层段 40–43，面内局部层级 ≤ 39；50 及以上归宿主弹层，应用写同段值时叠放次序取决于样式表顺序，会与宿主弹层打架 |
| 引入 polyfill / 条件加载第三方脚本 | 移动端产物**必须单文件**（§2.2）：不得新增动态 `import()` 分包（asset 协议下相对 chunk 解析到 scope 外必 403）；优先 CSS-only 或构建期内联 |
| 示例里的 hex / 第三方色板 / Google Fonts | **token-bound**：颜色字体只取各 app `tailwind.config.js` / CSS token（见 `frontend-styles/TOKENS.md`） |
| `fetch()` / `sendBeacon()` / 预加载网络资源 | 前端**不得直连网络**（§4）：HTTP / WS / 文件访问由 Rust 端发起并经权限仲裁 |

Baseline 提示只作参考；Origin Trial 与 volatile 特性默认关闭，`retrieve` 会门控——**不要**自行改 `.mwgrc` 绕过。

### 0.3 适用场景

- **该查**：弹层 / 表单 / 表格 / 深色模式 / 容器查询 / View Transitions / 滚动动效 / 焦点与无障碍 / 图片与加载优先级 / INP / Web Components / 日期时区 / 安全（HTML sanitization / passkey）/ WebAssembly。
- **不必查**：纯 token 数值修正、既有组件微调、修 CSS bug；后端 / infra / 构建脚本 / 工具链琐碎改动（与 skill 自身 description 一致）。

---

## 1. 桌面端：独立挂载包（机制 B，ADR 0057）

### 1.1 三个文件的分工

| 文件 | 职责 | 禁止 |
| --- | --- | --- |
| `src/entry.ts` | 导出 `mountApp(root, env): Promise<AppMountHandle>`（+ 可选 `mountPreview(root, env): Promise<AppPreviewHandle>`）；建 Vue 实例、`app.provide('pluginContext', createAppContext(env))` | 放业务逻辑 |
| `src/appContext.ts` | 把 `AppMountEnv` 适配成 `PluginContext` 形状 | 自己拼 `plugin_invoke` 通道、碰令牌 |
| `src/index.ts` | **仅** dev-shell 兼容出口（导出 `devMock` 领域种子数据） | 加业务逻辑（主宿主不加载它） |

依赖口径：`package.json` 的桌面 SDK 是**已发布版本精确依赖**（`0.0.1`，不用 `file:` / `^`），`rust/Cargo.toml` 里 `wasmnest-plugin-api = { version = "=0.0.1" }`；要拿本地平台仓源码调试必须显式 `pnpm run link:platform`（`unlink:platform` 还原，`link:platform --status` 看状态），link 产生的 `file:` / lock 变更 / `.cargo/config.toml` 的 `[patch]` 一律不提交（AGENTS §2）。

`apps/` 下的产品应用（`ai-chatbox` / `bedcode` / `file-transfer` / `lanbitou` / `latency-bench` / `news`；agent-hub 已并入 bedcode 的 Agent 管理域）中，`apps/latency-bench` 已迁 NSH（入口 `desktop/App.tsx` + `nsh.json`，共享界面 / 纯逻辑在 `apps/latency-bench/shared/`）；`apps/lanbitou` 已迁 NSH（入口 `desktop/App.tsx` + `nsh.json`，共享界面 / 纯逻辑在 `apps/lanbitou/shared/`）；`apps/news`（双端）已迁 NSH（入口 `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json`，共享界面 / 纯逻辑在 `apps/news/shared/`，设置为主面内自绘二级页）；`apps/ai-chatbox`（双端）已迁 NSH（入口 `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json`，共享界面 / 纯逻辑在 `apps/ai-chatbox/shared/`，设置为主面内自绘二级页）；`apps/file-transfer`（双端）已迁 NSH（入口 `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json`，共享界面 / signal store / 纯逻辑在 `apps/file-transfer/shared/`，移动设置为主面内自绘二级页，UI 事件 12 个主题）；`apps/bedcode`（双端）**分片迁移中**：切片 1–7 已迁 NSH（入口 `desktop/App.tsx` / `mobile/App.tsx` + `nsh.json`，共享界面 / 纯逻辑 / i18n 在 `apps/bedcode/shared/`；终端 / 任务 / 项目 / Agent 页面双端同构），切片 8 的真机验收受 H7 阻塞，QR 展示 / 扫码等缺口见应用 DESIGN，旧 Vue 源码暂留作迁移输入；已迁移端点不再保留 `entry.ts` / `src/index.ts`。`servers/monitor`（双端）、`servers/auth-center`（桌面）、`servers/net-config`（双端）、`servers/vision`（双端）、`servers/speech`（双端）与 `servers/assistant`（双端）已迁 NSH，入口为根 `App.tsx` + `nsh.json`。`appContext.ts` / `src/index.ts` 只在尚未迁移的 `apps/*` 存在，已迁移端点不保留。

### 1.2 挂载契约字段

与宿主 `../wasmnest/wasmnest-desktop/src/shell/mount/useAppMount.ts` 逐字同形（平台仓 `hostAppBoundaryLock.test.ts` 逐字校验八个 `entry.ts`，改字段必须两端同改）。

`AppMountEnv`：

| 字段 | 用途 |
| --- | --- |
| `appId` | 插件 id（= 应用 id） |
| `mountContract` | **挂载契约版本**（宿主 `MOUNT_CONTRACT` 同值，当前 `"1"`）：`entry.ts` 必须 `export const mountContract = '1'`，宿主装载时比对，不匹配 / 缺失 ⇒ **显性报错**（不是 mount 失败的白屏） |
| `invoke(command, args)` | 宿主面命令（无附加凭证，如 `get_app_settings`） |
| `appInvoke(command, ...args)` | 插件面命令（`plugin_invoke`，本 app 通道令牌已绑定） |
| `appStorageGet / Set / Delete` | 本 app 插件 KV 存储（凭证已绑定） |
| `locale` / `theme` / `platform?` | 挂载时快照；后续变更经 handle 通知 |
| `initialRoute` | 宿主路由传入的初始路径（应用以**内存路由**消化） |
| `onEvent?` | 宿主面事件出口：`navigate`（请求壳跳转）/ `route`（应用自报内部当前页） |

`AppMountHandle`：`unmount()` 必选；`setRoute?` / `setLocale?` / `setTheme?` 可选。

> **`mountContract` 的 bump 规则**（G2 / CONTRACT §6）：只在 `AppMountEnv` / `AppMountHandle`
> 形状**破坏性**变化（删字段 / 改名 / 语义变）时 bump；新增可选字段不 bump。它不替代
> WIT 版本与 SDK 版本——分发化之后三者各自独立，宿主启动前按 `host-runtime.lock.json`
> 一并比对（`scripts/host-runtime.mjs` 的 `assertHostCompatible`）。

### 1.2.1 多任务卡片预览面（可选 `mountPreview`，2026-10-20）

平台仓多任务卡片的缩略区由应用**自绘**一张只读、点时刻的预览面（**不是截图**：后台应用离开应用面即被卸载，没有 DOM 可抓）。契约与 `AppMountEnv` 逐字同形住 `useAppMount.ts`，平台 `hostAppBoundaryLock.test.ts` 的 **L5** 逐字校验六个内置桌面 `entry.ts`（四个产品应用 + 两个服务）（`appId` / `lastRoute` / `appInvoke` / `appStorageGet` / `locale` / `theme` 关键字段）；第三方面向契约仍可选。

`AppPreviewEnv`（**收窄面**）：

| 字段 | 用途 |
| --- | --- |
| `appId` | 插件 id |
| `lastRoute?` | 应用上次自报的内部路径（宿主 `appSession` 记忆）；无记录 = undefined |
| `appInvoke(command, ...args)` | 插件面命令（与主界面同一令牌 / 权限）；**只读使用** |
| `appStorageGet(key)` | 本 app KV 只读访问 |
| `locale` / `theme` / `platform?` | 宿主事实快照 |

`AppPreviewHandle`：`unmount()` 必选。

应用侧义务（宿主无法运行期拦截，靠 code review + 各 app 测试）：

- 只读：不写 / 删存储、不启动 / 停止插件、不发通知 / toast、不发起连接 / 传输 / 模型请求；
- 不换发通道令牌（预览路径**禁止** `refreshChannelToken`）、不改身份绑定；
- 预览面先挂骨架 / 空态并**立即返回 handle**，再异步取数（平台 3s 超时只覆盖 handle 返回，慢命令不得把卡打成 fallback）；
- 预览 DOM **不得含可聚焦控件**（卡片本身是唯一动作层，预览是装饰层）；
- 不挂主 `App.vue` / 主 router / 主 pinia / 主 stores / 模块级可变单例（当前前台应用的卡也会挂预览，主实例可能在遮罩后同时运行）；
- 不留下活过 `unmount()` 的定时器 / 全局监听；数据拿不到时显示应用自己的诚实空态。

内容建议（应用自决）：bedcode 会话 / 连接状态摘要、ai-chatbox 最近对话摘要、file-transfer 对端 + 传输任务摘要、monitor 插件数 / 调用 / Trap / 内存峰值摘要。机制与边界完整说明见平台仓 `.scratch/2026-10-20-app-preview-contract/spec.md`。

### 1.3 页面取数

页面沿用 `inject('pluginContext')` 取数（旧调用点零改写）。命令 / 存储 / 令牌**全部由宿主经 env 注入**。

### 1.4 构建

- `vite.config.ts`：`build.lib` 单文件 `dist/index.js`（`formats: ['es']`、`inlineDynamicImports: true`）、`minify: 'terser'`；CSS 经 `vite-plugin-css-injected-by-js` 内联；**无 externals**。
- 各 app 自持 `tailwind.config.js` / `postcss.config.js`，类名自编译（宿主 Tailwind content 不再扫 app）。
- `scripts/build.js`：`vite build → cargo build → 复制 index.js / plugin.json / icon.svg / <rustLibrary>.wasm 到产物目录 → injectWasmHash`；支持 `--watch` / `--frontend-only` / `--rust-only`；`WASMNEST_PLUGIN_DEBUG=1` 出 debug wasm。
  - **产物目录默认 = 本 app 的 `.build/plugins/<appId>/`**（G2：构建链不依赖平台仓）。刻意不落 `dist/`：各 app 的 vite 配置都是 `outDir: dist` + `emptyOutDir: true`，落在 dist 里等于每次前端构建把自己清空。写平台宿主 resources 必须显式 `--out <平台仓>/wasmnest-desktop/src-tauri/resources/plugins/desktop`（平台集成/dev-run 用）。
  - 旧 WebView 链工具来自已发布 SDK 包，不走平台相对路径：`@binblink/wasmnest-plugin-sdk-desktop/bin/{wasm-hash.js,plugin-watch.js}`；已迁移 NSH 端点（含 `file-transfer`）不再使用旧 SDK componentize / injectWasmHash 链，统一由自有 `scripts/build.js` 执行 `nsh build` + cargo wasm + 哈希注入。
  - `--frontend-only` 的 wasm 复用靠 `preservePreviousWasm()`：**构建前**把上一份 wasm 挪到临时目录（否则 outDir 被清空后无处复用）。

### 1.5 迭代路径

- 走真实宿主：平台仓 `pnpm run tauri:dev`（自动补建缺失 / 陈旧 wasm、重建陈旧挂载包、起插件 watch）。
- **`bedcode/desktop` 没有 `dev` 脚本**（前端最重，dev 期不参与 watch）：改了它的 UI 要单独 `pnpm run build` 或 `build:frontend`，依据见平台仓 `wasmnest-desktop/scripts/dev-run.js`。
- 组件级验证走 vitest（`pnpm run test:run`）。

### 1.6 禁止复活旧形态

`activate(context)` + 贡献面（`registerSidebarPanel` 等）、`window.__WASMNEST_SHARED__` 外部化、宿主共享实例复用 —— 桌面边界锁直接测红。新形态自带全部依赖（vue / router / pinia / i18n / tailwind 编译产物）。

---

## 2. 移动端：宿主壳运行面

### 2.1 入口契约

`src/index.ts` 导出 `activate(context: PluginContext)` 与 `deactivate()`，典型顺序：

1. 注册 i18n：`context.i18n.registerMessages(locale, msgs)`（key 自动加插件 id 前缀）
2. 注入插件样式：`import styles from './styles.css?inline'` + 一次性插 `<style>`（**宿主不加载插件 CSS**），用固定 `id` 保证幂等
3. `context.ui.registerSurface({ component, accent? })` 注册壳运行面（`/mobile/shell` 应用屏，appId 宿主代填）
4. 可选：`registerRoute` / `registerSettingsEntry` / `registerSlot` / `registerCapsuleItem`（二级页与设置入口）

贡献面已收拢为**单一运行面** `registerSurface`；已退役方法调用即显性报错（fail-visible）。类型与语义真源 = 平台仓 `wasmnest-mobile/packages/plugin-sdk-mobile/src/types.ts`（`UIRegistry`），宿主注册表 = `wasmnest-mobile/src/shell/registry.ts`。

`deactivate()` 对称停止激活期常驻的订阅 / 控制器；样式保留（幂等），注册表与事件由宿主 loader 依 `context._disposables` 统一摘除。

### 2.2 构建与预览

- `vite.config.ts`：经 `wasmnestPlugin()`，`vue` / `vue-i18n` / `pinia` 外置为宿主全局 `window.__WASMNEST_SHARED__`（**移动端仍是外置形态，与桌面挂载包不同**）。产物入口 `src/index.ts`，`main` 指向 `index.js`。
- 库模式下 Vite 不把提取的 CSS 注入 JS，宿主只 import `index.js` → 样式会整体失效。需要 CSS 的应用自行加内联插件（`data-plugin-css` 标记保证重载时先移除旧样式）；已迁 NSH 的 `ai-chatbox/mobile` 不再使用 Vite 链，样式由 NSH `theme.json` / Tailwind token 类承载。
- **产物必须单文件**：`build.rollupOptions.output` 置 `codeSplitting: false`（旧写法 `inlineDynamicImports: true`）。宿主只 `import()` 清单里的 `main`，且装载 URL 形如 `http://asset.localhost/<整条绝对路径 percent-encoded>`；代码分割出的相对 chunk 会解析成 `http://asset.localhost/<chunk>`（在 asset scope 外，403）。实例：bedcode 的 `import('shiki/wasm')` / `import('@xterm/addon-webgl')` 曾因此全部失败——终端退回 DOM 渲染器，**源码查看静默空白**（2026-11-12 真机定位）。
- `pnpm run dev` 起 SDK dev-shell（浏览器 HMR）；`devMock` 出口提供领域种子数据（真实宿主忽略）。**具体业务 mock / 种子数据归各 app 工程**，不要写进 SDK dev-shell。

### 2.3 域组织

移动端 app 按域分子目录，各域自带 `activate` / `i18n.ts`。`bedcode/mobile` 是最完整的范例：

```text
src/
├─ app/        应用壳域（底部导航 + 页签容器 + 终端沉浸运行面）
├─ host/       设备 / 会话 / 连接态内容面
├─ projects/   项目 → 运行域（只列活跃运行 / Agent 选择 / 启动与停止）
├─ agents/     Agent 品牌图标（与桌面端同一份图元，测试锁跨端同步）
├─ terminal/   终端消费 UI 域（TerminalView / terminalBuffer store / 输入助手）
├─ task/       任务域（桌面任务域的**只读投影**）
├─ settings/   设置域
└─ index.ts    按域顺序激活（内容域先于壳域：运行面 setup 时要能取到各域文案）
```

### 2.4 主题隔离：宿主主题预设不进入应用（2026-11-06）

- 宿主外观设置里的**内置主题预设**（`glass` / `hyper`）只属于壳。应用外观自持，不从 `<html data-theme>` 继承预设 token，也不吃预设的全局结构规则（`.group-card` 材质、`.mobile-ui` 环境光等）。
- **作用域锚点 = `data-bedcode-surface`**：运行面根（`AppRoot.vue`）+ 每个 `Teleport to="body"` 的弹层根。新增 body 挂载面（含 `createApp(...).mount(document.body)` / 尾部挂到 `document.body` 的 UI）必须补该属性，否则脱离运行面后会被预设 token 污染；`src/app/__tests__/themeScope.test.ts` T-S5 机器判（Teleport 计数 vs 属性计数）。
- 隔离层 = `src/app/themeScope.css`：在锚点上重声明宿主默认档 token（深 / 浅两套）、归零 `--theme-ambient`，并中和宿主预设作用在 `.group-card` 上的材质 / 硬边规则与棱线 / 噪点伪元素；运行面根自铺 `--mobile-bg-primary` 底色（不透出壳的主题环境光 / 壁纸）。
- **仍跟随宿主**：深浅色（`html:not(.dark)`）与主色色板（`[data-palette]` 挂运行面根）。隔离层**不声明** accent 系 token，否则会压掉色板。
- 数值真源 = 平台仓 `wasmnest-mobile/src/styles/mobile.css` 默认档。改宿主默认 token 必须同改 `themeScope.css`；`themeScope.test.ts` T-S1/T-S2 逐 token 比对，宿主主题预设新增基础 token 时点名缺失。
- 应用源码避免使用宿主主题结构规则命中的类名（`.settings-group` / `.notify-card` / `.shell-*` 等）。允许项只有 `.group-card`（分组卡基础语汇）与 `.mobile-ui`（弹层排版口径），两者已在隔离层中和（T-S4）。

### 2.5 移动端扫码栈：仓内共享实现

相机实时扫码**不走 html5-qrcode 的相机循环**（相册 `scanFile` 保留）。原因是库的解码画布 = 解码区域的 CSS 像素、每帧只解一次全尺寸，而高密度载荷（85~93 模块）下内置 ZXing 的 finder 会锁到数据区里的假 finder（`zxing#897` / `html5-qrcode#380`、`#726`），整帧丢弃且失败回调静默，界面表现是「对准了毫无反应」。

- **唯一实现源**：仓根 `shared/qr-scanner/`，`speech/mobile`、`bedcode/mobile` 均经 `@qr-scanner/*` 别名引用（各端 vite / vitest / tsconfig 同口径）；`file-transfer/mobile` 与 `assistant/mobile` 迁 NSH 后不再引用扫码模块（H4 宿主无相机/扫码能力，保留粘贴 / 文本导入并显性标注扫码暂不可用）。应用侧只保留自己的载荷解析器与文案注入，禁止再复制扫码模块。
  - `decodeStrategy.ts`：纯函数层（不依赖 DOM），`planAttempts`（本帧序列）/ `attemptCapture`（一档取样几何）/ `workCanvasEdge` / `nextFrameDelayMs` 全部可单测。
    - 尝试顺序：原生 `BarcodeDetector`（探测通过才排第一）→ ZXing 全尺寸 + `TRY_HARDER` → `0.66×` 降采样 →（连续未命中 ≥ 30 帧）中心 ROI ×1.4 → `0.45×`。
    - 单帧总预算 60ms；预算裁剪按序取（单档 ≥ 15ms）。慢帧（> 120ms）把采样从 10fps 降到 5fps。
    - `quarterTurns` 随连续未命中数轮换：同一帧只跑 2~3 档，四帧覆盖 0/90/180/270 四个扫描方向（实测这是绕开假 finder 的关键：同一「小码 + 失焦」退化语料连续扫描命中 80% → 92%）。
  - `useQrScanLoop.ts`：工作画布（短边 `min(720, CSS×2)`，`willReadFrequently`）+ 帧循环 + 逐档执行；命中即停。
  - `useCameraStream.ts`：`getUserMedia` 生命周期（后置优先 / `torch` / 权限分类）；`dispose()` 必须停轨并解绑 `srcObject`（面板卸载不得留常亮摄像头）。
  - `zxingDecoder.ts`：用 html5-qrcode 随包分发的 `third_party/zxing-js.umd` 解 `ImageData`（`RGBLuminanceSource`，不经画布），相册路径继续用库。
  - `nativeDetector.ts`：`BarcodeDetector` **构造存在 ≠ 能用**（Android WebView 依赖 GMS）——启动时真调一次 `detect()`，连续失败 2 次即降级；探测失败只损失原生加速，不影响回退路径。
  - `scanHint.ts`：连续 10s 无结果的非阻断提示状态机；文案由各应用注入（命中 / 相机错误即隐藏，不停相机）。
  - `ScanPanel.vue`：通用全屏扫码面板（相机 + 取景框 + 无效码提示 + 错误态）。`speech` 使用它，文案与载荷校验通过 props 注入；面板带 `role="dialog"` / `aria-modal="true"`，打开时聚焦关闭按钮、Esc 关闭。锚点由 `testId` 注入：speech 为 `mobile-speech-scan`。`bedcode` 保留自己的业务面板 UI，只共享底层模块；`file-transfer` 已迁 NSH，不再保留旧 Vue 扫码面板。
- 安全：解码原文只进 `onResult`；命中日志只记 `tier / kind / scale / turn / cost`（真机排障要看到多尺度命中），质检日志只记解析结论——二维码含 token / 一次性票据，原文永不落日志（C4）。
- 测试：共享实现在 `shared/qr-scanner/__tests__/`（策略 / 提示 / 相机分类），四个移动端工程的 vitest 均包含这组用例；应用侧保留自己的载荷解析与面板接线测试。
- 评测：根目录 `pnpm run bench:qr`（tsx 加载 bedcode/mobile 的 tsconfig 解析共享模块）用生产代码跑「桌面载荷 → 1080p 退化（σ 1.5/2.5 + 噪声 + 亚像素平移）→ 策略序列」；CI 阈值断言在 `apps/bedcode/mobile/src/host/__tests__/qrDecodeBench.test.ts`（扫描级命中率 ≥ 95%、单帧 p95 ≤ 60ms）。
- 真机仍必须目验（本机或双端 E2E）：`mobile-scan-panel` / `mobile-scan-slow-hint` / `mobile-scan-torch` / `mobile-scan-album` 锚点见 `docs/E2E.md` §10.5。

---

## 3. i18n

- 每个 app **自足** i18n：桌面挂载包不依赖宿主实例，语言由 `env.locale` / `setLocale` 传入。
- 新增 / 修改文案**必须 zh-CN 与 en 同步**；用户可见文案禁止硬编码。
- 桌面：集中式 `src/i18n/{index,zh-CN,en,messages}.ts`，`appContext.ts` 里 `t()` 按扁平命名空间补前缀（如 `com.wasmnest.bedcode.*`）。
- 迁移后的 NSH 应用（`file-transfer` / `news` / `ai-chatbox` 等）i18n 统一在各自 `shared/i18n/`（zh-CN / en 同步、`{param}` 插值）；尚未迁移的 **`bedcode/mobile` 按域分散**（`src/<domain>/i18n.ts`，在各自 `activate` 里注册）。改文案前先 `rg` 定位，不要假设集中目录。
- **宿主不装应用文案**：应用可见文案一律归本仓自持（2026-10-27 迁移）。
  - 桌面 `bedcode` 不再维护宿主消息集副本：业务 / 设置 / 服务器 / 侧边栏 / 配色等文案在 `src/i18n/{zh-CN,en}.ts`，错误信封 `errors.*` 的机制副本在 `src/i18n/mechanism.ts`（宿主机制契约，code 即 key）。
  - 引用宿主壳命名空间（`desktop.*` / `shell.*` / `common.*`）即取不到文案、界面上回显 key 原文——`i18nPrefixDiscipline.test.ts` L4 机器判。
  - 移动端同理：`wasmnest-mobile/src/locales/**` 只剩宿主壳 / 机制文案；应用 domain 文案（bedcode `hub.*` / `terminal.*` / `task.*` 等、ai-chatbox `chat.*`）由各自 app 注册。
- **消息必须构建期预编译**（安全审查 #50：双端 CSP 已撤 `'unsafe-eval'`）：
  - 语言文件仍写 TS（保留 `MessageSchema` 编译期 key 同步校验），由 `scripts/lib/i18n-precompile.mjs`
    在构建期转成 `(ctx) => string`；桌面 / 服务型工程同时用 `vue-i18n` 运行时构建并置
    `__INTLIFY_DROP_MESSAGE_COMPILER__`，产物里不再有 `new Function`。
  - **新增语言文件必须加进该工程 `vite.config.ts` 的 `i18nPrecompile({ include })` 清单**，
    漏了不会静默降级：丢编译器后字符串消息在运行期直接报错。
  - 机器判：`scripts/__tests__/i18n-precompile.test.mjs`（插件行为 + 全部工程接线）。

---

## 4. 资源访问红线（静态锁）

真源 = 仓根 `eslint.config.js`（`wasmnest/frontend-no-resource-access`，双端共用一份）。前端只做 UI，一切 HTTP / WS / 文件访问由 Rust 端发起并经权限仲裁。

**禁止**：

- 网络原语：`fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `navigator.sendBeacon`（裸调用、`new`、经 `window` / `globalThis` / `self` 取用四种写法都拦）
- 导航原语：`window.open` / `location.assign` / `location.replace` / `location.href =`（「打开外部链接」已收归宿主命令 `open_external_url`）
- 裸 `__TAURI__`（含 `window.__TAURI__`、`window['__TAURI__']`）
- import `@tauri-apps/plugin-{http,fs,shell,updater,opener}`

**放行**：`convertFileSrc`（既定产物 / 图标加载路径）、`invoke` / `listen`、经 `env.appInvoke(...)` / `context.commands.execute(...)` 走插件命令面。

确需豁免时在违规行写 `eslint-disable-next-line` 并注明理由 —— 豁免随 code review 可见，不静默放行。

门禁：仓根 `pnpm run lint`（0 error 口径）；`.husky/pre-commit` 对暂存前端文件跑 `eslint --quiet`（error 阻断，warning 不卡）。

---

## 5. 日志

统一 logger 目前**只有 `bedcode/desktop` 接入**（`src/utils/frontendLogger.ts`）。批量迁移用仓根脚本：

```bash
node scripts/replace-console.mjs <desktop|mobile> [appDirName]
```

它只处理**自带** `src/utils/frontendLogger.ts` 的 app（没有该模块的 app 打 skip —— 不能机械插入不存在的导入）。新接入 logger 的 app 按 bedcode 的模块形态自建后再跑脚本。

---

## 6. 测试

- 运行位置：app 目录 `pnpm run test:run`（vitest + happy-dom + `@vue/test-utils`）。**禁止 `pnpm run test`**（watch 不退出）。
- 每 app 至少覆盖：契约（`mountApp` / `activate` 行为）、关键逻辑（纯函数 / composable）、边界与错误路径。
- 有预览面的桌面 app 另需覆盖：正常数据渲染、空态 / 命令失败、无副作用（不启动通知 / 轮询）、`unmount` 清理、预览 DOM 内无可聚焦控件。预览内容裁决归各 app owner；平台只钉契约与回退（L5 + `AppPreviewTile` 行为测试）。
- **禁止**：无断言 / 恒真断言 / 只测 mock / 快照替代行为断言。
- 现状：已迁移 NSH 端点 `test:run` 为 `nsh test`（`file-transfer` 双端含纯逻辑 8 项 + 无头界面：桌面 2 / 移动 1）；旧 `vitest.config.ts` 仅留在未迁移端点，已迁移端点不保留。

---

## 7. 各 app 前端差异速查

| app | 端 | 入口 | 状态管理 | 路由 | 测试 | dev |
| --- | --- | --- | --- | --- | --- | --- |
| ai-chatbox | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无（内存路由 + `reportRoute` 自报：`/`、`/settings`、`/settings/templates`、`/settings/add`、`/settings/provider/<id>`） | ✅ `nsh test` | ✅ watch build |
| bedcode | desktop | `entry.ts` | pinia | vue-router（内存路由 + `onEvent('route')` 自报） | ✅ | ❌ 无 dev 脚本 |
| file-transfer | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无（状态切换覆盖层 / 面板，不依赖宿主路由） | ✅ `nsh test` | ✅ watch build |
| news | apps/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无（内存路由 + `reportRoute` 自报：`/today` `/hot` `/saved` `/settings` `/item/<id>`） | ✅ `nsh test` | ✅ watch build |
| latency-bench | apps/desktop | `App.tsx`（NSH） | 组件内 signal + 模块级记录器（`shared/bench.ts`） | 无（根路径 `route` 自报） | ✅ `nsh test` | ✅ watch build |
| lanbitou | apps/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`）+ `AutoSaveController` | 无（根路径 `route` 自报） | ✅ `nsh test` | ✅ watch build |
| monitor | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | ✅ `nsh test` | ✅ watch build |
| auth-center | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | ✅ `nsh test` | ✅ watch build |
| net-config | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | ✅ `nsh test` | ✅ watch build |
| speech | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | ✅ `nsh test` | ✅ watch build |
| vision | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | ✅ `nsh test` | ✅ watch build |
| assistant | servers/desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无（`/` 主面 + 设置面板 / 悬浮球贡献面） | ✅ `nsh test` | ✅ watch build |
| ai-chatbox | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute`（不再用宿主 `routes`） | ✅ `nsh test` | ✅ watch build |
| bedcode | mobile | `index.ts` | pinia | 宿主路由 | ✅ | ✅ dev-shell |
| file-transfer | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute`（`/devices` `/browse` `/transfers` `/settings`；不再用宿主 `routes`） | ✅ `nsh test` | ✅ watch build |
| news | apps/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute`（不再用宿主 `routes`） | ✅ `nsh test` | ✅ watch build |
| monitor | servers/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 宿主运行面 | ✅ `nsh test` | ✅ watch build |
| net-config | servers/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 宿主运行面 | ✅ `nsh test` | ✅ watch build |
| vision | servers/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 宿主运行面 | ✅ `nsh test` | ✅ watch build |
| speech | servers/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 宿主运行面 | ✅ `nsh test` | ✅ watch build |
| assistant | servers/mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 宿主运行面 | ✅ `nsh test` | ✅ watch build |

---

## 8. 宿主 ↔ 应用样式层级契约

> 适用范围：`apps/<slug>/{desktop,mobile}` 与 `servers/<slug>/{desktop,mobile}` 的全部样式（Tailwind 配置、`.css`、SFC `<style>`）。
> 契约代码 = `scripts/lib/style-layering.mjs`；机器判 = `scripts/__tests__/style-layering.test.mjs`（`pnpm run test:scripts`）。

### 8.1 样式是怎么进文档的

| | 桌面 | 移动 |
| --- | --- | --- |
| 应用 CSS | 挂载包 `index.js` 装载时由 `vite-plugin-css-injected-by-js` 追加 `<style>` 到 `document.head`：排在宿主样式表**之后**，卸载应用也不摘除 | `activate` 里 `?inline` 注入 `<style>` 到 `document.head`（固定 `id` / `data-*` 保证幂等；多数应用 `deactivate` 不摘除） |
| Tailwind 工具类 | 应用自编译（各工程 `tailwind.config.js`） | **宿主**按宿主配置编译（宿主 content 扫 `apps/*/mobile/src`，不扫 `servers/*/mobile/src`） |
| 后果 | 同名选择器、同特异性时**应用覆盖宿主**，且应用卸载后仍然生效 | 应用 CSS 同样全局生效；工具类与宿主同源 |

所以「不打架」只能靠应用侧自律：**应用产物里不能出现会命中宿主元素的规则**。

### 8.2 三条硬约束

1. **同名工具类同值**（桌面）。宿主 Tailwind 主题定义过的名字（颜色 / 字号 / 字体 / 圆角 / 阴影），应用只能取逐字相同的值：`theme.extend` 展开 `hostTailwindTheme()`，应用自己的别名另加（合并 `colors` 时要带上宿主那份）。preflight 的取值点（`borderColor.DEFAULT`、`colors.gray.400`）应用不得自行定义——应用那份 preflight 落在整篇文档上，改了就会盖住宿主。
2. **文档根只读**。应用 CSS 顶层的 `:root` / `html` / `body` / `*` 与裸伪元素（`::-webkit-scrollbar` 等）不得声明标准属性；只允许发布**带应用命名空间**的自定义属性（前缀 `<slug>-` / `--<slug>-`，已登记别名见 `STYLE_NAMESPACE_ALIASES`）。要设背景 / 字体就挂到应用自己的根容器上；token 确实要覆盖 Teleport 到 `body` 的弹层时才留在 `:root`。
3. **关键帧命名空间**。`@keyframes` 名是文档级的，与选择器作用域无关：应用自己写的关键帧必须带应用前缀，Tailwind 默认名（`spin` / `ping` / `pulse` / `bounce`）不得在应用主题里重定义。SFC `<style scoped>` 的关键帧由编译器加作用域哈希，天然隔离。

### 8.3 动效

- 宿主桌面有全局动效总开关 `html.anim-disabled *`（`!important` 压 `animation-*` / `transition-*`）。应用**不得**对 animation / transition 用 `!important` 去抢；现有用法只在 `prefers-reduced-motion` 块里写 `animation: none !important`（让路，不是抢）。
- 移动端没有宿主总开关，应用自己尊重 `prefers-reduced-motion`；动效只动 `transform` / `opacity`。
- 跨边界引用宿主关键帧名的地方要登记：bedcode 桌面 `TerminalWindowView.vue` 监听 `animationend` 的 `fade-slide-up` 是**宿主**定义的关键帧名，宿主改名要同步。
- **视图 / 页面切换统一用「旧页淡出、新页同帧就位」**：新视图第一帧就完整就位并决定容器高度；旧视图脱离布局（铺满型用 `position: absolute; inset: 0`，流内等高分支用 `top: 0; left: 0; right: 0`）、盖在新视图上只做 `opacity` 淡出。**禁止 `mode="out-in"`**（先出后进会在两视图之间留出空容器：闪底色、高度塌成 0 再弹回、滚动位置被夹回顶部）；机器判 = `scripts/__tests__/view-switching.test.mjs`。
- 整页切换**不做位移**、不做新旧两页同时半透明的交叉（整块区域先暗一下）。宿主缺省的 `.page-*` 是 220ms 交叉 + 10px 位移，桌面应用在自己的全局样式里收窄成淡出（bedcode 桌面是整页瞬时，不动）。
- 切换瞬间会改变布局的东西不要放在页签 / 视图容器上方：bedcode 移动端的应用级头部已移进任务 / 设置面板内部（`AppHeader`），面板区高度恒定。
- 切换内容的滚动容器给 `scrollbar-gutter: stable`，滚动条显隐不引起横向位移。

### 8.4 z 层级：宿主段位与应用侧上限

宿主 z 段位已统一为双端同名同值的 token（真源 = 平台仓双端 `src/style.css` 的 `--z-*`，表见平台仓 `docs/frontend.md` §4.6）：状态栏 20 → 标题栏 30 → 悬浮导航 / 应用全局浮层 40 → 多任务 44 → 面板 45 → 宿主弹窗 50 → 右键菜单 / 通知栏 60 → 启动 / 全屏加载 100 → 授权 / 同意弹窗 9999。

- **应用弹层段 = 40–43**：40 基础弹层（modal / sheet / dialog / 全屏遮罩）；41 弹层上的浮层（下拉 / 菜单 / tooltip / 加载遮罩 / toast）；42 弹层上的弹层；43 应用内最高层。整体低于宿主 44 及以上；授权弹窗双端都在 9999，应用弹层盖不住它。应用源码不写高于 43 的值。
- 面内局部层级（页签、吸顶、输入条、面板内下拉等）留在 39 及以下。
- 第三方弹层要显式收进段位：sonner toast 自带 `z-index: 999999999`，应用侧用 `[data-sonner-toaster] { z-index: 41 }` 压回（bedcode 桌面已加）。
- SDK 组件（`PluginGlobalDialog` 弹层 40、`Select` 面板 41）已在平台仓源码对齐；应用吃的是已发布包，要等 SDK 发布并升级依赖后才在产物里生效。

### 8.5 与 modern-web-guidance 的裁决

- `css` 指南建议「核心设计变量放 `:root`」：本仓 `:root` 归宿主，应用只在文档根发布带自己命名空间前缀的 token，其余挂应用根容器。
- `css` 指南「不要全局 reset」：应用仍带一份 Tailwind preflight（与宿主同版本、同取值，靠约束 1 机器判），这样应用在单测 / 独立预览里也自洽；代价是宿主升级 Tailwind 大版本时必须同步，快照比对会先红。

