# wasmnest-apps


WasmNest 的桌面与 Android 宿主只提供机制与安全闸门；会话、终端、文件传输、AI、Agent 管理等产品能力全部住在这里，以 **wasm 应用** 的形式独立构建，再由宿主按权限装载。产品应用（`apps/`）与服务型 wasm（`servers/`：认证中心、运行监控、远程服务等内部业务）同构共存于本仓，由同一套工程枚举与构建编排覆盖。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[![Rust](https://img.shields.io/badge/Rust-stable-DEA584?logo=rust&logoColor=white)](https://www.rust-lang.org)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-Component-654FF0?logo=webassembly&logoColor=white)](https://component-model.bytecodealliance.org)

简体中文 | [English](README_en.md)

## 特性亮点

- **wasm 应用模型**：业务语义全部住进 wasm 应用，宿主只提供机制与权限闸门，按权限按需装载，应用与宿主之间**零源码 import**。
- **桌面 + 移动双端同构**：产品应用与服务型 wasm 共用一套工程结构，一套构建编排覆盖 `apps/` 与 `servers/`。
- **逐工程独立版本与发布**：推 tag `<slug>-v<X.Y.Z>` 即触发该工程的 CI 构建与发布；各工程独立版本、独立发布，互不阻塞（工程零 npm 依赖，工具链为 `just` + Biome）。

- **跨仓边界清晰**：WIT / ABI 真源在能力仓与平台仓，本仓只依赖平台 SDK 生成物，契约改动不在本仓进行。

## 应用一览（apps/）

| 应用（目录） | 插件 id | 端 | 能力 |
| --- | --- | --- | --- |
| [BedCode](apps/bedcode/README.md)（`bedcode`） | `com.wasmnest.bedcode` | 桌面 + 移动 | 桌面为终端会话中心（配对 / 信任、会话编排、任务队列与 Agent 集成），移动为远程终端控制端 |
| [AI Chatbox](apps/ai-chatbox/README.md)（`ai-chatbox`） | `com.wasmnest.ai-chatbox` | 桌面 + 移动 | 多供应商 AI 对话：流式输出、多会话管理、JSONL 对话日志 |
| [File Transfer](apps/file-transfer/README.md)（`file-transfer`） | `com.wasmnest.file-transfer` | 桌面 + 移动 | 内网对端发现、双向文件传输、断点续传与共享目录；双端单 Rust 产物 |
| [Lanbitou](apps/lanbitou/CHANGELOG.md)（`lanbitou`） | `com.wasmnest.lanbitou` | 桌面 | 烂笔头：轻量级 Markdown 记事本，纯文本编辑 + 实时预览、自动保存、归档与剪贴板集成 |

> 插件 id 与目录 slug 同名（`com.wasmnest.<slug>`）：`bedcode` 目录对应 `com.wasmnest.bedcode`（2026-10-25 由历史 id `com.wasmnest.terminal-session` 改名归一）。新建应用一律使用 `com.wasmnest.<slug>`。

## 服务一览（servers/）

服务型 wasm：为产品应用提供共享的基础能力，装配角色为 L1 基础服务 / L2 内部业务（`plugin.json` 的 `type: internal-business`），工程结构与应用完全同构。

| 服务（目录） | 插件 id | 端 | 能力 |
| --- | --- | --- | --- |
| [Auth Center](servers/auth-center/CHANGELOG.md)（`auth-center`） | `com.wasmnest.auth-center` | 桌面 | 认证中心：本机入站连接的唯一裁决者（fail-closed），配对码 / QR / 信任 / 首连确认 / 认证策略 / 生物凭证 + 认证记录库 + 互调 api 面，供 BedCode、file-transfer 等消费方经互调取用 |
| [Monitor](servers/monitor/CHANGELOG.md)（`monitor`） | `com.wasmnest.monitor` | 桌面 + 移动 | 运行监控：只读查看全部已加载 wasm 应用的运行时指标（内存 / 调用 / 燃料 / Trap / 授权 / 背压）+ 平台总览与阈值预警 |
| [Net Config](servers/net-config/CHANGELOG.md)（`net-config`，显示名「远程服务」） | `com.wasmnest.net-config` | 桌面 + 移动 | 远程服务：本机远程能力配置的唯一入口，当前支持内网穿透（中继地址导入 / 远程访问注册表 / 部署文本生成与地址校验 / 只读探测），双端共享同一配置中心；后续扩展云端服务接入与本地调用 |
| [Speech](docs/design/speech-service.md)（`speech`） | `com.wasmnest.speech` | 桌面 | 语音识别服务：互调 API 只接收音频字节；桌面端已取消本机识别与模型安装，识别全部走远端——OpenAI 兼容 multipart（经 host-http `bodyBase64`）与讯飞实时转写 RTASR（wss 流式）；诊断录音仅限服务页，记录元数据自持 |
| [Vision](servers/vision/README.md)（`vision`，显示名「图像识别」） | `com.wasmnest.vision` | 桌面 + 移动 | 图像识别服务：互调 API 只接收图片字节；**桌面双通道**——本地走本机 Ollama 原生 `/api/chat`，远端走四家国内 VLM 原生协议（通义千问 VL / 智谱 GLM 视觉 / 豆包视觉 / 混元视觉），本地失败绝不回退云端；**移动仅远程**（无本地推理，`local-only` 直接拒绝）；凭据按供应商分键，桌面落 secret-store、移动加密落 storage |

## 工作原理

### wasm 应用模型



### 双端应用形态

双端前端形态不同，不能互相套用（`servers/` 工程同样遵循）：

| | 桌面 | 移动 |
| --- | --- | --- |
| 入口 | 根 `App.tsx` + `nsh.json`（`nsh-ui/1`） | 根 `App.tsx` + `nsh.json`（`nsh-ui/1`） |
| 共享层 | `shared/`（TSX 界面 / signal store / 纯逻辑 / i18n / 自有 ui 层） | 同桌面（同一份 `shared/`） |
| 构建 | `nsh build` + cargo wasm，产物 `bundle.js` | `nsh build` + cargo wasm，产物 `bundle.js` |
| 宿主关系 | 宿主按 NSH `AppView` 装载 | 宿主按 NSH `AppView` 装载 |
| 预览 | `node scripts/dev-host.js`（真实宿主） | `node scripts/build.js --watch`（watch 构建）+ 宿主/模拟器 |
| Rust | 一般为 `wasm32-wasip3` 直出 Component | `wasm32-unknown-unknown` + 平台组件化工具 |

**File Transfer 是双端单产物**：`apps/file-transfer/{desktop,mobile}` 只有前端，Rust 全部在应用级 `apps/file-transfer/rust/`：

- `rust/core/`：共享业务核（端口 trait + 纯逻辑，零 SDK 依赖，可 native 单测）。
- `rust/plugin/`：双端同构 crate，不属任何一端；桌面与移动构建都指向它。

### 仓库布局

| 目录 / 文件 | 职责 |
| --- | --- |
| `apps/<slug>/{desktop,mobile}` | 产品应用工程：NSH TSX 界面 + `shared/` + `plugin.json` + WASM 后端 `rust/` |
| `servers/<slug>/{desktop,mobile}` | 服务型 wasm 工程（L1 基础服务 / L2 内部业务），结构与应用同构 |
| `apps/file-transfer/rust/{core,plugin}` | File Transfer 共享业务核与双端同构 crate（双端单产物的例外） |
| `scripts/` | 构建编排、发布与 CI 装配；工程枚举唯一真源为 `scripts/lib/projects.mjs` |
| `docs/` | CODE-MAP / FRONTEND / BACKEND / CI / ADR / agents / design 等文档 |
| `.github/workflows/` | CI：`ci.yml` + app-build / app-release / app-build-reusable |

**应用工程零 npm 依赖**：每个工程只保留 `package.json` scripts 入口（执行 `nsh` / `node scripts/build.js` / `cargo`）。仓根工具链 = `just` + Biome（Rust 原生，无 npm 包管理器、无 lock 文件）；清单 / wasm 摘要 / 组件化工具收口在 `scripts/lib/sdk-bin/` 与 `scripts/tools/componentize/`。工程枚举的唯一真源是 `scripts/lib/projects.mjs`——**新增应用或服务无需改任何脚本**。

## 快速开始

### 前置条件

- 四仓按 sibling 布局摆放；本仓默认从 `../wasmnest` 读取平台路径。WIT 契约真源在 `../wasmnest-lib`，应用 Rust 后端依赖 crates.io 的 `wasmnest-plugin-api`。
- Node.js ≥ 22（只跑 `scripts/*.mjs` 编排脚本）、`just`、Biome `2.6.x`（Rust 原生工具链，零 npm 依赖）。
- NSH CLI `0.9.x`（`nsh check` / `nsh test` / `nsh build`；CI 用 `native-shell/setup-nsh@v1` 安装）。
- Rust stable + `wasm32-wasip3` / `wasm32-unknown-unknown` 目标；`sccache` 必需（`.cargo/config.toml` 强制 `rustc-wrapper`）。
- 桌面真实运行需要平台仓桌面宿主。

### 安装 git hooks

```bash
just install-hooks
```

应用工程没有 npm 依赖，不需要安装任何 Node 包。

### 运行测试与构建

```bash
# 全仓逐工程串行（apps + servers）
just check                   # 逐工程 nsh check 类型检查
just test-run
just build
just lint
just test-scripts            # scripts/ 自身单测（node --test）
just test-host               # NSH 真实宿主内集成测试（Xvfb + 平台仓宿主 + 各 desktop 产物）

# 单个工程（以 BedCode 桌面为例）
cd apps/bedcode/desktop
nsh check
nsh test
node scripts/build.js
```

桌面与移动工程的 `build` 默认都写各自工程的 `.build/plugins/<appId>/`（`nsh build` + cargo wasm）；需要写平台宿主 resources 时用 `--out` 显式指定。

### 在真实宿主中调试

> 以下命令从应用仓根开始执行。

```bash
# 平台仓：构建可分发的宿主产物（不含平台源码依赖）
cd ../wasmnest/wasmnest-desktop
nsh package --target linux

# 应用仓：用真实宿主加载本工程产物（所有桌面工程均有 dev-host）
cd ../../wasmnest-apps/apps/bedcode/desktop
node scripts/dev-host.js --host <宿主产物目录>
```

其它桌面工程需要真实宿主时，同样在各自工程内跑 `node scripts/dev-host.js --host <宿主产物目录>`。移动工程可先用 `node scripts/build.js --watch`（watch 构建）+ 宿主 / 模拟器。

## 常用命令

### 应用仓根

| 命令 | 说明 |
| --- | --- |
| `just test-run` | 逐工程串行跑 `test:run`（apps + servers；缺脚本打印 skip，不静默略过） |
| `just build` | 逐工程串行构建 |
| `just check` | 逐工程串行跑 `nsh check`（TypeScript 类型检查） |
| `just test-scripts` | `scripts/` 自身单测（node --test） |
| `just test-host` | 真实宿主集成测试（Xvfb 起平台仓 NSH 桌面宿主，逐 app 打开/渲染/激活/交互验证；见 `docs/integration-testing.md`） |
| `just lint` | Biome 静态检查 + 前端资源访问红线（0 error 口径） |
| `just format` | Biome 写回 `apps/**`、`servers/**` 前端源码与仓根 `shared/`（含 `.tsx`） |
| `just install-hooks` | 安装 git hooks（`core.hooksPath` → `.githooks`） |
| `node scripts/run-apps.mjs <script> [--only=<group>/<slug>[/<end>]]` | 对全部工程跑一条脚本，可按工程 / 端过滤（CI 矩阵同款入口） |
| `node scripts/package-plugins.mjs --list` | 打印解析后的插件清单 |
| `node scripts/package-plugins.mjs --target <desktop\|mobile\|all> [--plugin <id>]` | 构建、收集产物并按插件打 zip |

### 单个工程

| 命令 | 说明 | 例外 |
| --- | --- | --- |
| `nsh test` | 该工程的单测 | — |
| `nsh check` | 该工程的类型检查 | — |
| `node scripts/build.js` | 构建（`nsh build` + cargo wasm） | — |
| `node scripts/build.js --frontend-only` / `--rust-only` | 桌面分段构建 | 移动端无分段脚本 |
| `node scripts/build.js --watch` | watch 构建 | `bedcode/desktop` 无 `dev` |
| `node scripts/dev-host.js` | 工程内起真实桌面宿主 | 所有桌面工程均有 |
| `cargo test --manifest-path rust/Cargo.toml` | 该工程的 Rust 单测（native） | `file-transfer` 改跑 `rust/core` / `rust/plugin` 的 manifest |

> `test:run` = `nsh test`（无头一次性执行，不 watch）；工程不再提供重复的 `test` 脚本。

## 跨仓边界

- 应用只依赖 crates.io 的 `wasmnest-plugin-api` / `wasmnest-plugin-api-mobile`（精确版本），**零 npm 依赖、零宿主源码 import**；宿主前端同样不 import 应用源码，只在运行时装载产物。
- WIT / ABI 真源不在本仓：核心 WIT 在能力仓，端组合与 SDK 生成物在平台仓。改契约不在本仓进行。
- 应用自己的业务真源（私有库 / KV / 登记表）由应用自持，不推给宿主内核。
- 前端不得直连网络 / 文件 / 导航原语；资源访问一律经 SDK 与宿主权限闸门。
- 新增 / 改名 / 停用应用或服务时，除本仓提交外还必须同步平台仓的注册表、路由表、锁清单与 `release-manifest.json`（`servers/` 工程的条目带 `group: 'servers'`；完整清单见 [`AGENTS.md`](AGENTS.md) §6）。
- 平台仓有锁读取本仓源码：NSH 化后的结构与样式锁以平台仓当前测试为准；**新增 / 改名 / 停用桌面服务时**须同步平台仓注册表、路由表与 `release-manifest.json`，否则装配红。

## 文档

| 需求 | 入口 |
| --- | --- |
| 裁决口径、硬约束、命令与验证清单 | [`AGENTS.md`](AGENTS.md) |
| 结构 / 工程清单 / 产物流向 | [`docs/CODE-MAP.md`](docs/CODE-MAP.md) |
| 前端规范（双端 / 挂载契约 / 预览 / i18n） | [`docs/FRONTEND.md`](docs/FRONTEND.md) |
| Rust 后端规范（crate / 命令面 / 权限 / 构建） | [`docs/BACKEND.md`](docs/BACKEND.md) |
| 测试规范（分层 / 无头 / 真实宿主集成 / 跨端 / 当前阻塞） | [`docs/integration-testing.md`](docs/integration-testing.md) |
| CI（构建、按工程独立发布、tag 纪律） | [`docs/CI.md`](docs/CI.md) |
| 决策记录（ADR） | [`docs/adr/`](docs/adr/) |
| Agent 协作约定（领域 / issue / triage） | [`docs/agents/`](docs/agents/) |
| 设计文档（NAT 穿透等） | [`docs/design/`](docs/design/) |
| 中继服务器构建教程（内网穿透） | [`docs/design/nat-traversal/build-relay-server.md`](docs/design/nat-traversal/build-relay-server.md) |
| 领域词汇 | [`GLOSSARY.md`](GLOSSARY.md) |
| 平台仓（宿主 / SDK / release-manifest） | [github.com/7ZAI/wasmnest](https://github.com/7ZAI/wasmnest) |
| 能力仓（引擎 / WIT 真源） | [github.com/7ZAI/wasmnest-lib](https://github.com/7ZAI/wasmnest-lib) |
| 跨端真实互连测试 | [github.com/7ZAI/wasmnest-test](https://github.com/7ZAI/wasmnest-test) |
| 四仓通用规范（git / 注释 / 测试 / 版本 / issue） | 平台仓 `docs/public/` |

## 开发与贡献

1. 先读 [`AGENTS.md`](AGENTS.md) 与平台仓 [`docs/public/`](https://github.com/7ZAI/wasmnest/tree/main/docs/public)；业务语义留在应用，别推给宿主。
2. 小步提交，commit scope 使用工程 slug；只提交源码，不提交产物。
3. 改前端跑该工程 `test:run`（`nsh test`），改 Rust 跑该 crate `cargo test`；涉及宏 / 互调 / 构建目标的改动必须补跑 wasm 目标构建；改动交互面另需在真实宿主（`node scripts/dev-host.js`）目验。
4. CI 为 GitHub Actions（`.github/workflows/`，说明见 [`docs/CI.md`](docs/CI.md)）：验证 = 本地命令实跑 + 平台仓侧锁 + CI 绿，三者不互相替代；交付时说明「跑了什么 / 没跑什么 / 风险」。
5. 跨会话任务以 [GitHub Issues](https://github.com/7ZAI/wasmnest-apps/issues) 为真源。

## 项目状态

研发起步期，版本线 `0.0.1`。**每个工程独立版本、独立发布**：推 tag `<slug>-v<X.Y.Z>` 触发该工程的 CI 构建与发布（版本纪律见 [`docs/CI.md`](docs/CI.md) §2）；整仓 tag `apps-vX.Y.Z` 是平台仓 `release-manifest.json` 装配应用仓的口径。未打 tag 的本地改动不会进入发布装配。

## 许可证

[MIT](LICENSE) © 2026 7ZAI
