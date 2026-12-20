# NSH 改造计划：服务层（net-config / vision / speech / assistant）

> 状态：实施中（2026-12-19：M0 / M1 net-config / M2 vision / M3 speech / M4 assistant 已落地并验证；M5 编排命令受运行环境保护策略限制未完整执行，见 `2026-12-19-nsh-services-migration-findings.md`）
> 日期：2026-12-19
> 范围：`servers/` 剩余 4 个服务的桌面端与移动端，共 8 个端点
> 基线：当前工作树（`servers/monitor` 与 `servers/auth-center` 的 NSH 迁移改动尚未提交）
> 参考真源：`servers/monitor/README.md`、`servers/auth-center/README.md`、`shared/nsh-sdk/index.ts`、`docs/FRONTEND.md`、`docs/CODE-MAP.md`、平台仓 `wasmnest-desktop/IMPLEMENTATION.md`、`wasmnest-mobile/IMPLEMENTATION.md`

---

## 0. 结论摘要

- `servers/monitor`（双端）与 `servers/auth-center`（桌面）已完成 NSH TSX 迁移，目录结构、HostBridge 契约、`nsh build` 构建链与 `nsh test` 测试方式已经验证，可直接复用。
- 剩余服务按 **`net-config → vision → speech → assistant`** 顺序推进：先把表单/配置类服务跑通，再处理文件与音频/扫码，最后做包含流式对话、多贡献面的 assistant。
- 服务层之外有三类共性前置必须先处理：
  1. 剩余服务的 Rust SDK 依赖仍是已失效的本地路径，需切到已发布版本 `=0.0.5`；
  2. 宿主原生能力缺口（文件选择/保存、剪贴板、相机扫码、麦克风采集）；
  3. 插件 → UI 事件通道缺口（`assistant` 的流式对话与语音状态依赖它，是 P0）。
- 每个服务收口必须同时满足：行为不回退、`nsh check` + `nsh test` + `pnpm run build` + Rust native 单测通过、旧 Vue/Vite/Tauri 前端链移除、README / DESIGN / CHANGELOG 与 `docs/` 导航更新、验证结果如实记录（宿主窗口视觉验收受本机环境限制时明确写缺口，不冒充通过）。

---

## 1. 现状与基线

### 1.1 已完成部分（迁移范式）

| 服务 | 端 | 当前形态 | 验证基线 |
| --- | --- | --- | --- |
| `servers/monitor` | 桌面 + 移动 | 共享 `shared/` 界面与纯函数层；根 `App.tsx` + `nsh.json` + `theme.json`；Rust 后端保留 | `nsh check` / `nsh test`（桌面 14 项、移动 11 项）+ `pnpm run build` + Rust native 测试 |
| `servers/auth-center` | 桌面 | `shared/` 共享界面与 store；根 `App.tsx` + `nsh.json` + `theme.json`；Rust 后端保留 | `nsh check` / `nsh test`（10 项）+ `pnpm run build` + Rust 145 项 native 测试 |

已固定的迁移约定（后续服务照此执行）：

- 前端入口为根 `App.tsx`（`mount(SharedApp)`），`nsh.json` 声明 `entry: "App.tsx"`、`theme: "theme.json"` 与最小 `capabilities.host` 白名单。
- 产物 `plugin.json` 移除旧 `main`，新增 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`。
- `scripts/build.js` 串联 `nsh build` → cargo `wasm32-wasip3` → 复制 `bundle.js` / `plugin.json` / `icon.svg` / wasm 到 `.build/plugins/<appId>/` → 注入 `wasmHash`；支持 `--out` / `--watch` / `--frontend-only` / `--rust-only`。
- `package.json` 去掉 Vue/Vite/Tauri 依赖，`test:run` 改为 `nsh test`；Rust crate 的 SDK 依赖使用已发布精确版本 `=0.0.5`（桌面 `wasmnest-plugin-api`，移动 `wasmnest-plugin-api-mobile`）。
- 前端只经 `shared/nsh-sdk/index.ts` 的 `HostBridge` 调 `host.call`（`app.invoke` / `app.storage.*` / `host.*` 等），不直连网络或文件；展示只消费语义 token。
- 迁移完成后同步 `README.md`、`DESIGN.md`（设计系统 + 动效清单 + 验证记录）、`CHANGELOG.md`，并在 `docs/CODE-MAP.md` / `docs/FRONTEND.md` 更新服务状态。

### 1.2 剩余服务盘点

前端规模按现有工程非测试 / 测试 TS、TSX、Vue、CSS 源码行数粗略统计，只用于判断相对工作量：

| 服务 | 端 | 命令面 | 前端规模（非测试 / 测试） | 主要交互面 | 主要迁移难点 | 相对规模 / 顺序 |
| --- | --- | --- | --- | --- | --- | --- |
| `net-config` | 桌面 + 移动 | 9 条（relay 配置 / 探测 / WAN 策略） | ≈5.6k / ≈1.6k | relay 导入与部署文本、指纹展示、连通性探测、WAN 访问注册表；移动端另含扫码导入 | 桌面复制/下载依赖 DOM 剪贴板与 Blob；移动扫码依赖相机；页面无事件流 | S / 1 |
| `vision` | 桌面 + 移动 | 桌面 7 条、移动 8 条 | ≈3.5k / ≈0.6k | 模式与供应商配置、通道探测、测试识别、记录 | 选图与 `FileReader` 在前端；识别调用可能超过 `host.call` 默认 30 秒超时 | S–M / 2 |
| `speech` | 桌面 + 移动 | 桌面 14 条、移动 12 条 | ≈6.6k / ≈3.0k | 远端配置、就绪探测、桌面分享二维码、桌面诊断录音（100ms 拉取）、记录；移动端另含扫码导入与页内测试录音 | `qrcode` 画布渲染依赖 DOM；移动测试录音依赖 `getUserMedia` / `AudioContext`；移动扫码依赖相机 | M / 3 |
| `assistant` | 桌面 + 移动 | 桌面 37 条、移动 29 条；`globalEntries` / `globalOverlay` / `settingsPanel` 贡献面 | ≈17.5k / ≈6.4k | 对话与流式回复、会话/记忆/审计、工具确认、供应商设置、悬浮球、设置面板、附件、语音输入、供应商二维码分享/导入 | 插件 → UI 事件通道缺失（`assistant:stream:*` / `voice:state`）；Markdown / `pi-agent-core` / `pi-ai` 在 NSH bundle 的兼容性；贡献面窄白名单；移动语音与扫码 | L / 4 |

补充事实：

- `docs/CODE-MAP.md` 中 speech 的“端”列仍写桌面，但仓库已有 `servers/speech/mobile/`（含 `plugin.json`、`src/`、`rust/`），本次迁移一并校正文档。
- 服务型应用不进入多任务卡片（平台 `docs/frontend.md` 的 `isServiceKind` 口径），旧 `mountPreview` 随 NSH 契约退役后不构成功能缺口，迁移时直接删除旧预览面。
- `servers/monitor` 旧版“提供方自定义监控面板”因宿主缺少装载契约而移除；其余服务没有同类面板需求。

### 1.3 共性技术债（迁移第一步顺带修复）

1. **Rust SDK 路径依赖失效**：`servers/{net-config,speech,vision,assistant}` 的 `Cargo.toml` 指向
   `../../../../../wasmnest/wasmnest-desktop/packages/plugin-sdk-desktop/rust` 或移动对应的
   `.../wasmnest-mobile/packages/plugin-sdk-mobile/rust`，这两个目录在平台仓 NSH 迁移后已不存在。
   统一改为 `wasmnest-plugin-api = { version = "=0.0.5", features = ["wasm"] }` /
   `wasmnest-plugin-api-mobile = { version = "=0.0.5", features = ["wasm"] }`，经 cargo 更新 `Cargo.lock`，
   并跑各 crate native 单测确认 API 兼容。`servers/monitor` 与 `servers/auth-center` 已完成同样修改。
2. **`plugin.json` 缺 NSH UI 声明**：4 个服务全部缺少 `ui`，仍带旧 `main`；按 1.1 约定补齐并移除 `main`。
3. **旧前端依赖链**：4 个服务的 `package.json` 仍依赖 `@binblink/wasmnest-plugin-sdk-desktop` / `-mobile`、Vue、Vite、Vitest，`speech` / `vision` / `assistant` 桌面还依赖 `@tauri-apps/api`；迁移完成后连同 `vite.config.ts`、`vitest.config.ts`、`tailwind.config.js`、`postcss.config.js` 一并删除（共享 `shared/` 纯逻辑所需的构建配置按新形态保留）。
4. **根目录编排已支持 NSH**：`scripts/package-plugins.mjs` 与 `scripts/ci/build-app.mjs` 在存在 `nsh.json` 时走应用自有 `scripts/build.js`、跳过旧 manifest 自动填充；无需再改编排脚本，但每条服务迁移后需实跑确认。

---

## 2. 宿主前置与跨仓依赖

这些能力缺口来自平台仓现状（以 `wasmnest-desktop` / `wasmnest-mobile` 的 `host-core` 与 `IMPLEMENTATION.md` 为准），应用仓不能靠绕过或静默降级解决。按“是否阻塞某服务收口”排序：

| 编号 | 能力 / 缺口 | 现状事实 | 影响服务 | 处理建议 | 阻塞级别 |
| --- | --- | --- | --- | --- | --- |
| H1 | **插件 → UI 事件通道** | NSH 宿主 → 应用的事件只有 `setRoute` / `setActive` / `locale` / `theme` / `overlayState` / `backRequest` 六种 `AppEvent`；kernel 的 `EventSink` 在 NSH 宿主里只写日志，没有推送到 `AppView` 的通路；TSX 已无 `@tauri-apps/api/event` | `assistant`（`assistant:stream:*` 流式分片、`voice:state`） | 平台宿主新增插件事件到 `AppView` 的推送通道：按 `appId` 绑定、闭合 topic 白名单、限流与载荷上限；`shared/nsh-sdk` 增加对应订阅 API；宿主 core 补测试 | **P0**，阻塞 assistant 对话主链路 |
| H2 | **文件选择与读取** | wasm 插件宿主已有 `platform_pick_files` / `fs_stat` / `fs_read`（需 `fs:pick` 权限），`assistant.attach-pick` 已在用；`vision` 目前由前端 `<input type=file>` + `FileReader` 读取 | `vision`（测试选图）、`assistant`（附件已由后端承接） | `vision` 新增后端命令（如 `vision.pick-image`）封装选择 + 大小/类型门禁 + base64 返回，桌面 `plugin.json` 增补 `fs:pick` / `fs:read`；移动端验证 wasm 插件宿主的 SAF 选择器能力 | 阻塞 `vision` 测试图片 |
| H3 | **麦克风采集** | wasm 插件宿主已有音频采集原语（需 `audio:capture`），`speech` 桌面采集命令直接使用该链路，`assistant` 桌面语音命令经语音服务的流式采集链路使用它；移动端 `speech` 测试录音与 `assistant` 语音输入仍在 WebView 内用 `getUserMedia` / `AudioContext` | `speech` 移动、`assistant` 移动 | 优先让移动端后端复用音频采集原语（给 mobile 插件加 `audio:capture` 与采集命令），先验证移动插件宿主的音频引擎是否可用；不可用则显式提示“当前不支持”，不伪造可用 | 阻塞移动端语音测试与语音输入 |
| H4 | **相机扫码** | NSH 宿主没有相机/二维码能力；`shared/qr-scanner/` 是 Vue + DOM 实现（`ScanPanel.vue` + `BarcodeDetector` / `html5-qrcode`），不能直接跑在 TSX | `net-config` 移动、`speech` 移动、`assistant` 移动（供应商扫码导入） | 决策二选一：宿主提供原生扫码能力（闭合 `host.*` 或专用面板）；或第一版保留“文本/链接粘贴导入”可用路径，扫码入口明确标注暂不可用。推荐先保证粘贴路径，宿主扫码能力另立项 | 不阻塞桌面与无头测试；阻塞移动扫码功能验收 |
| H5 | **剪贴板写入 / 文件保存** | 宿主闭合白名单无剪贴板/保存文件函数；TSX 无 `navigator.clipboard` / `Blob` / `<a download>` | `net-config` 桌面（复制部署文本、下载 compose） | 走最小化宿主能力：白名单新增 `host.clipboard.write` 与保存文件能力，或由后端命令实现；未落地前复制/下载必须显性报失败，不能显示成功假象 | 不阻塞主流程；阻塞 net-config 桌面完整功能验收 |
| H6 | **`host.call` 超时控制** | `host.call` 默认 30 秒超时；`shared/nsh-sdk` 的 `appInvoke` 目前不透传 options | `vision` / `speech` 长耗时识别、`assistant` 长任务 | 扩展 `HostBridge.appInvoke(command, args, { timeout })`；长任务优先沿用现有 `jobId` 两段式轮询，单次调用不跨越 30 秒默认档 | 应用仓内小改，M0 完成 |
| H7 | **移动端 Android 嵌套 AppView** | 平台 `wasmnest-mobile/IMPLEMENTATION.md` 记录：Android 后端尚无 Rust 侧嵌套 `NshView` 能力，Linux 预览宿主可挂载；当前仅 `nsh test` 无头与 Linux 预览可验 | 所有移动端服务 | 移动端 UI 先做到 `nsh test` / `nsh check` / 构建全绿，真机验收标记为平台前置阻塞；不要把无头通过写成真机通过 | 阻塞移动端真机验收 |
| H8 | **二维码绘制（桌面分享码）** | `qrcode` 的 `toCanvas` 依赖 DOM canvas；NSH 提供原生 `Canvas` 元素 | `speech` 桌面、`assistant` 桌面 | 用纯 TS 生成二维码矩阵（或仅用 `qrcode.create` 矩阵），在 NSH `Canvas` 上按模块绘制；保留 60 秒销毁与凭据提示，需用真实手机验证可扫 | 应用仓内可解 |
| H9 | **`mountPreview` / 多任务预览退役** | NSH 宿主无旧预览面；服务型应用不产多任务卡 | 全部服务 | 删除旧 `preview/` 与 `mountPreview` 契约，无需补齐 | 无缺口 |
| H10 | **Markdown 与依赖打包** | `assistant` 使用自定义 Markdown 解析与 `@earendil-works/pi-agent-core` / `pi-ai`；NSH TSX 无 DOM、无 Node 内置模块，运行在 QuickJS | `assistant` | M0 先做最小 `nsh build` bundle 探针，确认依赖不触达 Node/DOM API；Markdown 优先走 NSH `TextView` 或纯 AST → 原生文本组件；失败时收敛到可替代的最小渲染器 | 需提前验证 |

---

## 3. 统一迁移范式

### 3.1 目标目录与文件

```text
servers/<slug>/
├─ shared/                     # 双端共享：纯逻辑、store、i18n、ui 层、界面组件
├─ desktop/
│   ├─ App.tsx                 # nsh.json 入口：mount(SharedApp)
│   ├─ nsh.json                # name / id / version / entry / theme / appearance / capabilities.host
│   ├─ theme.json              # 与 monitor/auth-center 同一套语义 token（浅/深色）
│   ├─ plugin.json             # 去掉 main，补 ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }
│   ├─ scripts/build.js        # nsh build → cargo wasm32-wasip3 → 复制产物 → 注入 wasmHash
│   ├─ src/__tests__/          # nsh test 用例与夹具
│   └─ rust/                   # 保留原有后端（仅必要增量）
├─ mobile/                     # 与 desktop 同构（若该服务有移动端）
├─ DESIGN.md                   # 设计系统 + 动效清单 + 验证记录
├─ README.md
└─ CHANGELOG.md
```

- `nsh.json` 的 `capabilities.host` 只列实际用到的名字：主面最少为 `app.invoke`、`app.storage.get/set/delete`（按需）、`app.backResult`、`route`，再加服务所需的 `host.*`（如 `host.plugin_list_loaded`）；贡献面按宿主窄白名单只用 `app.invoke` / `app.storage.*`。
- 每个服务自建 `shared/ui`（Card / Button / Input / Select / Switch / Tabs / Dialog 等按需），只组合 `nsh/base` 语义组件并消费语义 token；不直接使用 `nsh/base` 控件或裸色值。既有 monitor/auth-center 的组件可作为写法参考，但保持各服务独立 `ui` 层。
- `theme.json` 沿用已迁移服务的暖色语义 token（`background` / `card` / `foreground` / `muted-foreground` / `border` / `primary` / `success` / `warning` / `danger` / `info` 等）；展示代码只用 token class，不写 hex / 任意圆角。
- 每个服务动手写界面前先写 `DESIGN.md` 的动效清单；状态变化使用 NSH 原生过渡/状态样式并给 reduced-motion 分支；完成后按 NSH Design Guides 的 Finishing checklist 在明暗两套下核对，无法做真实截图的项写明缺口。

### 3.2 行为与质量红线

- **失败可见**：命令失败、存储损坏、宿主能力缺失必须给出明确错误或禁用原因；禁止静默降级为“未配置”或伪造成功（如复制/下载、探测、录音）。
- **凭据不展示**：API Key / 密钥只显示存在性与可读性状态；分享二维码只在确认后展示且 60 秒销毁。
- **无浏览器 API**：TSX 中不出现 `fetch` / `XMLHttpRequest` / `WebSocket` / `document` / `window` / `navigator` / `localStorage` / `FileReader` / `Blob` / `getUserMedia` / `window.__TAURI__`；全部经 `HostBridge.appInvoke` / `hostCall`。
- **后台暂停**：`bridge.onActiveChange(false)` 时暂停轮询与定时器，`cleanup` 时释放订阅与计时器（monitor 已有先例）。
- **i18n**：保留 zh-CN / en 全量文案与 `{param}` 插值；错误展示统一经 `describeHostError` 转成可读文本，不直接拼接原始 envelope。
- **主题与 locale**：通过 `bridge.onThemeChange` / `onLocaleChange` 跟随宿主，不重建实例。
- **键盘与无障碍**：按钮、输入、对话框、折叠区、标签页用 `nsh/base` 语义组件或 `ui` 层封装，保留焦点环、Esc 关闭、禁用与 busy 状态。

### 3.3 统一验收命令

```sh
# 每个端点
cd servers/<slug>/<end>
nsh check
nsh test
pnpm run build          # 产出 .build/plugins/<appId>/{bundle.js,plugin.json,icon.svg,<rustLibrary>.wasm}

# 后端 native 单测（按各自 manifest 路径）
cargo test --offline --manifest-path <crate>/Cargo.toml

# 仓级编排
node scripts/run-apps.mjs test:run --only=servers/<slug>
node scripts/package-plugins.mjs --list
node scripts/package-plugins.mjs --target desktop --only com.wasmnest.<slug>
node scripts/ci/build-app.mjs --app <slug> --end desktop
```

- 必须实际运行并贴结果；`nsh test` / 无头测试通过不能写成真实窗口视觉验收通过。
- 真实宿主窗口截图按 `dev:host` 所需宿主产物是否可用决定：不可用时在 DESIGN.md / 交付说明记录“未执行真实窗口截图，仅无头验证”，并保留后续补验项。

---

## 4. 分服务实施计划

### 4.1 M1：`net-config`（双端，第一个）

**目标**：桌面 + 移动统一为 NSH TSX，保留 relay 配置导入/保存/清除/探测、部署文本生成、WAN 访问注册表与返回键确认语义；移动端保留 `wasmnest://relay-config/` 分享解析。

**工作项**

1. 把现有 `servers/net-config/shared/` 的 relay 纯逻辑（`relayImport.ts` / `relayDeploy.ts` / `types.ts`）作为共享内核保留，补齐原 `desktop/src/composables` 与 `mobile/src/composables` 的取数逻辑到 `shared/store.ts`（relay / probe / WAN 三组状态，signal 驱动）。
2. 合并桌面 / 移动 i18n（当前移动 i18n 扩展自桌面文案），去掉 `vue-i18n`，统一 `shared/i18n`。
3. 建 `shared/ui`（Card、SectionHeader、Button、Field/Input、Switch、Tag、ErrorNotice、Dialog 等）并按现有视图拆出 `RelaySection`、`DeploySection`、`ImportSection`、`WanPolicySection`；桌面与移动共用主体，按 `bridge.params.platform` 与面板宽度调整布局。
4. 桌面 / 移动各自新增 `App.tsx`、`nsh.json`、`theme.json`、`scripts/build.js`、`src/__tests__/`；删除旧 `entry.ts`、`appContext.ts`、`Vue` 组件、`preview/`、`i18n` 的 Vue 实现与 Vite/Vitest 配置。
5. 后端不改行为；只切换 SDK 依赖到 `=0.0.5` 并更新 `Cargo.lock`。
6. 宿主缺口对接：
   - 桌面复制部署文本、下载 compose：接入 H5 能力；H5 未落地前按钮必须保持显性失败提示（不可静默成功）。
   - 移动扫码导入：H4 未落地时保留原文本导入输入框，扫码入口显式标注暂不可用；分享载荷解析逻辑全部保留并加单测。
7. 测试：迁移原 `relayImport` / `relayDeploy` / `relayProbe` / `wanPolicy` / `relayShare` 单测；新增 `nsh test` 无头界面测试（首次加载取数、导入成功/失败、清除确认取消/确认、返回键消费确认框、WAN 开关失败提示、探测禁用与报错）。

**退出标准**：双端 `nsh check` / `nsh test` / `pnpm run build` 通过；`cargo test --offline` 通过；README / DESIGN / CHANGELOG 与 `docs/CODE-MAP.md`、`docs/FRONTEND.md` 更新；无 Vue/Vite/Tauri 残留。

---

### 4.2 M2：`vision`（双端）

**目标**：桌面 + 移动统一为 NSH TSX，保留模式（auto / local-only / remote-only）、供应商与本地 Ollama 配置、按供应商分键凭据语义、通道探测、测试识别、记录列表；路由规则不变（本地失败不静默回退云端）。

**工作项**

1. 把 `desktop/src/composables/useVisionService.ts`、`mobile/src/composables/useVisionService.ts` 的取数/表单校验并入 `shared/`：`store.ts`（settings / probe / recognize / records）、`form.ts`（补丁构造、clear key、provider 切换）、i18n 合并与 `ui` 层。
2. 选图迁移：新增后端命令 `vision.pick-image`（命名按现有 `vision.*` 风格落地）：
   - wasm 侧调用 `platform_pick_files`（`fs:pick`）+ `fs_stat` / `fs_read`（`fs:read`），校验图片大小（解码后 8 MiB 上限）与 MIME，返回 `{ mime, dataBase64, bytes }` 或稳定错误码；
   - `plugin.json` 增补 `fs:pick`、`fs:read` 权限与命令声明；桌面 native 单测覆盖拒绝路径；移动端验证 `platform_pick_files` 在移动插件宿主的可用性，不可用时界面显性提示。
3. 识别调用保持 `vision.recognize-submit` / `vision.recognize-result` 两段式；TSX 调用通过 H6 的 `timeout` 选项或继续轮询结果，避免超过 30 秒默认超时被截断。
4. 删除旧视图/preview/Vue 依赖，补齐 `App.tsx`、`nsh.json`、`theme.json`、`scripts/build.js`、测试与文档；SDK 依赖切 `=0.0.5`。
5. 测试：表单校验/补丁（清空密钥、切供应商不串密钥）、探测状态、测试识别错误分类、记录加载；`nsh test` 无头断言 `app.invoke` 命令名/参数与界面状态。

**退出标准**：同 M1 的通用退出标准，另需后端选图命令 native 单测通过、`plugin.json` 权限增量有 README 说明。

---

### 4.3 M3：`speech`（双端）

**目标**：桌面 + 移动统一为 NSH TSX，保留远端供应商配置、就绪探测、桌面分享二维码（60 秒销毁）、桌面诊断录音与记录、移动页内测试录音与记录；桌面采集链路继续由 Rust 后端 `speech.capture-*` 驱动。

**工作项**

1. 抽共享：设置表单校验（`settingsForm.ts`）、通道探测、记录列表、分享载荷解析与校验（`speechShare` / `mobile/src/utils/validation.ts` 等纯逻辑）、i18n 合并；建 `shared/ui` 与页面分区。
2. 桌面分享二维码：移除 `qrcode.toCanvas` DOM 依赖，改为纯 TS 矩阵生成 + NSH `Canvas` 绘制（H8）；保留风险确认、60 秒倒计时销毁与失败提示；用真实手机扫码验证不可省略，环境不允许时记为待补验。
3. 桌面诊断录音：TSX 仅调用 `speech.capture-start` / `speech.capture-pull` / `speech.capture-stop` / `speech.capture-abort`，保持 100ms 拉取；在 `setActive(false)` 时暂停、`cleanup` 时中止并释放；错误分类保持原样。
4. 移动页内测试录音：去掉 `getUserMedia` / `AudioContext` / 前端 PCM 封装，改为后端采集链路（H3）：为 mobile Rust 插件评估并接入 `audio:capture` 与 `capture-*` 命令（若宿主移动音频引擎不可用，则显式展示“当前平台不支持页内录音”，保留设置/探测/记录可用）；不静默隐藏错误。
5. 移动扫码导入：同 H4，先保留粘贴导入路径（`wasmnest://speech-remote/v2/...` 解析逻辑可复用），扫码入口明确提示暂不可用；宿主能力就绪后补接。
6. 删除旧 Vue/Vite 依赖与 preview；`plugin.json` 移除 `main` 补 `ui`；SDK 依赖切 `=0.0.5`；移动 `Cargo.toml` 的 `wasmnest-plugin-api-mobile` 同步切换并更新锁。
7. 测试：settingsForm、capture 生命周期（开始/拉取/停止/中止）、错误与 i18n、share 解析、扫码校验、记录加载；`nsh test` 无头界面测试 host 调用序列与清理逻辑。

**退出标准**：同通用标准；桌面采集轮询与移动录音缺口状态在 README / DESIGN 明确记录。

---

### 4.4 M4：`assistant`（双端，最后）

**目标**：在宿主能力到位后迁移桌面 + 移动；保留对话（三家 provider）、流式事件、多会话、记忆、审计、工具确认、供应商与密钥、全局悬浮球、设置面板、附件（桌面）、语音输入、供应商分享/导入与数据管理。

**实施切片（按依赖顺序，每片可独立验证）**

1. **设置与供应商（`surface: settings_panel`）**：`AssistantSettingsPanel` → NSH TSX；provider 增删改/默认、vault 密钥槽、设置读写、导出/清空数据确认；验证 `shared/crypto.ts` 在 NSH 的 `crypto` 模块可用（`ensureEncryptionKey`），不可用时改由后端命令提供随机源；设置面板只允许 `app.invoke` / `app.storage.*`。
2. **会话与流式对话**：**先决条件 H1**。宿主事件通道就绪后，经 `HostBridge` 订阅 `assistant:stream:*` 分片（SSE 解析与三家 mapper 复用 `shared/providers/` 与 `shared/agent/stream-fn.ts`），接入 `assistant.chat-stream` 返回的 `streamEvent`；实现会话列表/切换/新建/改名/归档、流式消息渲染、停止生成、错误与重试。H1 未就绪前不得用假流或静默轮询冒充。
3. **记忆 / 审计 / 工具运行时**：记忆三态管理、审计列表/清空、工具四档风险确认（write 内联确认、danger 二次确认与影响范围）、急停结算；全部命令仍经后端，不改变数据与审计口径。
4. **贡献面**：`globalOverlay` 独立 `AppView`（`surface: overlay`，仅 `app.invoke` / storage，窄白名单）；核对 NSH 宿主悬浮球位置/拖拽行为与旧 `mountOverlay` 的差异（宿主管理球体位置时插件只渲染内容）；设置面板入口与整页互通状态（共享同一存储/命令）。
5. **附件 / 语音 / 分享**：
   - 桌面附件：直接调用既有 `assistant.attach-pick`（后端 `fs:pick` + `fs:read`），TSX 不碰文件选择器；
   - 桌面语音：调用 `assistant.voice.*` 命令，保留轮询兜底，并接入 H1 的 `voice:state` 事件；后端 tick 语义不变；
   - 移动语音：改走与 M3 相同的后端采集路径或宿主麦克风能力（H3）；
   - 桌面供应商二维码：纯 TS 矩阵 + NSH `Canvas`（H8）；移动扫码导入走 H4（先保留粘贴 `wasmnest://assistant-provider/...` 载荷导入路径）；
   - Markdown：优先 NSH `TextView` 或纯 AST → 原生文本组件，保留代码块/列表/表格支持范围并在 DESIGN.md 记录差异；`pi-agent-core` / `pi-ai` 做最小 bundle 冒烟（H10）。
6. 清理：`entry.ts` / `mountApp` / `mountOverlay` / `mountSettings` / Vue 组件 / preview / Vite / Tauri 依赖全部移除；`plugin.json` 保留 `contributes` 与 `contributes.globalEntries/globalOverlay/settingsPanel`，补 `ui`，移除 `main`；SDK 依赖切 `=0.0.5`。
7. 测试：纯逻辑测试从 6k+ 行旧测试迁移到 `shared/__tests__`；`nsh test` 无头覆盖：启动取设置/供应商、发送消息与流式增量（fake host event）、停止生成、工具确认、记忆页操作、设置面板、overlay 面（surface=overlay）下不越权调用 `host.*`/`apps.*`、退出清理。平台宿主事件通道与移动端能力缺口以显式测试夹具或文档标记，不写假实现。

**退出标准**：同通用标准；H1 / H3 / H4 / H7 相关项按实际落地状态逐条写明，未落地项作为已知缺口留在 README 与交付说明中。

---

## 5. 里程碑与顺序

| 里程碑 | 内容 | 前置 | 退出条件 |
| --- | --- | --- | --- |
| M0 基础准备 | `shared/nsh-sdk` 支持 `appInvoke` timeout；确认 H1 ~ H10 的平台 issue/决策；做 3 个最小探针：插件→UI 事件、移动音频采集、assistant `pi-ai`/Markdown bundle；把 4 个服务 SDK 依赖切到 `=0.0.5` | 当前工作树基线确认 | 探针结论落文档；SDK 依赖与 native 单测通过；host 能力清单有明确 owner/时间点 |
| M1 `net-config` 双端 | 第 4.1 节 | M0（H5/H4 决策可并行） | 双端 check/test/build + cargo test + 文档 |
| M2 `vision` 双端 | 第 4.2 节 | M0（H6）、H2 后端选图命令 | 双端 check/test/build + 选图命令测试 + 文档 |
| M3 `speech` 双端 | 第 4.3 节 | M1 模式、H3 移动音频决策、H8 QR 绘制 | 双端 check/test/build + capture 生命周期测试 + 文档 |
| M4 `assistant` 双端 | 第 4.4 节 | **H1 事件通道**、M3 语音/QR 方案、H7 真机验收计划 | 双端 check/test/build + 流式对话无头用例 + 贡献面测试 + 文档 |
| M5 收口 | 全服务回归 + 打包链路验证（`package-plugins.mjs` / `ci/build-app.mjs`）+ `docs/CODE-MAP.md` / `docs/FRONTEND.md` / 验证模板更新；应用层（`apps/*`）另起计划 | M1–M4 | 全部服务端点自动化绿；无旧前端依赖；已知缺口清单完备 |

> 相对规模 / 建议优先级：M1 S → M2 S–M → M3 M → M4 L。M0 的 H1 是 assistant 的关键路径，应尽早向平台仓提出并并行推进；其余服务不等待 H1。

---

## 6. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 宿主能力（事件 / 相机 / 剪贴板 / 移动音频 / Android AppView）未按期落地 | assistant 对话、移动扫码/语音、移动真机验收被阻塞 | 把缺口前置到 M0 列清单，和平台仓确认接口；先完成不依赖它的服务与桌面端；未落地项在界面显性提示，保留粘贴/文本等可用路径，不静默降级 |
| H1 事件通道安全边界设计不当 | 跨应用事件泄漏、流量过大或绕过权限门 | 要求按 `appId` 绑定、闭合 topic 白名单、载荷大小/频率上限、只在声明 capabilities 内订阅；`shared/nsh-sdk` 只暴露类型化订阅；宿主 core 增加拒绝路径测试 |
| QuickJS / bundle 不兼容（`pi-agent-core`、`pi-ai`、Markdown、二维码库） | assistant / speech 编译或运行失败 | M0 最小 bundle 探针；禁止 Node 内置模块与 DOM 依赖；必要时用纯 TS 替代或迁移到后端命令；不在迁移中引入新运行时依赖 |
| 功能回退（表单校验、错误分类、轮询清理、密钥不回显） | 用户可见行为劣化或隐私风险 | 旧测试逐项迁移；`nsh test` 断言命令名/参数/错误态；DESIGN.md 写动效与状态清单；明暗两套与 reduced motion 核对；真实宿主截图或明确缺口 |
| 迁移期文档/编排漂移 | 构建或发布链路断裂 | 每完成一个服务同步 README / DESIGN / CHANGELOG / docs 表；跑 `package-plugins.mjs --list` 与 `ci/build-app.mjs` 验证；`nsh.json` 存在时编排已走新路径 |
| 当前工作树已有未提交的 monitor/auth-center 迁移改动 | 误覆盖或互相污染 | 明确以现有工作树为基线；后续改造只动 `servers/{net-config,vision,speech,assistant}` 与必要的 `shared/nsh-sdk`、文档；提交前统一评审当前改动 |

---

## 7. 待确认决策（含推荐默认）

1. **宿主原生能力落点**：文件选择/读取与麦克风采集优先走 wasm 后端命令（复用既有 `fs:pick` / `audio:capture` 权限门）；剪贴板写入、文件保存、相机扫码需要新增宿主能力。推荐先按此拆分并向平台仓登记缺口；未就绪时保持显性失败或文本粘贴路径。
2. **移动端扫码第一版策略**：在宿主无相机/扫码能力时，`net-config`、`speech`、`assistant` 移动端是否接受“粘贴导入 + 扫码暂不可用”（推荐），还是等宿主扫码能力落地后再交付移动端。
3. **assistant 流式事件协议**：由平台宿主提供插件→UI 事件推送（推荐，保持既有 `assistant:stream:*` 语义），还是改成应用侧轮询拉取分片（会改变现有 stream-fn 结构）。推荐前者，并在 M0 与平台仓确认接口形状。
4. **移动端真机验收节奏**：在 Android 嵌套 `AppView` 落地前，移动端端点以 `nsh test` / `nsh check` / 构建 + Linux 预览验证收口，真机验收列为平台前置（推荐）；不把无头结果当作真机通过。

---

## 8. 本计划批准后的立即行动

1. **M0**：在 `shared/nsh-sdk` 增加 `appInvoke(..., { timeout })`；整理 H1 ~ H10 平台缺口清单；跑事件通道、移动音频、assistant bundle 三个探针；将 4 个服务的 Rust SDK 依赖切到 `=0.0.5` 并跑 native 测试。
2. **M1**：从 `servers/net-config` 开始按第 4.1 节实施（双端），以它验证表单类服务的 NSH 形态、主题 token、i18n 与 `nsh test` 写法，形成后续服务的模板。
3. 每完成一个服务，更新 `docs/CODE-MAP.md` 与 `docs/FRONTEND.md` 的服务状态表，并在 `CHANGELOG.md` 的 `[Unreleased]` 记录迁移内容与已知缺口。
