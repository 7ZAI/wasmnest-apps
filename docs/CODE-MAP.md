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
| 应用 → 平台（仅 CI / 平台集成脚本） | `scripts/platform-paths.mjs`（平台仓根定位） | `WASMNEST_PLATFORM_ROOT` |
| 应用 → 宿主运行时 | `scripts/host-runtime.mjs`（解析：显式 → 本机宿主产物 → 缓存）、`scripts/fetch-host.mjs`（下载 + sha256 校验 + 解包）、`host-runtime.lock.json`（版本真源镜像） | `WASMNEST_HOST_BIN` / `WASMNEST_HOST_APP` / `WASMNEST_HOST_VERSION` / `WASMNEST_HOST_CACHE` / `WASMNEST_HOST_PREFER` / `WASMNEST_HOST_BASE_URL` |
| 平台 → 应用 | `../wasmnest/scripts/app-paths.mjs`（读本仓源码；`app-script.mjs` 转发单 app 脚本） | `WASMNEST_APPS_ROOT` |

两个 resolver 都 fail-visible：目录缺失**抛错**，不返回可能无效的路径。

---

## 2. 仓内结构（实测）

```text
wasmnest-apps/
├─ apps/<slug>/desktop/            桌面端 NSH 应用工程
│   ├─ plugin.json                 应用清单（id / platform / pluginType / rustLibrary / permissions / contributes）
│   ├─ App.tsx + nsh.json + theme.json   NSH 入口 / 宿主能力白名单 / 语义 token
│   ├─ ../shared/                  NSH 共享界面 / signal store / 纯逻辑 / i18n / 自有 ui 层
│   ├─ src/__tests__/              `nsh test` 用例
│   ├─ rust/                       WASM 后端（file-transfer 例外：无本端 rust；Go 路线 app 另有 go/，见 BACKEND.md §9）
│   ├─ scripts/build.js            nsh build → cargo wasm32-wasip3 → 复制产物 → injectWasmHash
│   ├─ package.json                ← 仅 scripts 入口（零 npm 依赖）
│   └─ icon.svg
├─ apps/<slug>/mobile/             移动端 NSH 应用工程（与桌面同构）
│   ├─ plugin.json
│   ├─ App.tsx + nsh.json + theme.json
│   ├─ rust/ 或 wasmnest.sharedRustManifest（file-transfer）
│   └─ scripts/build.js
├─ servers/<slug>/{desktop,mobile}/  服务型 wasm（L1 基础服务 / L2 内部业务；结构与应用**完全一致**）
├─ shared/nsh-sdk/                 仓级 NSH HostBridge SDK（各应用共享）
├─ apps/file-transfer/rust/
│   ├─ core/                       双端共享业务核（端口 trait + 纯逻辑，**不依赖任何 SDK**）
│   └─ plugin/                     双端同构 wasm 产物源（宿主适配 + 命令面；不属于任何一端）
├─ scripts/
│   ├─ lib/projects.mjs            **唯一工程枚举点**：<group>/<slug>/<end>（group ∈ apps / servers）
│   ├─ run-apps.mjs                仓编排：逐工程串行跑同一条 package.json 脚本

│   ├─ platform-paths.mjs          应用 → 平台 resolver
│   ├─ plugin-wasm-config.mjs      桌面 wasip3 target / pinned nightly / 共享 target-dir
│   ├─ package-plugins.mjs         两端口构建 + 按插件打 zip（发布用）
│   ├─ lib/sdk-bin/bin/            随仓 v4 工具：manifest-gen / manifest-validate / wasm-hash / 权限词汇
│   ├─ tools/componentize/         随仓组件化工具（core module → Component + --list-packages）

│   └─ ci/                         CI / 按 app 发布脚本（见 docs/CI.md）
│       ├─ app-info.mjs            解析 app 的端 / 插件 id / 版本（双端版本不一致即失败）
│       ├─ build-app.mjs           单 app 单端构建 + 打包到 dist/release
│       ├─ set-app-version.mjs     发布时写版本（plugin.json + package.json，全端同版本）
│       └─ fetch-cross-repo.mjs    按 R1 布局检出平台仓 / 能力仓（只新建，不覆盖）

├─ .github/workflows/
│   ├─ ci.yml                      PR / push：Biome + 各 app 单测
│   ├─ app-build-reusable.yml      可复用：单 app 单端装配 → 构建 → 打包 → 上传 artifact
│   ├─ app-build.yml               手动：按 app 触发构建（可勾选发布 tag + Release）
│   └─ app-release.yml             推 tag `<slug>-v<X.Y.Z>`：该 app 全端构建 + Release
├─ .cargo/config.toml              共享 target-dir（target/wasm-apps）+ jobs=4 + sccache
├─ .githooks/pre-commit            暂存前端文件 Biome 检查（error 阻断）+ 死链锁
├─ biome.json                      Biome 配置（格式化 + lint）
├─ scripts/biome/resource-access.grit  前端资源访问红线（GritQL，双端共用一份）
├─ justfile                        根命令入口（just + Biome，零 npm 依赖）
└─ docs/                           CODE-MAP.md / FRONTEND.md / BACKEND.md / CI.md / adr / agents / design
```

bedcode 桌面 Rust 后端按三层组织：`src/entry/`（宿主入口与适配：命令面 / 互调契约 / 分派 / 生命周期 / HTTP）、`src/domains/`（按产品功能划分的业务域）、`src/infra/`（锁 / schema / 定时回调）；`lib.rs` 保留顶层同名 re-export，历史 `crate::<name>` 路径继续可用。

**应用工程零 npm 依赖**：`package.json` 只保留 scripts 入口（`nsh check/test/build`、`node scripts/build.js` 等）。仓根工具链 = `just` + Biome（Rust 原生，无 npm 包管理器与 lock 文件；根 `package.json` 仅保留仓库元数据）；清单 / wasm 摘要 / 组件化工具已收口在 `scripts/lib/sdk-bin/` 与 `scripts/tools/componentize/`。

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
> **Rust 依赖 = crates.io 发布物**：`wasmnest-plugin-api` / `wasmnest-plugin-api-mobile` 精确版本
> （当前 `=0.0.5`），`Cargo.lock` 带 `source` + `checksum`；`path` / `[patch]` 不得提交。
> 应用前端零 npm 依赖；清单 / wasm 摘要工具随仓收口（`scripts/lib/sdk-bin/bin/`），
> 组件化工具随仓收口（`scripts/tools/componentize/`）。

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
   │ 前端：nsh build → bundle.js（TSX 单文件产物）
   │ 后端：desktop（一般应用）= wasm32-wasip3 直出 Component
   │       mobile + file-transfer = wasm32-unknown-unknown + 平台组件化工具
   ▼
本仓产物 apps/<slug>/<end>/.build/plugins/<appId>/
   ├─ bundle.js       前端入口（宿主按 NSH AppView 装载）
   ├─ plugin.json     构建期填充 contributes/permissions，并注入 wasmHash
   ├─ icon.svg
   └─ <rustLibrary>.wasm
```

桌面与移动 app 的 `node scripts/build.js` 都默认写各自工程的 `.build/plugins/<appId>/`（CI 打包经 `scripts/ci/build-app.mjs` 的 `--out` staging 收集，`scripts/ci/check-release-purity.mjs` 保证产物里不含宿主痕迹）；需要写平台宿主 resources 时显式 `--out`。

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
| NSH 宿主契约（宿主侧真源） | 平台仓 `wasmnest-desktop/IMPLEMENTATION.md`、`wasmnest-mobile/IMPLEMENTATION.md`，以及 `nsh-ui/1` 契约（`nsh.json` / `HostBridge`） |
| 桌面应用 → 宿主路由表 | 以平台仓当前 NSH 注册表实现为准（应用侧不自建路由表） |
| manifest 校验 / 生成 / wasmHash | 本仓 `scripts/lib/sdk-bin/bin/{manifest-validate.js,manifest-gen.js,wasm-hash.js}`（随仓收口） |
| 宿主运行时版本真源（平台 ↔ 应用） | 平台 `release-manifest.json` 的 `hostRuntime` ↔ 应用仓 `host-runtime.lock.json`（`scripts/ci/sync-host-lock.mjs` 同步；应用侧解析 `scripts/host-runtime.mjs`、下载 `scripts/fetch-host.mjs`）；口径 `wasmnest-apps/.scratch/2026-10-21-host-runtime-distribution/CONTRACT.md` |
| 权限词汇真源 | 本仓 `scripts/lib/sdk-bin/bin/permission-vocabulary.json`（真源：能力仓权限 Rust 源码） |
| 跨仓版本 / 发布 | `release-manifest.json`、`scripts/check-release-manifest.mjs` |
| wasip3 工具链 | `scripts/wasip3-toolchain.sh`（`WASIP3_NIGHTLY` 单一事实源） |
| 构建 / dev 编排 | 平台仓 NSH 宿主构建与 dev 编排（见平台仓 `docs/frontend.md`、`wasmnest-desktop/IMPLEMENTATION.md`、`wasmnest-mobile/IMPLEMENTATION.md`） |
| 宿主产物与运行时发布 | 平台仓 `wasmnest-desktop` 的 NSH 打包（`nsh package --target linux`）与 `release-manifest.json` 的 `hostRuntime`；应用侧以 `host-runtime.lock.json` 钉版本、`scripts/host-runtime.mjs` / `scripts/fetch-host.mjs` 解析 |
| SDK 发布物 | Rust 插件 API 发布 crates.io（`wasmnest-plugin-api` / `wasmnest-plugin-api-mobile`）；构建工具已随仓收口在 `scripts/lib/sdk-bin/bin/` 与 `scripts/tools/componentize/` |


### 能力仓 `../wasmnest-lib`

| 需求 | 路径 |
| --- | --- |
| 契约包名与版本真源 | `contracts/wasmnest-plugin-package.rs` |
| 核心 WIT | `wasmnest-wasm-core/wit/core.wit`（各能力域另见 `wit/<domain>.wit`） |
| 跨端互连测试 | `../wasmnest-test/cross-end-tests/` |

### 平台仓锁（读本仓源码的测试；改本仓结构 / 文案前先看）

NSH 化后平台仓的结构 / 样式锁以平台仓当前测试为准（`wasmnest-desktop` / `wasmnest-mobile` 的 `__tests__`）。**新增 / 改名 / 停用桌面服务时**须同步平台仓注册表、路由表与 `release-manifest.json`，否则装配红；本仓不复制锁清单。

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
