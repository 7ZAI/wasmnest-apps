# FRONTEND —— 前端规范（双端）

> 适用范围：`apps/<slug>/{desktop,mobile}/App.tsx`、`nsh.json`、`theme.json`、`shared/**`、`src/__tests__/**`（NSH TSX）。
> 结构导航见 `docs/CODE-MAP.md`；跨端裁决与硬约束见 `AGENTS.md`；后端规范见 `docs/BACKEND.md`。
>
> **形态基准 = 本仓现有 app 的 NSH TSX 形态**。Vue / Vite / WebView 挂载包与 Tauri API 已退役，不再允许新增。

双端前端都是 NSH TSX，形态同构：

| | 桌面 | 移动 |
| --- | --- | --- |
| 入口 | 根 `App.tsx` + `nsh.json`（`nsh-ui/1`） | 根 `App.tsx` + `nsh.json`（`nsh-ui/1`） |
| 共享层 | `shared/`（TSX 界面 / signal store / 纯逻辑 / i18n / 自有 `ui` 层） | 同一份 `shared/` |
| 构建 | `nsh build` + cargo wasm → `bundle.js` | 同桌面 |
| 宿主关系 | 宿主按 NSH `AppView` 装载 | 宿主按 NSH `AppView` 装载 |
| 预览 / 调试 | `node scripts/dev-host.js`（真实宿主） | `node scripts/build.js --watch`（watch 构建）+ 宿主 / 模拟器 |

---

## 0. 现代 Web 平台指南（modern-web-guidance，强制前置）

> 适用范围：`apps/<slug>/{desktop,mobile}`、`servers/<slug>/{desktop,mobile}` 中所有 HTML / CSS / 客户端 JS 的新增或修改。
> skill 落点 = `~/.agents/skills/modern-web-guidance/SKILL.md`（全局安装，覆盖 Claude Code / Codex / OpenCode / Copilot / Pi）。本仓只引用，不复制副本进仓库。

本 skill 补的是「现代平台能力**怎么用才对**」——平台特性 / 真实用例 / Baseline 支持度 / 坑点与轻量回退。它**不替代** `ui-ux-pro-max`（定「长什么样」）与 `frontend-styles`（定「BedCode 怎么写」）；两者按各自分工叠加使用。

### 0.1 工作流（开发与审核都走）

1. **动手前**：加载 `/skill:modern-web-guidance`，用 2–5 个英文动作词检索**一个**平台能力（多特性拆多次检索）：
   ```bash
   npx -y modern-web-guidance@latest search "light dismiss dialog"
   npx -y modern-web-guidance@latest retrieve "<id>"
   ```
   CLI 离线、无 API key（不属项目依赖）。检索无匹配就如实说明并继续，**不硬套**指南。
2. **裁决**：按 §0.2 把指南与本仓红线对齐，再写样式 / 组件；检索建议不得直接覆盖本仓 token / 原生 UI / 产物形态约束。
3. **审核**：对照取回的 guide 逐条核对实现（含 fallback 分支）；交付说明写明检索过的 id 与裁决结论，不写「参考了最佳实践」这类空话。

### 0.2 本仓红线优先于指南（冲突裁决）

指南面向通用 Web，本仓 NSH 前端运行在宿主提供的受限运行面（QuickJS + host-only 策略）里。下表冲突**一律以本仓为准**，指南对应写法视为不适用：

| 指南常见建议 | 本仓裁决 |
| --- | --- |
| 原生 `<dialog>` + `showModal()` / `<dialog popover>` / `popovertarget` | **禁用**：用各 app `shared/ui` 的 Dialog / Confirm 语义组件与 `nsh/base` 弹层，保证 token / 深浅色 / 焦点行为一致 |
| `<select>` + `:user-invalid` / `input[type=date\|number\|color\|range]` | **禁用**：用 `shared/ui` 的 Select / TextField / NumberInput / Slider 等语义封装 |
| 引入 polyfill / 条件加载第三方脚本 | **禁止**：产物是单文件 `bundle.js`，不得动态 `import()` 分包；优先纯 TS 或 build 期内联 |
| 示例里的 hex / 第三方色板 / Google Fonts | **token-bound**：颜色字体只取各 app `theme.json` 的语义 token |
| `fetch()` / `sendBeacon()` / 预加载网络资源 | 前端**不得直连网络**（§4）：HTTP / WS / 文件访问由 Rust 端发起并经权限仲裁 |

Baseline 提示只作参考；Origin Trial 与 volatile 特性默认关闭，`retrieve` 会门控——**不要**自行改 `.mwgrc` 绕过。

### 0.3 适用场景

- **该查**：弹层 / 表单 / 表格 / 深色模式 / 容器查询 / View Transitions / 滚动动效 / 焦点与无障碍 / 图片与加载优先级 / INP / Web Components / 日期时区 / 安全（HTML sanitization / passkey）/ WebAssembly。
- **不必查**：纯 token 数值修正、既有组件微调、修 CSS bug；后端 / infra / 构建脚本 / 工具链琐碎改动（与 skill 自身 description 一致）。

---

## 1. 桌面端：NSH TSX 应用

### 1.1 文件分工

| 文件 / 目录 | 职责 | 禁止 |
| --- | --- | --- |
| `App.tsx` | `mount(App)` 入口（由 `nsh.json` 指向） | 放业务逻辑 |
| `nsh.json` | 应用标识 / 入口 / 主题 / 外观 / `capabilities.host` 白名单 | 声明未实际使用的 host 能力 |
| `theme.json` | 明暗两套语义 token（可保留品牌强调色） | 页面写裸色值 / 任意圆角 |
| `shared/` | 双端共享的 TSX 界面 / signal store / 纯逻辑 / i18n / 自有 `ui` 层 | DOM / 浏览器 API 依赖 |
| `scripts/build.js` | `nsh build` → cargo wasm → 复制产物 → 注入 `wasmHash` | 手改 SDK / WIT 生成物 |

### 1.2 宿主契约

宿主接口的唯一入口是仓根 `shared/nsh-sdk/index.ts` 的 `HostBridge`：

- `appInvoke(command, args, { timeout })`：本应用插件命令；错误按 `code / request_id / params` 解析。
- `appStorageGet / Set / Delete`：本应用 KV。
- `hostCall(name, args)`：只读宿主白名单（`host.clipboard_write` / `host.open_external_url` / `host.save_file` 等）。
- `reportRoute(route)`：内部路由变化后自报，宿主据此恢复位置。
- `backResult(requestId, consumed)`：返回键处理，`true` = 应用内已消费，`false` = 交平台兜底。
- `onPluginEvent(topic, handler)`：订阅 `plugin.json.contributes.uiEvents` 声明的主题。
- `onLocaleChange` / `onThemeChange` / `onActiveChange`：跟随宿主事实（`theme` 事件同步宿主全局深浅色）；`onActiveChange(false)` 时暂停轮询 / 计时器 / 高频订阅，cleanup 释放全部订阅与定时器。

`nsh.json` 的 `capabilities.host` 必须与 `plugin.json.permissions` 及调用点一一对应，不得多声明。

### 1.3 页面取数

所有业务数据经 `HostBridge.appInvoke` / `hostCall`；TSX 中不得出现 `fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `document` / `window` / `navigator` / `localStorage` / `FileReader` / `Blob` / `getUserMedia` / `performance`（除 NSH 提供）/ `<canvas>` / `__TAURI__` / `@tauri-apps/*`。

### 1.4 构建

- `scripts/build.js`：`nsh build` 产出 `dist/bundle.js` → cargo `wasm32-wasip3` → 复制 `bundle.js` / `plugin.json` / `icon.svg` / `<rustLibrary>.wasm` 到产物目录 → 注入 `wasmHash`。
- 产物目录默认 = 本 app 的 `.build/plugins/<appId>/`（G2：构建链不依赖平台仓）；写平台宿主 resources 必须显式 `--out`。
- 支持 `--watch` / `--frontend-only` / `--rust-only`；`--frontend-only` 复用上一份 wasm 时先执行 `preservePreviousWasm()`，避免清空目录后丢失。
- 单文件 bundle：不得动态 `import()` 分包、不得 WASM 懒加载。

### 1.5 迭代路径

- 真实宿主：各桌面工程内 `node scripts/dev-host.js`（宿主来源与兼容性校验见 `scripts/host-runtime.mjs`）。
- **`bedcode/desktop` 没有 `dev` 脚本**（前端最重，dev 期不参与 watch）：改了它的 UI 要单独 `node scripts/build.js` 或 `node scripts/build.js --frontend-only`。
- 组件级验证：该工程 `nsh test`。

### 1.6 禁止复活旧形态

`entry.ts` / `appContext.ts` / `mountApp` / `mountPreview`、`src/index.ts` 的 `activate(context)` 贡献面、`window.__WASMNEST_SHARED__` 外部化、Vue / Vite / Tailwind / PostCSS 配置、`@tauri-apps/*` 与任何 WebView DOM 专有 API —— 全部退役，不得新增。

---

## 2. 移动端：NSH TSX 应用

### 2.1 入口与页面

- 入口 = 根 `App.tsx` + `nsh.json`；界面与桌面共享 `shared/`（同一份 TSX / store / 纯逻辑）。
- NSH 宿主不解析旧 `contributes.routes` / `contributes.settings`：设置与二级页在应用主面内自绘，路由变化经 `reportRoute` 自报；返回键经 `backResult` 逐层消费。
- 触控目标 ≥ 44pt；适配安全区；布局按 `launchParams().platform` 与视口调整。

### 2.2 构建与预览

- 与桌面同构：`scripts/build.js`（`nsh build` + cargo wasm）→ `.build/plugins/<appId>/bundle.js`。
- `node scripts/build.js --watch` = watch 构建；`nsh test` = 无头单测。
- 真机验收依赖平台移动宿主能力；平台未就绪时只做到 `nsh check` / `nsh test` / `node scripts/build.js`，并在文档中如实标注未做真机验收。

### 2.3 平台能力与降级

- 相机扫码：NSH 宿主没有相机 / 扫码能力（H4）——扫码入口必须显式标注不可用，保留粘贴 / 文本导入路径，不得伪造可用。
- 通知 / 音频采集 / 原生选择器等能力不可用时，界面给出明确原因与出路（fail-visible），禁止静默降级。
- 应用风格主题独立：自有 `theme.json` 决定配色；宿主主题预设（default/glass/hyper）默认不影响应用（仅 `plugin.json` `ui.hostTheme: true` 应用接收宿主预设覆盖）。深浅色（明暗 / 跟随系统）与 locale 仍由宿主全局控制并同步。

---

## 3. i18n

- 每个 app **自足** i18n：文案在各自 `shared/i18n/`（zh-CN / en 同步、`{param}` 插值）。
- 新增 / 修改文案必须 zh-CN 与 en 同步；用户可见文案禁止硬编码。
- 跟随 `onLocaleChange` 更新；不依赖宿主装应用文案，也不使用 `vue-i18n` / 构建期消息预编译。
- 错误展示统一经 `shared/nsh-sdk` 的错误解析转成可读文本，不直接拼接原始 envelope，不回显 key。

---

## 4. 资源访问红线（静态锁）

真源 = 仓根 `biome.json` + `scripts/biome/resource-access.grit`（前端资源访问红线，双端共用一份）。前端只做 UI，一切 HTTP / WS / 文件访问由 Rust 端发起并经权限仲裁。

**禁止**：

- 网络原语：`fetch` / `XMLHttpRequest` / `WebSocket` / `EventSource` / `navigator.sendBeacon`（裸调用、`new`、经 `window` / `globalThis` / `self` 取用四种写法都拦）
- 导航原语：`window.open` / `location.assign` / `location.replace` / `location.href =`（「打开外部链接」已收归宿主命令 `open_external_url`）
- 裸 `__TAURI__`（含 `window.__TAURI__`、`window['__TAURI__']`）
- import `@tauri-apps/plugin-{http,fs,shell,updater,opener}`

> 上述 `__TAURI__` / `@tauri-apps/*` 禁令是安全锁，不是运行时依赖：即使 Tauri 已退役，也继续拦截未来误引入。

**放行**：全部业务访问经 `HostBridge.appInvoke` / `hostCall`；宿主只读白名单见 `shared/nsh-sdk/index.ts`。

确需豁免时在违规行写 `biome-ignore` 并注明理由 —— 豁免随 code review 可见，不静默放行。

门禁：仓根 `just lint`（0 error 口径，覆盖各端 `src/`、`shared/`、`App.tsx` 与仓根 `shared/`）；`.githooks/pre-commit` 对暂存前端文件跑 Biome（error 阻断，warning 不卡）。

---

## 5. 日志

- 前端日志经 `console.*` 输出，由宿主统一收集；不得打印 API Key / token / 配对码 / 二维码原文。
- 排障日志只记结构化结论（tier / kind / code / 耗时），不落用户数据。
- 旧 Vue 时代的 `frontendLogger` 批量迁移工具已退役，不再新增同类批量改写脚本。

---

## 6. 测试

- 运行位置：app 目录 `nsh check`（类型检查）、`nsh test`（无头一次性执行，不 watch；工程不提供重复的 `test` 脚本）。
- 每 app 至少覆盖：契约（`mount` / command 名与参数）、关键逻辑（纯函数 / store / 状态机）、边界与错误路径。
- 禁止：无断言 / 恒真断言 / 只测 mock / 快照替代行为断言。
- 交互面改动另需在真实宿主（`node scripts/dev-host.js`）目验；宿主不可用时显性记录未验证项。

---

## 7. 各 app 前端差异速查

| app | 端 | 入口 | 状态管理 | 路由 | 测试 | dev |
| --- | --- | --- | --- | --- | --- | --- |
| ai-chatbox | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 内存路由 + `reportRoute` 自报 | `nsh test` | watch build |
| bedcode | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内路由 + `reportRoute` 自报 | `nsh test` | 无 dev 脚本 |
| file-transfer | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 状态切换覆盖层 / 面板 | `nsh test` | watch build |
| news | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 内存路由 + `reportRoute` 自报 | `nsh test` | watch build |
| latency-bench | desktop | `App.tsx`（NSH） | 组件内 signal + 模块级记录器 | 根路径 `reportRoute` | `nsh test` | watch build |
| lanbitou | desktop | `App.tsx`（NSH） | signal store + `AutoSaveController` | 根路径 `reportRoute` | `nsh test` | watch build |
| monitor / auth-center / net-config / speech / vision / assistant | desktop | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 无 | `nsh test` | watch build |
| ai-chatbox | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute` | `nsh test` | watch build |
| bedcode | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内页面 + `reportRoute` | `nsh test` | watch build |
| file-transfer | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute` | `nsh test` | watch build |
| news | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内设置二级页 + `reportRoute` | `nsh test` | watch build |
| monitor / net-config / vision / speech / assistant | mobile | `App.tsx`（NSH） | signal store（`shared/store.ts`） | 应用内页面 + `reportRoute` | `nsh test` | watch build |

---

## 8. 样式与主题

- 展示只用 `theme.json` 的语义 token 与 `nsh/base` 语义组件；不写裸色值、任意圆角、第三方色板。
- 应用不注入全局 CSS、不改文档根（`:root` / `html` / `body`）；深浅色跟随宿主（`theme` 事件 / `setColorScheme`），明暗两套核对。
- 动效只动 `transform` / `opacity`；尊重 `prefers-reduced-motion`；页面切换不做位移，禁止 `mode="out-in"` 式先出后进。
- z 层级按宿主段位：应用弹层 40–43，面内局部 ≤ 39；不得写高于 43 的值。
- 组件级样式随组件封装；跨端共享界面优先放 `shared/`，不新造跨应用 UI 框架。

---

## 9. NSH 代码风格基线

- 目录与命名遵循 NSH Coding Guides：`shared/` 是应用唯一源码层；`shared/ui/`（`index.ts` 统一出口 + 按 `button` / `form` / `surface` / `overlay` 等拆分的组件文件）是应用自有 UI 层，页面不直接 import `nsh/base`，新控件先在 `ui` 层补 variant。
- 颜色与主题只用 `theme.json` 语义 token（`bg-*` / `text-*` / `token()`），不写裸色值、任意圆角与第三方色板。
- 组件与信号遵循 NSH 惯用法（组件体只运行一次；props 不解构；状态单一所有者；`on<Event>` 单对象载荷等），详见 NSH Coding Guides。
- 每个工程 `nsh check` 与 `nsh test` 都必须通过；根 `just lint` 0 error。
