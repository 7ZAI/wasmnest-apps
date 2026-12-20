# CODE-MAP —— 应用仓结构与文件导航

> **本文件是「东西在哪」的导航，不是规则**。规则在 `AGENTS.md`（裁决与硬约束）、`docs/FRONTEND.md`（前端规范）、`docs/BACKEND.md`（后端规范）。
>
> **文档字面 ≠ 事实**：本文件的路径表按 2026-10-19 实测登记。引用任何路径前先 `ls` / `rg` 核对；与实际不符**先修本文件再继续**。

---

## 1. 三仓布局

本仓（应用仓）是三仓里唯一的**业务主场**。四仓按 R1 同场布局互为兄弟目录：

```text
<dev-root>/
├─ wasmnest/       平台仓：双端宿主 + 双端 SDK + 构建工具 + release-manifest.json
├─ wasmnest-apps/  应用仓（本仓）：业务 wasm 应用
├─ wasmnest-lib/   能力仓：应用无关引擎 / 契约（`contracts/`、`wasmnest-wasm-core/wit/`）
└─ wasmnest-test/  跨端测试仓（`cross-end-tests/`）
```

跨仓路径**必须**经 resolver 解析，禁止在调用方硬编码：

| 方向 | resolver | 环境变量覆盖 |
| --- | --- | --- |
| 应用 → 平台（仅 CI / 平台集成脚本） | `scripts/platform-paths.mjs`（宿主 resources 落点等） | `WASMNEST_PLATFORM_ROOT` |
| 应用 → 宿主运行时 | `scripts/host-runtime.mjs`（解析：显式 → 本机 `host:pack` → 缓存）、`scripts/fetch-host.mjs`（下载 + sha256 校验 + 解包）、`scripts/install-runtime.mjs`（L2 通用 runtime crate）、`host-runtime.lock.json`（版本真源镜像） | `WASMNEST_HOST_BIN` / `WASMNEST_HOST_APP` / `WASMNEST_HOST_VERSION` / `WASMNEST_HOST_CACHE` / `WASMNEST_HOST_PREFER` / `WASMNEST_HOST_BASE_URL` |
| 平台 → 应用 | `../wasmnest/scripts/app-paths.mjs`（读本仓源码；`app-script.mjs` 转发单 app 脚本） | `WASMNEST_APPS_ROOT` |

两个 resolver 都 fail-visible：目录缺失**抛错**，不返回可能无效的路径。

---

## 2. 仓内结构（实测）

```text
wasmnest-apps/
├─ apps/<slug>/desktop/            桌面端应用工程（已迁 NSH：App.tsx + nsh.json + theme.json + shared/；未迁移：挂载包形态）
│   ├─ plugin.json                 应用清单（id / platform / pluginType / rustLibrary / permissions / contributes）
│   ├─ App.tsx + nsh.json + theme.json   NSH 入口 / 宿主能力白名单 / 语义 token（已迁移端点）
│   ├─ ../shared/                  NSH 共享界面 / signal store / 纯逻辑 / i18n / 自有 ui 层（已迁移端点）
│   ├─ src/entry.ts + appContext.ts + src/preview/   未迁移端点的挂载 / 预览契约（已迁移端点不保留）
│   ├─ src/                       未迁移端点的 Vue 组件 / composables / utils / i18n / __tests__
│   ├─ rust/                       WASM 后端（file-transfer 例外：无本端 rust；Go 路线 app 另有 go/，见 BACKEND.md §9）
│   ├─ scripts/build.js            已迁移：nsh build → cargo wasm32-wasip3 → 复制产物 → injectWasmHash；未迁移：vite → cargo/tinygo → 复制产物
│   ├─ vite.config.ts / vitest.config.ts / tailwind.config.js / postcss.config.js   仅未迁移端点保留
│   ├─ package.json + pnpm-lock.yaml + pnpm-workspace.yaml    ← 独立 workspace
│   └─ icon.svg
├─ apps/<slug>/mobile/             移动端应用工程（已迁 NSH：App.tsx + nsh.json + shared/；未迁移：宿主壳运行面）
│   ├─ plugin.json
│   ├─ App.tsx                     NSH 入口（已迁移端点，共享 ../shared/）
│   ├─ src/index.ts                activate(context) / deactivate()（未迁移端点）
│   ├─ src/<domain>/               按域组织（bedcode 尤其明显：app / host / terminal / task / settings）
│   ├─ rust/ 或 wasmnest.sharedRustManifest（file-transfer）
│   └─ vite.config.ts（仅未迁移端点：经 SDK wasmnestPlugin()）
├─ servers/<slug>/{desktop,mobile}/  服务型 wasm（L1 基础服务 / L2 内部业务；结构与应用**完全一致**）
├─ shared/qr-scanner/              仓级共享前端扫码栈（四端经 @qr-scanner/* 引用；测试同目录）
├─ apps/file-transfer/rust/
│   ├─ core/                       双端共享业务核（端口 trait + 纯逻辑，**不依赖任何 SDK**）
│   └─ plugin/                     双端同构 wasm 产物源（宿主适配 + 命令面；不属于任何一端）
├─ scripts/
│   ├─ lib/projects.mjs            **唯一工程枚举点**：<group>/<slug>/<end>（group ∈ apps / servers）
│   ├─ run-apps.mjs                仓编排：逐工程串行跑同一条 package.json 脚本
│   ├─ e2e.mjs                     桌面端 E2E 运行器（构建 → 隔离插件目录 → 起 dev server → 跑 wdio）
│   ├─ e2e-dual.mjs                双端 E2E 运行器（桌面真宿主 + USB 真机；见 docs/E2E.md §10）
│   ├─ e2e-mobile.mjs              真机单端 E2E 运行器（真机 + 真移动宿主；见 docs/E2E.md §11）
│   ├─ platform-paths.mjs          应用 → 平台 resolver
│   ├─ plugin-wasm-config.mjs      桌面 wasip3 target / pinned nightly / 共享 target-dir
│   ├─ package-plugins.mjs         两端口构建 + 按插件打 zip（发布用）
│   ├─ replace-console.mjs         console.* → 统一 logger 的机械化替换
│   └─ ci/                         CI / 按 app 发布脚本（见 docs/CI.md）
│       ├─ app-info.mjs            解析 app 的端 / 插件 id / 版本（双端版本不一致即失败）
│       ├─ build-app.mjs           单 app 单端构建 + 打包到 dist/release
│       ├─ set-app-version.mjs     发布时写版本（plugin.json + package.json，全端同版本）
│       ├─ fetch-cross-repo.mjs    按 R1 布局检出平台仓 / 能力仓（只新建，不覆盖）
│       └─ prepare-platform.mjs    补齐 WIT 生成物 + 双端 SDK dist
├─ e2e/                           E2E 三条 lane（真实宿主内挂载真实 wasm app，脚本点击界面）
│   ├─ wdio.conf.ts                WDIO 配置（tauri-driver + WebKitWebDriver 驱动链）
│   ├─ wdio.dual.conf.ts           双端 lane 的 WDIO 配置（spec 集切到 e2e/dual/**）
│   ├─ harness/                    跨 app 通用层：driver.ts（桌面 DOM 原语）/ shell.ts（宿主壳）
│   │                              / expect.ts（webdriverio 断言）/ adb.ts + cdp.ts + mobile.ts（真机）
│   │                              / expect-node.ts（无浏览器会话的断言，真机 lane 用）
│   ├─ pages/<slug>.ts             该 app 的页面对象（app 语义，不碰组件内部结构）
│   ├─ specs/<slug>.spec.ts        桌面单端用例（一 app 一文件）
│   ├─ dual/<slug>-<场景>.spec.ts  双端用例（桌面真宿主 + 真机，见 docs/E2E.md §10）
│   └─ mobile/<slug>-<场景>.spec.ts 真机单端用例（真机 + 真移动宿主，见 docs/E2E.md §11）
├─ .github/workflows/
│   ├─ ci.yml                      PR / push：eslint + 各 app 单测
│   ├─ app-build-reusable.yml      可复用：单 app 单端装配 → 构建 → 打包 → 上传 artifact
│   ├─ app-build.yml               手动：按 app 触发构建（可勾选发布 tag + Release）
│   └─ app-release.yml             推 tag `<slug>-v<X.Y.Z>`：该 app 全端构建 + Release
├─ .cargo/config.toml              共享 target-dir（target/wasm-apps）+ jobs=4 + sccache
├─ .husky/pre-commit               暂存前端文件 eslint --quiet（error 阻断）
├─ eslint.config.js                前端资源访问红线（双端共用一份）
└─ docs/                           CODE-MAP.md / FRONTEND.md / BACKEND.md / E2E.md / CI.md / wasm-app-dev/（wasm 应用开发指南：桌面主指南 + 桌面 API 参考 + 移动指南 + 红线清单，2026-11-11 自平台仓迁入并按现行代码核对）
                                   / verification/（按 app 的端到端功能验证模板与报告口径）
```

bedcode 桌面 Rust 后端按三层组织：`src/entry/`（宿主入口与适配：命令面 / 互调契约 / 分派 / 生命周期 / HTTP）、`src/domains/`（按产品功能划分的业务域）、`src/infra/`（锁 / schema / 定时回调）；`lib.rs` 保留顶层同名 re-export，历史 `crate::<name>` 路径继续可用。

**每个 app 保留独立 pnpm workspace**（各有 `pnpm-lock.yaml` 与 `pnpm-workspace.yaml`，不合并）；根 `package.json` 只做编排，根 `node_modules` 只服务 lint / husky。

---

## 3. 应用清单

真源 = 各 `plugin.json`。下表的 `rustLibrary` 是**产物名**（`<rustLibrary>.wasm`）。

| 目录 slug | 插件 id | 端 | 前端入口 | pluginType | rustLibrary | Rust crate（包名 / 位置） |
| --- | --- | --- | --- | --- | --- | --- |
| ai-chatbox（不随宿主安装包；apps 开发范例 / 多语言与 worker 验证载体，见 [ADR 0012](adr/0012-ai-chatbox-multilanguage-backends-and-worker-reference.md)；已迁 NSH） | `com.wasmnest.ai-chatbox` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_ai_chatbox`（两端同名） | `wasmnest-plugin-ai-chatbox` @ `apps/ai-chatbox/desktop/rust`；`wasmnest_plugin_ai_chatbox` @ `apps/ai-chatbox/mobile/rust`；共享界面 / 纯逻辑 / 协议适配 @ `apps/ai-chatbox/shared/`；`desktop/go/` 为历史 Go 试验源码（保留，不再由统一 NSH 构建链构建） |
| bedcode（显示名 BedCode；NSH 分片迁移中，切片 1–7 已迁、移动共享页面同构，旧 Vue 源码暂留作迁移输入） | `com.wasmnest.bedcode` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 / 纯逻辑 / i18n @ `apps/bedcode/shared/`，产物 `bundle.js`） | 双端 `full` | `bedcode_plugin_terminal_session`（两端同名） | `bedcode-plugin-terminal-session` @ `desktop/rust`；`bedcode_plugin_terminal_session` @ `mobile/rust` |
| file-transfer（已迁 NSH） | `com.wasmnest.file-transfer` | desktop + mobile（`platform: "both"`） | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 / store / 纯逻辑在 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_file_transfer`（两端同名） | 单产物 `wasmnest-plugin-file-transfer` @ `apps/file-transfer/rust/plugin`；共享核 `wasmnest-file-transfer-core` @ `apps/file-transfer/rust/core` |
| news（已迁 NSH） | `com.wasmnest.news` | desktop + mobile（`platform: "both"`） | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_news`（两端同名） | 单产物 `wasmnest-plugin-news` @ `apps/news/rust/plugin`；共享核 `wasmnest-news-core` @ `apps/news/rust/core`；共享界面 / 纯逻辑 @ `apps/news/shared/` |
| lanbitou（显示名「烂笔头」；已迁 NSH） | `com.wasmnest.lanbitou` | desktop | `desktop/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | `full` | `wasmnest_plugin_lanbitou` | `wasmnest-plugin-lanbitou` @ `apps/lanbitou/desktop/rust`；共享界面 / 纯逻辑 @ `apps/lanbitou/shared/` |
| latency-bench（不随宿主安装包；已迁 NSH） | `com.wasmnest.latency-bench` | desktop | `desktop/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | `full` | `wasmnest_plugin_latency_bench` | `wasmnest-plugin-latency-bench` @ `apps/latency-bench/desktop/rust`；共享界面 / 纯逻辑 @ `apps/latency-bench/shared/` |
| monitor（**`servers/` 分组**，已迁 NSH） | `com.wasmnest.monitor` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_monitor`（两端同名） | `wasmnest-plugin-monitor` @ `servers/monitor/desktop/rust`；`wasmnest_plugin_monitor` @ `servers/monitor/mobile/rust` |
| assistant（Nest，**`servers/` 分组**，已迁 NSH） | `com.wasmnest.assistant` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_assistant`（双端单产物） | 共享 crate `wasmnest-plugin-assistant` @ `servers/assistant/rust/plugin`（sharedRustManifest 模式，同 file-transfer 口径）；共享界面 / 纯逻辑 / 本地 Agent 循环 @ `servers/assistant/shared/` |
| auth-center（**`servers/` 分组**，已迁 NSH） | `com.wasmnest.auth-center` | desktop | `servers/auth-center/desktop/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | `full` | `wasmnest_plugin_auth_center` | `wasmnest-plugin-auth-center` @ `servers/auth-center/desktop/rust` |
| net-config（**`servers/` 分组**，已迁 NSH；显示名「远程服务」） | `com.wasmnest.net-config` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | `full` | `wasmnest_plugin_net_config`（双端单产物） | `wasmnest-plugin-net-config` @ `servers/net-config/desktop/rust`（移动构建复用同一 crate；共享界面 / 纯逻辑 @ `servers/net-config/shared/`） |
| speech（**`servers/` 分组**，已迁 NSH） | `com.wasmnest.speech` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_speech` | `wasmnest-plugin-speech` @ `servers/speech/rust/plugin`；`wasmnest_plugin_speech` @ `servers/speech/mobile/rust`；共享核 `wasmnest-speech-core` @ `servers/speech/rust/core`；共享界面 / 纯逻辑 @ `servers/speech/shared/` |
| vision（**`servers/` 分组**，已迁 NSH；显示名「图像识别」） | `com.wasmnest.vision` | desktop + mobile | `desktop/App.tsx` / `mobile/App.tsx`（NSH TSX，共享界面 `shared/`，产物 `bundle.js`） | 双端 `full` | `wasmnest_plugin_vision`（两端同名，各一份产物） | `wasmnest-plugin-vision` @ `servers/vision/rust/plugin`；`wasmnest_plugin_vision` @ `servers/vision/mobile/rust`；共享核 `wasmnest-vision-core` @ `servers/vision/rust/core`；共享界面 / 纯逻辑 @ `servers/vision/shared/` |

> **assistant（Nest）现状（2026-12-19，已迁 NSH）**：系统级个人助手，独立于 BedCode。双端单产物（共享 Rust crate）+ 共享 UI / 纯逻辑（`shared/`：本地 Agent 循环（pi-agent-core 最小同形实现，去除 npm 运行时依赖）、provider 适配、记忆、工具目录、NSH TSX 界面）。宿主机制：`contributes.uiEvents` 插件 → UI 事件通道（`assistant:stream:*` / `voice:state`）、应用调用桥（`apps:control` → `host.call` 的 `apps.list/invoke/open`）、全局入口 / 悬浮球 / 设置面板贡献面。M4 交付：对话流式（OpenAI 兼容 / Anthropic / Gemini，BYOK 密钥槽 + 本地自动密钥加密）、多会话、人格、记忆（收件箱 + 注入 + 每轮提取）、工具运行时（四档风险确认 + 审计）、应用工具、设置抽屉（导出走 `host.save_file`）、设置面板贡献面（`surface: settings_panel`）。已知缺口：悬浮球贡献面仅渲染球体（宿主暂无悬浮球 → 主面打开通道）；`apps.list` 不回传目标应用 `assistantTools`；移动端语音输入 / 扫码受 H3 / H4 限制显式不可用（保留粘贴导入）。设计真源 = 平台仓 `.scratch/2026-11-11-personal-assistant/spec.md`。

> **auth-center 现状（issue #6，已注册接管）**：六域全部就位——
> `rust/src/{pairing,policy,trust,consent,auth_records,auth_http}`（用例自 bedcode 逐字
> 搬入做行为等价）+ `http_routes`（七端点动态路由表）+ **互调 api 面**
> （`plugin.json.api` ↔ `#[plugin_api] AuthCenterApi`，19 条，含宿主
> `auth-method-invoke` 的 `auth-grant`）+ 认证记录库（`auth_pairings` /
> `auth_biometric_keys` / `auth_connection_history`，插件私有库 = 唯一真源）。
> 页面数据面只保留密钥代次；配对码 / QR、可信设备、连接历史**不设页面**（命令与
> 互调 api 面保留，由 BedCode 设备中心等消费方经互调取用——2026-10-25 用户裁定
> 页面收敛）；「接入应用」卡展示
> 消费方（bedcode / file-transfer）与宿主运行态（`plugin_list_loaded`），清单在
> `src/consumers.ts` 声明式登记。原「决策计数」占位已按用户裁定删除。
>
> **注册切换已落地**（K4 原子替换，issue #6 切换票）：
> - `activate` 末尾调 `auth_center_register`（排在 api dispatcher / 密钥环两个硬失败
>   步骤之后），并按注册结果登记 `/api/auth/*` 七端点——注册失败时一条都不登记，
>   页面如实显示 `not_ready` + 原因（fail-closed，入站全拒）；
> - `deactivate` 注销中心角色并清空注册记录；
> - bedcode **已去注册**：`activate` / `deactivate` 不再调 `auth-center-*`，路由表删除
>   认证七条，结构锁 `bedcode_does_not_register_or_unregister_auth_center` 守着；
> - 消费方改指：bedcode 设备中心命令 / consent / 信任 / 密钥轮换 / 连接记录经
>   `auth_center_client.rs` 互调；file-transfer `auth_center.rs` 的目标常量与
>   `#[plugin_api]` manifest 均指向 `com.wasmnest.auth-center`；
> - 数据冷启动：认证记录库是**新库**，旧配对记录不迁移（D5）——升级后既有移动端
>   需要重新配对（旧 token 由旧密钥签发，注册切换后不再被本中心接受）。
>
> 排障口径（`enforce_connection_policy` 的 `deny_kind`）：`no_center` = 本插件未注册
> （看注册失败日志）；`unavailable` = 中心实例不可调（trap / 超时）；`policy` = 本中心
> 验签或策略拒绝（撤销 / 过期 / 结构非法）。
>
> **SDK 依赖 = registry 发布物**（uat / 发布线）：npm `@binblink/wasmnest-plugin-sdk-*`
> `0.0.1` + crate `wasmnest-plugin-api` / `wasmnest-plugin-api-mobile` `=0.0.1`，
> `pnpm-lock.yaml` 按 registry 解析（带 integrity）、`Cargo.lock` 带 `source` + `checksum`。
> `file:` / `[patch]` 只属本机 link 态（`pnpm run link:platform` 写入，状态不得提交），`dev`
> 线才是内部依赖相对路径的联调口径。

> **vision 现状（0.0.1，双端非对称）**：图像识别服务，形态对齐 `servers/speech`。**桌面端双通道**
> ——本地通道 = 本机 Ollama 原生 `/api/chat`（host 无推理引擎，不做跨仓新增；`127.0.0.1` 走
> egress 的 `HTTP_DIRECT_CLIENT` 直连），远程通道 = 四家国内 VLM 原生协议（`qwen` DashScope /
> `zhipu` / `doubao` / `hunyuan` 视觉对话）。**移动端仅远程**：`mode` 被服务层强制
> `remote-only`，`local-only` 回 `LocalUnavailableOnMobile`。凭据桌面走 `HostAuth` secret-store、
> 按供应商分键（`vision.remote.key.<provider>`），移动端无 secret 面 → 明文进 storage 但以
> XChaCha20-Poly1305 加密（密钥由前端 `crypto.getRandomValues` 注入，wasm guest 无随机源）。
> 共享纯逻辑核 `servers/vision/rust/core`。设计口径与排障见 `servers/vision/README.md`。

### 命名纪律

- **插件 id = 目录 slug**（`com.wasmnest.<slug>`）：2026-10-25 起唯一历史例外已归一——`bedcode` 由 `com.wasmnest.terminal-session` 改名 `com.wasmnest.bedcode`。仅显示名 / rustLib 名豁免（ADR 0056）。新建应用一律 `com.wasmnest.<slug>`。
- **`rustLibrary` = Cargo 包名的下划线归一化**：cargo 把包名里的 `-` 归一化成 `_` 生成产物。例：Cargo `bedcode-plugin-terminal-session` → 产物 `bedcode_plugin_terminal_session.wasm` → `rustLibrary` 填后者。**填连字符形式会找不到产物**。
- 新增 / 改名应用时同步五处：`plugin.json`、`package.json`、Cargo 包名、`rustLibrary`、i18n 命名空间，外加平台仓 `release-manifest.json`。

### 双端单产物应用（ADR 0050：file-transfer / news）

`apps/file-transfer/{desktop,mobile}` 下**只有前端**，Rust 全在应用级 `apps/file-transfer/rust/`；`apps/news` 同形态（`apps/news/rust/{core,plugin}`）。

- `rust/core/` —— 共享业务核（端口 trait + 纯逻辑，零 SDK 依赖，可 native 单测）
- `rust/plugin/` —— 双端同构 crate，**不属任何一端**；桌面 `desktop/scripts/build.js` 的 `--manifest-path ../rust/plugin/Cargo.toml` 与移动 `package.json` 的 `wasmnest.sharedRustManifest: "../rust/plugin/Cargo.toml"` 都指向它

crate 内引用端侧文件按 `apps/file-transfer/rust/plugin/` 起算（**上溯三级**到应用根）：

```rust
// rust/plugin/src/lib.rs
include_str!("../../../desktop/plugin.json")            // 内嵌桌面侧清单副本
// rust/plugin/src/auth_center.rs
#[plugin_api(manifest = "../../../bedcode/desktop/plugin.json")]   // 对侧清单，宏按 CARGO_MANIFEST_DIR 解析
```

> ⚠ 该 rust 层目录深度历史上变过两次（`desktop/rust` → `rust-plugin` → `rust/plugin`）。**移动这些目录时，上面两处相对路径必须同改**，且必须跑一次 wasm 目标构建才算验证（native `cargo test` 不展开 `#[plugin_api]` 宏）。

---

## 4. 产物流向

```text
apps/<slug>/<end>/ 源码
   │ 前端：desktop = vite 单文件包（全依赖打包，无 externals）
   │       mobile  = SDK vite 插件（vue / vue-i18n / pinia 外置为宿主全局 __WASMNEST_SHARED__）
   │ 后端：desktop（一般应用）= wasm32-wasip3 直出 Component
   │       mobile + file-transfer = wasm32-unknown-unknown + 平台组件化工具
   ▼
平台仓宿主资源（dev 期直接写入，宿主读同一目录）
   desktop: ../wasmnest/wasmnest-desktop/src-tauri/resources/plugins/desktop/<id>/
   mobile : ../wasmnest/wasmnest-mobile/src-tauri/resources/plugins/mobile/<id>/
   ├─ index.js        前端入口（桌面宿主经 useAppMount 动态 import）
   ├─ plugin.json     构建期填充 contributes/permissions，桌面另注入 wasmHash
   ├─ icon.svg
   └─ <rustLibrary>.wasm
```

桌面 app 的 `pnpm run build` 默认写**本仓** `apps/<slug>/desktop/.build/plugins/<appId>/`（CI 打包经 `scripts/ci/build-app.mjs` 的 `--out` staging 收集，`scripts/ci/check-release-purity.mjs` 保证产物里不含宿主痕迹）；平台 `tauri:dev` / `dev-run.js` 需要产物进宿主 resources 时显式 `--out`；已迁移 NSH 的移动 app（含 file-transfer / news）`build` 为自有 `scripts/build.js`（`nsh build` + cargo wasm → 本端 `.build/plugins/<appId>/`），旧移动 app 的 `wasmnest-plugin build` 才走已删除的平台包装脚本。

**发布产物（CI）**：`scripts/ci/build-app.mjs` 在上述构建链之后经 `package-plugins.mjs --skip-build` 打包为
`dist/release/<slug>-<end>-v<version>.zip` + 同名元数据 JSON（详见 `docs/CI.md` §5）。
ai-chatbox 桌面端统一 NSH 构建链（`desktop/App.tsx` + `scripts/build.js`：`nsh build` + Rust wasm32-wasip3）只产出默认 Rust 后端包；`desktop/go/` 历史实验源码保留但不再构建 Go 变体包。

共享 Cargo target 目录 = `<appsRoot>/target/wasm-apps`（`.cargo/config.toml` 的 `build.target-dir`；各 `build.js` 经 `scripts/plugin-wasm-config.mjs` 的 `resolveCargoTargetDir()` 从 `cargo metadata` 取实际 `target_directory`，兼容忽略 `--target-dir` 的受管 cargo，metadata 不可用时回退共享目录）。

---

## 5. 跨仓真源索引

改任何跨仓语义前，去真源读，不要凭本仓推测。**以下路径均已实测存在**。

### 平台仓 `../wasmnest`

| 需求 | 路径 |
| --- | --- |
| 桌面挂载契约（宿主侧真源） | `wasmnest-desktop/src/shell/mount/useAppMount.ts`（`mountApp` + 可选 `mountPreview`）、`wasmnest-desktop/src/shell/mount/AppMountSlot.vue`；预览面装载 = 同目录 `AppPreviewTile.vue`；机制票 `.scratch/2026-10-20-app-preview-contract/spec.md` |
| 桌面应用 → 宿主路由表 | `wasmnest-desktop/src/shell/composables/useShellApps.ts`（`SURFACE_ROUTES`） |
| 移动运行面契约（类型真源） | `wasmnest-mobile/packages/plugin-sdk-mobile/src/types.ts`（`UIRegistry`） |
| 移动宿主注册表 | `wasmnest-mobile/src/shell/registry.ts` |
| manifest 校验 / 生成 / wasmHash | `wasmnest-desktop/packages/plugin-sdk-desktop/bin/{manifest-validate.js,manifest-gen.js,wasm-hash.js}` |
| 宿主运行时版本真源（平台 ↔ 应用） | 平台 `release-manifest.json` 的 `hostRuntime` ↔ 应用仓 `host-runtime.lock.json`（`scripts/ci/sync-host-lock.mjs` 同步；应用侧解析 `scripts/host-runtime.mjs`、下载 `scripts/fetch-host.mjs`）；口径 `wasmnest-apps/.scratch/2026-10-21-host-runtime-distribution/CONTRACT.md` |
| 权限词汇真源 | `wasmnest-desktop/packages/plugin-sdk-desktop/rust/src/permission.rs`（生成物：同 SDK `bin/permission-vocabulary.json`） |
| 跨仓版本 / 发布 | `release-manifest.json`、`scripts/check-release-manifest.mjs` |
| wasip3 工具链 | `scripts/wasip3-toolchain.sh`（`WASIP3_NIGHTLY` 单一事实源） |
| 构建 / dev 编排 | `wasmnest-desktop/scripts/{plugin-build.js,dev-run.js}`、`wasmnest-mobile/scripts/plugin-build.js`；**`plugin-watch.js` 已随 SDK 发布**（`wasmnest-desktop/packages/plugin-sdk-desktop/bin/plugin-watch.js`，应用侧经包名导入） |
| 宿主产物与运行时发布 | `wasmnest-desktop/scripts/package-host.mjs`（`dist-host/` + tar.gz + sha256 + `host-version.json`）、`.github/workflows/host-release.yml`、`scripts/{set-host-version.mjs,update-host-runtime-artifacts.mjs}` |
| SDK 发布物 | `wasmnest-desktop/packages/plugin-sdk-desktop/{bin/plugin-watch.js,tools/componentize/**}`、`scripts/package-sdks.mjs`（含发布内容断言）、`.github/workflows/sdk-publish.yml` |
| L2 通用 runtime crate | `wasmnest-desktop/src-tauri/`（包名 `wasmnest-desktop-runtime`、`[[bin]] wasmnest-desktop`、随包 `shell-dist/`、`run_with(plugins_dir)`）；门禁 `wasmnest-desktop/scripts/{sync-shell-dist.mjs,check-runtime-crate.mjs}` |

### 能力仓 `../wasmnest-lib`

| 需求 | 路径 |
| --- | --- |
| 契约包名与版本真源 | `contracts/wasmnest-plugin-package.rs` |
| 核心 WIT | `wasmnest-wasm-core/wit/core.wit`（各能力域另见 `wit/<domain>.wit`） |
| 跨端互连测试 | `../wasmnest-test/cross-end-tests/` |

### 平台仓锁（读本仓源码的测试；改本仓结构 / 文案前先看）

| 锁 | 钉住什么 |
| --- | --- |
| `wasmnest-desktop/src/__tests__/hostAppBoundaryLock.test.ts` | 宿主零 app 源码 import、零 `__WASMNEST_SHARED__`、零旧贡献面；逐字校验 `APP_ENTRIES` 枚举的桌面 `entry.ts`（`apps/{ai-chatbox,file-transfer,bedcode,lanbitou,news}` + `servers/{auth-center,net-config,monitor,speech,vision,assistant}`）的 `mountApp` 契约，另有 `APP_ENTRIES.length` 硬编码计数断言 —— **新增桌面服务须同时加一行并改计数**，否则该应用不受锁保护；**L5** 预览契约退役锁（宿主源码不得再声明 / 装载 `mountPreview`，多任务卡改用保活实例） |
| `wasmnest-desktop/src/__tests__/shell/appPreviewTile.test.ts` | 多任务预览面行为（缺失 / 成功 / 抛错 / 超时 / 卸载 / 晚到结果 / 不换发令牌 / 装饰层属性） |
| `wasmnest-desktop/src/__tests__/shell/recentsWiring.test.ts` | 多任务接线：app 卡用 `AppPreviewTile`、system 卡保留 glyph、预览不在动作按钮内 |
| `wasmnest-desktop/src/__tests__/i18nDriftLock.test.ts` | 宿主 `src/i18n/host-{zh-CN,en}.ts` ↔ `apps/bedcode/desktop/src/i18n/host-{zh-CN,en}.ts` **逐字一致** |
| `wasmnest-desktop/src/__tests__/tailwindContentCoverage.test.ts` | 宿主 Tailwind content 不得残留 app 路径 |
| 平台仓 `support/appPaths.ts` 派生的移动侧锁 | 经 `WASMNEST_APPS_ROOT` / `appPath(slug, end, ...)` 读本仓源码 |

---

## 6. 常用核对命令

```bash
# 全仓 crate 清单（排除 node_modules / target）
find . -name Cargo.toml -not -path "*/node_modules/*" -not -path "*/target/*" | sort

# 某 app 的脚本能力（不要凭记忆假设存在 dev / test:run）
cat apps/<slug>/<end>/package.json | head -20

# 共享 target-dir 是否生效（应输出 <appsRoot>/target/wasm-apps）
cd apps/<slug>/<end>/rust && cargo metadata --no-deps --format-version 1 | grep target_directory

# crate 内路径引用（file-transfer rust 层移动后必查）
rg -n 'include_str!|plugin_api\(manifest' apps/file-transfer/rust
```

> 本文件若与代码 / 平台仓真源冲突，**以真源为准并回来修正本文件**。
