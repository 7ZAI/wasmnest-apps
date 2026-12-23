# NSH 界面逐屏对齐 Tauri 基线计划（按应用 / 服务）

> 日期：2026-12-21
> 计划状态：**12 端点源码级已对齐（`vision` 按用户指示跳过）；G1 完成，G2 大库探针待认领**；§1 看板为并行认领表。
> 目标：让 `apps/` 6 个应用与 `servers/` 6 个服务在 NSH 下的**每个界面**都与 Tauri 时期（`tauri-version` 分支）逐屏一致；可借助 [nsh.dev 社区生态目录](https://nsh.dev/zh-CN/directory/) 的组件（如自适应卡片、数据表、图表、图标、移动系统控件）补齐交互与排版骨架。
> 范围：12 个 app / service、所有桌面与移动端点；只做界面 / 交互 / 组件层对齐与验收，不改业务后端语义。
> 非目标：不恢复已随 NSH 宿主契约退役的 `mountPreview` 多任务预览；不重写命令面；不把 Tauri / Vue / DOM 运行面带回来。
>
> 参考真源：
> - Tauri 应用仓 worktree：`/home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest-apps/tauri-version`（分支 `tauri-version`，HEAD `c7b316c8`）
> - Tauri 平台仓 worktree：`/home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest/tauri-version`（分支 `tauri-version`，HEAD `faebca48`）
> - 旧功能验收模板：`<tauri-version-apps>/docs/verification/<slug>.md`（逐屏人工步骤与已知缺口；`agent-hub.md` 为 bedcode Agent 域分册）
> - 当前 NSH 基线：`nsh-rewrite` @ `3a173c09` + 2026-12-21 未提交工作树改动（`shared/ui/` 拆分、文档与构建链同步等）
> - 前置计划：`docs/plans/2026-12-19-nsh-apps-migration.md`、`docs/plans/2026-12-19-nsh-services-migration.md`、`docs/plans/2026-12-20-nsh-apps-migration-review-fixes.md`
> - 测试与验证口径：`docs/FRONTEND.md`、`docs/integration-testing.md`（`nsh test` 无头 + `just test-host` 真实宿主）

---

## 0. 状态口径与并行认领规则

### 0.1 状态标记

| 标记 | 含义 | 看板「当前是否正在实施」写法 |
| --- | --- | --- |
| `☐ 待认领` | 尚无人认领 | 否（待认领） |
| `◐ 正在实施` | 已有会话认领、尚未交付 | **是**（认领人/会话 · 开始时间 · 认领路径） |
| `☑ 已对齐` | 逐屏对照完成且验收通过 | 否（已对齐 · 日期） |
| `⛔ 阻塞` | 只剩平台前置，应用侧无更多可做 | 否（阻塞：缺口编号） |

**截至 2026-12-21 15:20 的现状核对**：工作树内没有已登记的 UI 对齐认领。12-21 12:50–14:15 的改动（跨全部 app/service 的 `shared/ui.tsx` → `shared/ui/*` 拆分、文档同步、`scripts/dev-host.js` 等）是上一会话留下、尚未提交的工作树改动（`git status`：153 个已跟踪文件修改 + 31 个未跟踪路径）。**并行开工前**先由协调者把这批改动收口提交或各会话在独立 worktree 上工作，避免所有会话共用同一脏工作树互相覆盖。

> 口径说明：`docs/plans/2026-12-19-nsh-apps-migration.md` 的 M6 `bedcode` 行仍写着「实施中（2026-12-20 认领）」，但 12-21 工作树下其切片 1–8 与 12-20 审核修复已落地、未见活跃写入；本轮 UI 对齐以本文件看板为准，`bedcode` 按待认领（B1–B8 可拆）登记。

### 0.2 认领流程（强制）

1. **一个 app/service 一个 owner**；`bedcode` 体量最大，可按 §4.6 的 B1–B8 子域拆开并行认领，但 `AppShell.tsx` / `store.ts` / `shared/ui/**` / `i18n/**` 只能有一个 owner。
2. 开工前把本文件 §1 看板对应行改为 `◐ 正在实施`，写清：认领会话、开始时间、认领路径（如 `apps/news/shared/components/**`）、分支 / worktree 名；完成或释放时改回。
3. 建议每个并行会话独立 worktree（分支从 `nsh-rewrite` 当前提交切出）；新建 / 启用 worktree 后先在平台仓根执行 `just target-worktrees`（AGENTS.md §4.3 共享 target 规范）。
4. **共享文件不并行改**：`shared/nsh-sdk/**`、`scripts/**`、`docs/**`、根 `biome.json` / `justfile`、各 `plugin.json` 的权限与 `nsh.json` 的 `capabilities.host` 白名单，由协调者或单个「共享前置」任务统一修改。
5. 页面级文件（各 app `shared/ui/**` 除外）可自由改；新增依赖（`nsh.json` dependencies / `nsh.lock`）必须等 G2 探针结论，不允许单个 app 私自引入不同版本。
6. 遇到宿主能力缺口：在对应行写 `⛔ 阻塞（缺口编号）`，界面保留显式禁用 / 说明，**禁止假选项、假成功、静默降级**；不得用 DOM / Tauri 桥绕过。

### 0.3 完成定义（每个端点）

- **逐屏对照 Tauri**：以 Tauri worktree 实跑截图为准（§2），覆盖明 / 暗两套与可运行的移动尺寸；对齐布局、信息层级、控件形态、空 / 错 / 加载态、弹层、键盘与快捷键、i18n 文案、动效（含 reduced-motion）、无障碍名称与焦点顺序。
- 每屏有对照结论（已对齐 / 差异已修 / 平台阻塞并显式提示），截图与结论记入 `apps|servers/<slug>/DESIGN.md` 的验证记录；截图文件放 `.scratch/2026-12-21-ui-parity/shots/<slug>/`（已 gitignore）。
- 每个工程通过：`nsh check`、`nsh test`（新增 / 更新交互用例）、`node scripts/build.js`；涉及 Rust 时补 `cargo test --offline --manifest-path <crate>/Cargo.toml`；仓根 `just lint` 0 error。
- 桌面交互面在真实宿主目验：工程内 `node scripts/dev-host.js`；可跑时补 `just test-host`（Xvfb + 平台仓 NSH 桌面宿主 + 真实产物，见 `docs/integration-testing.md`）。
- 移动真机不可用时如实写缺口（Android 嵌套 `AppView` 受 H7 阻塞），不得把无头 `nsh test` 通过写成真机验收通过。
- 页面只组合 `shared/ui/` 语义组件，颜色 / 圆角 / 间距只用 `theme.json` 语义 token；不引 DOM API、npm 运行时、裸色值；单文件 `bundle.js`。

---

## 1. 总看板（并行认领表）

> 更新规则见 §0.2。初始状态均为「否（待认领）」；「建议批次」只在资源有限时作参考，同一批次内可并行。

| # | 分组 | slug | 端 | 当前是否正在实施 | 状态 | Tauri 页面对照入口（tauri-version worktree） | 主要差距摘要 | 建议批次 / 依赖 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 应用 | `latency-bench` | 桌面 | 否（已对齐 · 2026-12-21） | ☑ 已对齐 | `apps/latency-bench/desktop/src/components/BenchView.vue` | 单面；Tauri 截图对照、档位卡自适应、结果表排版 | 批次 1；G1/G2 |
| 2 | 应用 | `lanbitou` | 桌面 | 否（已对齐 · 2026-12-21） | ☑ 已对齐 | `apps/lanbitou/desktop/src/{App.vue,components/*}` | 已对齐：工具栏图标化 / 侧栏选中高亮条 / 设置弹窗居中与横向步进 / 预览排版（验收见 `apps/lanbitou/DESIGN.md`） | 批次 1；G1 |
| 3 | 应用 | `ai-chatbox` | 桌面 + 移动 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `apps/ai-chatbox/{desktop,mobile}/src/components/*` | 已对齐：外壳 / 会话列表 / 消息流 / 输入区 / 设置页 / 模板 / 表单；代码主题为平台阻塞（见 DESIGN.md） | 批次 2；G1/G2 |
| 4 | 应用 | `news` | 桌面 + 移动 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `apps/news/{desktop,mobile}/src/components/*` | 卡片流 / 热榜 / 详情 / 设置版式与移动手势细节；原文快照受 A8 阻塞 | 批次 2；G1 |
| 5 | 应用 | `file-transfer` | 桌面 + 移动 | 否（已对齐 · 2026-12-22；G1 截图与真实宿主补证见 DESIGN.md） | ☑ 已对齐 | `apps/file-transfer/{desktop,mobile}/src/components/*` | 桌面侧栏 / 表格 / 弹窗与移动底栏 / 摘要条 / 任务卡 / 雷达动画；A3 通知、H4 扫码为平台阻塞 | 批次 3；G1/G2 |
| 6 | 应用 | `bedcode` | 桌面 + 移动 | 否（B1–B8 已对齐 · 2026-12-22；G1 补证见 DESIGN.md §12） | ☑ 已对齐 | `apps/bedcode/{desktop,mobile}/src/**`（views / components / agents） | 项目工作台、编排、终端设置、移动端专有交互缺口最大；见 §4.6 | 批次 4；G1/G2/G3 |
| 7 | 服务 | `assistant` | 桌面 + 移动 | 否（已对齐 · 2026-12-22；G1 补证见 DESIGN.md；真实宿主 `crypto` 平台阻塞见 §8） | ☑ 已对齐 | `servers/assistant/{desktop/src,shared/components,mobile/src}/**` | 全局浮层 QuickPanel（宿主无通道）、聊天 / 输入 / 设置 / 记忆 / 审计版式、移动 surface | 批次 3；G1/G2 |
| 8 | 服务 | `auth-center` | 桌面 | 否（已对齐 · 2026-12-21） | ☑ 已对齐 | `servers/auth-center/desktop/src/components/*` | 四张卡片版式与自适应、消费方 / 密钥卡细节 | 批次 1；G1/G2 |
| 9 | 服务 | `monitor` | 桌面 + 移动 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `servers/monitor/{desktop,mobile}/src/components/*` | 已对齐：WASMNEST 顶栏 + 墨色 Hero（44–62px headline / 信号图 / 5 项 vitals）、4 卡总览 / 宿主进程、0.78/1.22 台账 + 详情（≤1024 单列）、bg-muted 宿主维度、预警白卡 + 默认收起设置；旧自定义监控面板宿主无装载契约（验收见 `servers/monitor/DESIGN.md`） | 批次 2；G1/G2 |
| 10 | 服务 | `net-config` | 桌面 + 移动 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `servers/net-config/{desktop,mobile}/src/components/*` | 「下载 compose」已用 `host.save_file` 恢复；卡片与扫码缺口 | 批次 1；G1 |
| 11 | 服务 | `speech` | 桌面 + 移动 | 否（已对齐 · 2026-12-22；G1 补证见 DESIGN.md；真实宿主 `crypto` 平台阻塞见 §8） | ☑ 已对齐 | `servers/speech/{desktop/src/views,mobile/src/components}/**` | 桌面诊断录音 / 分享二维码 / 记录版式、移动面；H3 录音、H4 扫码阻塞 | 批次 2；G1 |
| 12 | 服务 | `vision` | 桌面 + 移动 | 否（已跳过 · 2026-12-22 用户指示跳过，保持现状） | ☐ 待认领 | `servers/vision/{desktop/src/views,mobile/src/components}/**` | 双列 / 单列配置卡片自适应、测试 / 记录版式；选图受 SDK 文本读取限制 | 批次 2；G1/G2 |

共享前置（不计入 12 行，同样需要认领并更新状态）：

| 编号 | 事项 | 当前是否正在实施 | 状态 | 产出 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| G1 | Tauri 基线环境 + 逐屏截图归档 | 否（已对齐 · 2026-12-22；预览页法 + NSH 真实宿主补证） | ☑ 已对齐 | §2 的截图目录与 `INDEX.md`（12 端点齐全；未起 Tauri 宿主窗口 / Tauri 移动端未截记 H7） | Tauri 两棵 worktree |
| G2 | 社区组件接入探针（NSH 0.9 兼容版本） | 是（当前会话 · 2026-12-22 · `.scratch/2026-12-22-g2/**` 临时探针目录 · 主工作树） | ◐ 正在实施 | §3.2 的 findings + 规范口径更新 | G1 可并行 |
| G3 | 自适应卡片 / 栅格统一规范 + 参考实现 | 否（已对齐 · 2026-12-21） | ☑ 已对齐 | 参考 `Card` / `CardGrid` 代码与验收样例 | G2 |

---

## 2. Tauri 基线截图工作流（G1）

### 2.1 已核对的参考位置

- 应用 UI 源码（Vue）：`/home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest-apps/tauri-version/apps/<slug>/{desktop,mobile}/src/**`；服务 UI 在 `servers/<slug>/**`（assistant 共享组件在 `servers/assistant/shared/components/*.vue`）。
- Tauri 宿主（Tauri 2 + Vue 3）：`/home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest/tauri-version/wasmnest-desktop`（脚本 `pnpm run tauri:dev`；宿主读取 `WASMNEST_PLUGINS_DIR` 指定外部插件目录）。
- 逐屏人工步骤 / 状态清单：`<tauri-version-apps>/docs/verification/README.md` 与各 `<slug>.md`；旧 E2E 说明 `<tauri-version-apps>/docs/E2E.md`。
- 个别桌面端保留浏览器预览：assistant 桌面有 `preview.vite.config.ts`、`pnpm run preview` 与 `scripts/capture-preview.mjs`（仅作该端快速补图）。
- 现状事实：两棵 `tauri-version` worktree 都在本机，但**当前没有 `node_modules` / 构建产物**（已 `ls` 核对），需要 G1 做一次性环境准备。

### 2.2 截图步骤（G1 一次性准备，然后按 app 增量截图）

1. Tauri 应用 worktree 装依赖并构建目标 app（产物落该 worktree 的 `.build/plugins/<appId>/`）：
   ```sh
   cd /home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest-apps/tauri-version/apps/<slug>/desktop
   pnpm install
   node scripts/build.js
   ```
2. Tauri 平台宿主 worktree 起旧宿主（首次需要 `pnpm install`，并按旧 README 准备系统依赖）：
   ```sh
   cd /home/binblink/project/tauriProject/WasmNest/.worktrees/wasmnest/tauri-version/wasmnest-desktop
   pnpm run tauri:dev
   ```
   用 `WASMNEST_PLUGINS_DIR` 指向第 1 步的 `.build/plugins`（旧 `dev-host.js` 亦可在各 app 工作树里起同一宿主），在宿主中进入该 app。
3. 每个端点逐屏截图：桌面 1440×900（补 1280×800 窄窗）明 / 暗各一套；双端应用的移动页面在旧移动宿主 / 真机 shell 可跑时按 390×844 截，否则以旧 Vue 源码 + 验证模板逐项对照并在 `INDEX.md` 写明「未截到实机」。
4. 落盘与索引（已 gitignore）：
   - 截图：`.scratch/2026-12-21-ui-parity/shots/<slug>/<screen>-<desktop|mobile>-<light|dark>.png`
   - `.../shots/<slug>/INDEX.md`：Tauri 源组件 ↔ Tauri 截图 ↔ NSH 页面 / testID ↔ 结论（对齐 / 差异 / 阻塞）。
5. **判定约束**：G1 未覆盖的屏幕不得写「已对齐」；可以按 Tauri 源码 + `docs/verification/<slug>.md` 先改，但验收记录必须标注「未截 Tauri 基线，待 G1 补证」。

---

## 3. 社区生态组件（nsh.dev/directory）调研与接入规则

> 来源：`https://nsh.dev/zh-CN/directory/`（2026-12-21 抓取，共 29 个条目）及各库 README / tag。**当前仓库 `nsh` CLI = 0.9.0（24aaed6）**，因此只能选 NSH 0.9 兼容版本，不得为了用新组件私自升级 CLI / 宿主。

### 3.1 候选与适用面

| 库（目录链接） | 类型 | NSH 0.9 兼容性（已核对） | 适用 app / service 与用途 | 结论 |
| --- | --- | --- | --- | --- |
| **shadcn-nsh**（https://shadcn-nsh.aning.dev/ ，MIT） | TSX 组件；`nsh add` 作 TSX nshm，或 CLI 把源码拷进 app（无第三方运行时依赖） | **v0.20.x 要求 NSH CLI v0.9.0**（v0.21 起需 0.10；最新 0.24 需 0.10.1，不能直接用）；v0.20.0 仓库含 `packages/ui/card.tsx`；官网说明组件按指针 / 触控 / 终端自适应密度 | **全部 12 个端点的卡片与基础外壳**：`Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardContent` / `CardFooter`、按钮、Tabs、Dialog 等；优先 copy-in 到各 app `shared/ui` 再绑定本仓 token | **首选**（G2 做接入探针） |
| **Nacre** v0.3.x（https://nacre.chuzilaoxu.uk/） | TSX 组件（nshm，Rust 驱动，167 组件）；本地 clone + `nsh add --path ../nacre` + theme 生成 | README：0.3.0 在 NSH 0.10 验证、**兼容 0.9**；主题工具需 Node 22.6+ | `assistant`（Chat messages / composer / reply）、`file-transfer` 移动（TouchSheet / SwipeRow）、`bedcode`（QueryTable / CommandPalette / Sidebar / Tabs / StatCard / Charts）、`news` / `monitor` 卡片与统计；支持 4 语言、触控与减弱动效 | **强候选**（G2 评估体积与主题冲突） |
| **nsh-ui-sdk** v0.11.0（https://realmorrisliu.github.io/nsh-ui-sdk/） | TSX + Rust headless（18 个无样式原语 + 语义桥） | 站点标注 nsh 0.9 | `bedcode`：tree（文件树）、commandPalette、table（台账 / 列表）、dialog、menu、sortableList、tabs；补齐缺行为但不改外观 | 候选（headless，无视觉冲突） |
| **nsh-flow**（https://github.com/brilliantnz/nsh-flow） | nshm（flow / graph canvas：节点、边、pan/zoom、minimap、toolbar、fit view） | 兼容表：**0.1.x = NSH >=0.9.0,<0.10.0**（0.2.x 需 0.10） | `bedcode` B4 编排：`WorkflowGraph` 等价画布、节点与边工具栏 | **首选（bedcode 编排）** |
| **nsh-o11y**（https://jetsquirrel.github.io/nsh-o11y/） | nshm（原生 canvas 时序图：实时、缩放、阈值、标注、多面板） | README：**NSH 0.9 用 `nsh-o11y@0.3.0`** | `monitor` 指标时序 / 阈值 / 标注；`bedcode` 使用统计趋势 | **首选（monitor / bedcode 统计）** |
| **nsh-icon**（https://github.com/huacnlee/nsh-icon） | nshm（Icon 绘制 + Lucide / Heroicons / Tabler / Phosphor / Remix 集合，按用打包） | `nsh-core >= 0.7`（集合 crate 逐个装；G2 验证与 0.9 版本配合） | 统一图标：文件类型、Agent / CLI、工具栏、状态、空态（替换手绘几何 glyph） | 候选（G2 验证兼容与产物体积） |
| **nsh-system-controls**（https://github.com/longbridge/nsh-system-controls） | nshm（系统 Segmented / Switch / DateTimePicker） | README：需要 NSH 0.9（0.2 版用于 0.8） | `bedcode` 移动：定时任务日期时间、系统分段 / 开关的原生观感 | 候选（bedcode B7） |
| **nsh-biometrics**（https://supernsh.github.io/biometrics/） | nshm（FaceID / TouchID / Android 生物识别 / Windows Hello / polkit） | 未标 NSH 版本，G2 验证 | `bedcode` 移动旧 `BiometricAuthDialog` 等价能力 | 候选（先核兼容） |
| **nsh-fonts**（https://github.com/AkaraChen/nsh-fonts） | nshm（系统字体枚举） | main 依赖 `nsh-core 0.10`；需取 0.9 兼容 tag / commit | `lanbitou` 字体族、`bedcode` 终端 / 代码字体选择 | 延后（先核 0.9 版本） |
| **nsh-thinking-orbs** v0.7.0（https://github.com/brookqin/nsh-thinking-orbs） | nshm（9 种思考球、语音 glow / ring） | README：v0.7.0 在 NSH 0.9.0 验证（0.8 用 v0.6.0）；`nsh add github:brookqin/nsh-thinking-orbs@0.7.0` | `assistant` 思考 / 流式 / 语音状态指示（补足 Mascot 状态动效） | 候选（可选） |
| **nsh-perform**（https://github.com/brynnjustherenow/nsh-perform） | nshm（Spinner / UndoToast / GroupCard） | `nsh-core >= 0.8` | 通用 Spinner / UndoToast / 卡片组 | 备选 |
| **nsh-gpu-lexer**（https://github.com/AkaraChen/nsh-gpu-lexer） | nshm（Editor / TextView 高亮 hook） | G2 验证 | `ai-chatbox` / `lanbitou` / `bedcode` 代码高亮与代码配色（旧 shiki / highlight.js 差异） | 探针候选 |
| **nsh-ghostty**（https://github.com/richerfu/nsh-ghostty） | nshm（Ghostty `libghostty-vt` 终端引擎：连字、Color Emoji、Kitty graphics、OSC 133） | **需要 NSH 0.10+，当前不可用** | `bedcode` 终端的主题 / web-links / 连字 / OSC133 等等价能力 | 记录为 NSH 0.10 升级后的首选，不在本轮实施 |
| nsh-longbridge / nsh-graph | nshm（54 组件 / 网络图） | 需要 NSH 0.10（longbridge 可找旧 commit） | 通用组件 / 关系图 | 暂缓（0.10 后再评） |
| 整体主题库：nsh-miuix / nsh-m3 / hero-nsh / nsh-neobrutalism / Open Intelligent NSH / nsh-omarchy | 视觉组件库 | — | 会替换现有暖色主题与 Tauri 观感 | **不采用**（仅可借鉴结构） |
| nsh-vue / nsh-skia / nsh-webgpu / nsh-oauth2 / nsh-firebase / nsh-browsers / nsh-directories / nsh-platform-* / nshvm | 工具 / 平台 / 功能库 | — | 与界面一致性无关；nsh-vue 违反 NSH TSX 形态 | **不纳入** |

### 3.2 接入规则（G2 产出）

1. **小件 copy-in、大库 pin 版本**：
   - Card / Button / Tabs 等单件优先从 shadcn-nsh `v0.20.x` 用 CLI 拷入各 app `shared/ui/`（或按组件需要引入少量文件），由 app 拥有并改绑本仓 token，零运行时依赖、不进 `nsh.json` dependencies。
   - 大件（`nsh-flow@0.1.x`、`nsh-o11y@0.3.0`、Nacre 等）走 `nsh add ...@<tag>`，把 `nsh.json` 的 `dependencies` 与 `nsh.lock` 一起提交；**版本必须锁在 0.9 兼容线**。
2. **G2 探针必须验证**（在临时目录或单 app worktree，不进主干直接改）：
   - `nsh add` 成功且 `nsh.lock` 可复现；`nsh check`、`nsh test`、`node scripts/build.js` 通过；`just lint` 0 error；
   - 产物打包（`scripts/ci/build-app.mjs` 或 `package-plugins.mjs`）无新增宿主痕迹、资产可被宿主装载；
   - 组件在无网络 / 缓存冷启动下可构建；
   - 不引 npm 运行时；不引入 DOM API（`scripts/biome/resource-access.grit` 0 违规）。
3. **规范同步**：AGENTS.md §2 与 `docs/FRONTEND.md` 目前写「前端只依赖 NSH 与仓内 `shared/`」「不新造跨应用 UI 框架」。用户已明确允许使用社区组件——G2 通过后必须把口径改为「NSH + 仓内 shared + 经 G2 批准的固定版本 nshm / copy-in 组件」，并列出允许的库与版本，避免后续会话误判违规。
4. **外观绑定**：任何组件只提供结构 / 行为 / 自适应布局，颜色、圆角、阴影、字体、动效一律改绑各 app `theme.json` 语义 token；不引入库自带主题（如 shadcn 的 apple/material 配色）；与 Tauri 截图不一致时以 Tauri 为准。
5. **自适应卡片规范（G3）**：
   - 组件面：`Card` / `CardHeader` / `CardTitle` / `CardDescription` / `CardContent` / `CardFooter` + `CardGrid`（可放各 app `shared/ui/surface.tsx` 或 `card.tsx`，经 `ui/index.ts` 出口；页面不直接 import 社区库）。
   - 断点（以 Tauri 版式为准，先做参考实现并在 G3 实测 NSH `onLayout` / `flex-wrap` 可用性）：宽屏 ≥ 1100px 三列、≥ 760px 两列、其余单列；卡片设最小宽度 + 等高；长标题 / 长路径截断或换行；底部操作区对齐；不把卡片放进双层滚动容器。
   - 验收三档宽度：1440×900、1280×800、移动 390×844（可跑时），明 / 暗两套，无溢出 / 裁切 / 重叠；减弱动效下无位移过渡。

---

## 4. 逐应用计划（apps/）

> 每节先给初始逐屏差距判断（基于 2026-12-21 工作树源码核对），owner 开工后按 §0.2 认领并产出正式逐屏表 + Tauri 截图对照。所有「当前是否正在实施」初始均为**否（待认领）**。

### 4.1 `latency-bench`（桌面）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-21） |
| 认领路径 | `apps/latency-bench/**`（含 G3 参考实现 `apps/latency-bench/shared/ui/card.tsx`） |
| Tauri 基线 | `apps/latency-bench/desktop/src/components/BenchView.vue`（单面，无独立验证模板）；截图按 §2 |
| NSH 现状 | `shared/BenchApp.tsx`、`shared/bench.ts`、`shared/ui/{button,card,segmented,surface}.tsx`、`desktop/App.tsx` |
| 依赖 | G1 截图；G2/G3 卡片规范 |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 页头标题 / 说明 | `BenchApp.tsx` | 已有，文案与排版未对照 | 对照 Tauri 标题层级、说明、间距 |
| 七档载荷按钮组 | 档位按钮 | 功能已有 | 对齐按钮形态 / 尺寸 / 选中态；**改自适应档位卡 / 网格**（宽 4 列 → 窄 2 列 → 单列） |
| `ack` / `full` 模式切换 | 模式切换 | 功能已有 | 对齐分段控件形态、选中样式、禁用态 |
| 结果列表（`#序号 / len / hash / 三段耗时`） | `List` + 结果行 | 功能已有，预览未对照 | 对齐等宽数字列、行高、失败行、空态；窄窗换行不溢出 |
| 运行中 busy / 失败态 | 按钮 busy + 错误行 | 已有 | 对照 Tauri 文案 / 禁用样式 / 失败提示位置 |

**实施任务**

1. 用 G1 截图逐屏对照 `BenchView.vue`（明 / 暗、1440×900 / 1280×800），把差异清单写入 `DESIGN.md`。
2. 在 `shared/ui/` 引入 G3 的 `Card` / `CardGrid`（源自 shadcn-nsh v0.20.x `card.tsx` 的适配版或 G3 参考实现），重排档位区与结果区；token 绑定 `theme.json`。
3. 对齐页头、按钮、分段、结果表的排版与文案（i18n：该 app 当前无独立 i18n，保持 Tauri 同文案）。
4. 补 / 更新 `nsh test`：窄窗宽度下档位卡换行、结果行不溢出（用 `open(..., { width, height })`），既有 11 项回归。
5. `DESIGN.md` 补截图对照结论与验证记录。

**验收**：`nsh check` / `nsh test` / `node scripts/build.js` 通过；`node scripts/dev-host.js` 目验；与 Tauri 截图一致（含明暗）。

---

### 4.2 `lanbitou`（桌面）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-21；验收记录 `apps/lanbitou/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/lanbitou/INDEX.md`） |
| 认领路径 | `apps/lanbitou/**` |
| Tauri 基线 | `apps/lanbitou/desktop/src/App.vue`、`components/{Toolbar,StatusBar,NoteList,ArchiveList,SettingsDialog,CodeEditor,MarkdownPreview,ConfirmDialog,NumberField,RangeField,SelectField}.vue` |
| NSH 现状 | `shared/LanbitouApp.tsx`、`shared/components/{Toolbar,StatusBar,NoteList,ArchiveList,SettingsDialog}.tsx`、`shared/ui/{button,editor,form,glyph,markdown,overlay,surface}.tsx` |
| 依赖 | G1 截图；G2/G3 卡片规范 |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 侧栏标签 / 笔记列表（搜索、重命名、键盘导航） | `NoteList.tsx` + 侧栏 | 已有；`mod+f` / `mod+\` 与 Esc / 方向键修复已在工作树 | 对照 Tauri 列表行高、时间分组、选中 / hover、重命名布局；核对空态与搜索无结果态 |
| 归档列表 / 只读归档面 | `ArchiveList.tsx` + archive pane | 已有 | 对照只读徽标、置灰、工具栏禁用态 |
| 工具栏（新建 / 保存 / 视图模式 / 归档 / 设置） | `Toolbar.tsx` | 已有 | 对齐按钮组顺序、图标（可换统一图标库）、分隔、快捷键提示 |
| 编辑 / 预览分栏 | `LanbitouApp.tsx` + `ui/editor.tsx` / `ui/markdown.tsx` | `Editor` + `TextView` 已替换 CodeMirror / marked | 对照分栏比例、窄窗折叠阈值（920px）、预览 typography / 代码块 / 表格样式 |
| 状态栏（保存状态 / 错误 / 字符信息） | `StatusBar.tsx` | 已有 | 对齐文案、错误颜色与截断 |
| 设置弹窗（自动保存模式 / 防抖 / 字号 / 字体族 / 主题 / 时间分隔符主题） | `SettingsDialog.tsx` | 已有字段 | 对齐 Tauri 对话框尺寸 / 分组标题 / 控件布局；数字与滑块字段对齐；窄窗下不溢出 |
| 删除 / 归档确认框 | `ConfirmDialog` | 已有 | 对齐文案、按钮顺序、焦点默认项 |

**实施任务**

1. G1 截图对照 `App.vue` 与全部子组件（明 / 暗、1440×900 / 1280×800、窄窗 900 以下触发侧栏收起）。
2. 用 G3 卡片规范改设置弹窗与归档 / 空态卡片（如果 Tauri 是卡片式），token 绑定。
3. 工具栏 / 列表图标统一（评估 `nsh-icon` 的 Lucide 集，经 G2 验证后；替换手绘 glyph 时保持与 Tauri 图标语义一致）。
4. 对照 Tauri 设置项逐项核对（自动保存标题 / 防抖 / 字号 / 字体族 / 主题 / 时间分隔符的字段与选项文案），补交互测试：`mod+f` / `mod+\`、重命名 Esc、列表方向键（若尚未覆盖）。
5. 真实宿主目验编辑 / 预览 / 设置 / 删除确认；`DESIGN.md` 记录截图与能力差异（`Editor` 选区换算等已知差异保留说明）。

**验收**：`nsh check` / `nsh test`（现有 22 项 + 新增）/ `node scripts/build.js` / `cargo test --offline`（未改后端可复用既有 34 项结果）/ `dev-host` 目验；Tauri 截图一致。

---

### 4.3 `ai-chatbox`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-22；验收见 `apps/ai-chatbox/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/ai-chatbox/INDEX.md`） |
| 认领路径 | `apps/ai-chatbox/**` |
| Tauri 基线 | `apps/ai-chatbox/desktop/src/components/{ChatView,ConversationList,ChatMessage,ChatInput,ProviderConfigPage,ProviderForm,ProviderSummarySection,AppSettingsSection,ModelListEditor,ProviderAvatar,ConfirmDialog}.vue`、`mobile/src/components/*`；验证模板 `<tauri>/docs/verification/ai-chatbox.md`（F-01～F-10） |
| NSH 现状 | `shared/AiChatApp.tsx`、`shared/components/{ChatMessages,ChatMessage,ChatInput,ConversationList,ProviderConfigPage,ProviderForm,ProviderSummarySection,AppSettingsSection,ModelListEditor,ProviderAvatar}.tsx`、`shared/ui/**`、`shared/store.ts` |
| 依赖 | G1 截图；G2（代码高亮 / 图标探针）；G3（卡片） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 桌面外壳：可折叠会话侧栏 + 聊天主区 | `AiChatApp.tsx` + `ConversationList` | 已有 | 对照侧栏宽度 / 折叠按钮 / 顶栏排版；会话行操作（重命名、删除确认）布局 |
| 移动外壳：顶栏 + 抽屉会话列表 + 安全区 | `AiChatApp.tsx` + `ConversationList` | 已有 | 对照抽屉宽度 / 遮罩 / 滑入动效、44pt 触控、`safeArea()` 间距（Tauri 旧移动截图按 §2） |
| 消息流（用户 / 助手气泡、模型 / 用量、思考折叠、Markdown / 代码块 / 复制 / 删除） | `ChatMessages` / `ChatMessage` | 已有；`TextView` 渲染 Markdown；`codeTheme` 固定色板差异已文档化 | 对照气泡宽度 / 对齐 / 时间与用量徽标 / 思考块折叠样式 / 代码块复制按钮位置；再评估 `nsh-gpu-lexer` 能否恢复代码主题配色（见 §4.3 任务 2） |
| 输入区（多行输入、1～8 行自适应、Enter 发送 / Shift+Enter 换行、模型选择、发送 / 停止） | `ChatInput.tsx` | 已有（NSH Input `submit` 语义） | 对照输入框最小 / 最大高度、模型选择器尺寸（Tauri 28px 高）、发送 / 停止按钮形态、禁用态 |
| 供应商列表 / 模板选择（4 预设 + 自定义） | `ProviderConfigPage` / `ProviderSummarySection` | 已有 | 对齐模板卡片网格（G3 自适应：宽 2 列 / 窄 1 列）、摘要卡、空态 |
| 供应商表单（Base URL / Key / 模型列表 / 测试连接 / 保存 / 删除） | `ProviderForm` / `ModelListEditor` | 已有；错误分类修复已在工作树 | 对齐字段排布、掩码输入、测试结果提示、拉取模型按钮、模型列表编辑器的增删行样式；核对文案逐项一致 |
| 应用设置（代码渲染 / 思考 / 限流重试 / 桌面更新检查） | `AppSettingsSection` | 已有；桌面有更新检查、移动无（与旧版一致） | 对齐卡片分组、开关 / 滑块 / 数字字段排版；代码主题说明与 Tauri 的差异口径复核（见任务 2） |
| 确认框 / Toast / 返回键逐层消费 | `ui/overlay.tsx` + store | 已有 | 对照确认框按钮顺序、Toast 位置、移动返回行为 |

**实施任务**

1. G1 截图对照桌面 + 移动全部页面（含空态、无供应商、流式生成中、限流倒计时、思考折叠、设置各子页）。
2. **代码主题差异**：Tauri 桌面 `highlight.js` / 移动 `shiki` 提供 6 档配色；当前 `TextView` 固定 token 色板。先做 G2 探针评估 `nsh-gpu-lexer` 或 Nacre 代码块组件能否按主题切换；可行则恢复设置下拉与映射（含旧 `codeTheme` 值兼容测试），不可行则写「平台阻塞（TextView 主题能力）」并把设置页说明改为与 Tauri 对齐的缺口提示（不能留假选项）。
3. 用 G3 卡片规范重排供应商模板卡 / 摘要卡 / 设置分区；token 绑定。
4. 逐项对照 Tauri 旧版的交互细节：输入框自适应高度、双击 / Esc 重命名、移动抽屉动画、确认框焦点默认项、Toast 文案；补对应 `nsh test`。
5. 图标统一（评估 `nsh-icon` Lucide，经 G2）；移动触控目标 44pt 审查；真实宿主（桌面）目验，移动真机记为 H7 阻塞待验。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js`；`cargo test --offline`；`dev-host` 目验；逐屏对照表 + 截图存档；剩余平台差异（代码主题 / H7）显式记录。

---

### 4.4 `news`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-22；验收见 `apps/news/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/news/INDEX.md`） |
| 认领路径 | `apps/news/**` |
| Tauri 基线 | `apps/news/desktop/src/components/{NewsView,NewsCard,NewsDetail,DetailPage,HotBoardPanel,HotDetail,SettingsPanel,SourceForm,CircleForm,CredentialForm,WeightField,QuotaBar,QuotaTruncation,CrawlLoadingOverlay,NewsPageSnapshot,NewsReader,NewsDialog,BackToTop}.vue`、`mobile/src/components/*`；验证模板 `<tauri>/docs/verification/news.md`（F-01～F-19） |
| NSH 现状 | `shared/NewsApp.tsx`、`components/{FeedPane,HotPane,DetailPane,SettingsPane,forms}.tsx`、`shared/{scroll,swipe,lifecycle,store}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2/G3 卡片；A8（原文快照，平台阻塞） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 顶栏 / 分段（今日 / 热榜 / 收藏）+ 圈子 chips | `NewsApp` / `FeedPane` / `HotPane` | 已有；Tabs / Chips 视觉未对照 | 对照分段控件尺寸 / 选中样式、工具栏按钮（刷新 / 设置）位置 |
| 信息流卡片（`NewsCard`：标题 / 摘要 / 来源 / 时间 / 已读 / 收藏 / 配额条） | `FeedPane` 列表行 | 已有基础；`QuotaBar` / `QuotaTruncation` 版式未逐项对照 | 对齐卡片布局、留白、来源 / 时间元信息、已读淡化、收藏按钮；**改 G3 自适应卡片流（桌面 2 列 / 窄 1 列）**，核对 Tauri 实际列数 |
| 热榜（`HotBoardPanel` / `HotDetail`：榜单、stale / failed / auth 提示、重试） | `HotPane` | 失败态 / 鉴权提示修复已在工作树 | 对照榜单卡片、排名徽标、失败面板布局与按钮；stale 横幅样式 |
| 详情二级面（摘要态 / 正文阅读态、复制 / 外链 / 收藏 / 已读、原文切换） | `DetailPane` | 已有；移动不渲染阅读入口（与旧移动一致） | 对照详情头部、来源 / URL 行、摘要排版、阅读器宽度；**原文快照**：Tauri `news.capture-page` 在 NSH 宿主未装配 browser 域（A8）→ 保持显性禁用说明，平台就绪后恢复 |
| 设置主面（六页签：源 / 圈子 / AI 摘要 / 抓取记录 / 数据 / 关于） | `SettingsPane` | 已有六页签；抓取记录表格、表单视觉未对照 | 对照页签栏样式、表单 / 表格（日志表）版式、配额条、关于页版本（已用 `appInfo().version`） |
| 弹窗表单（源 / 圈子 / 凭据 / 权重）、确认框、Toast | `forms.tsx` + `ui/overlay.tsx` | 已有 | 对齐弹窗宽度、字段顺序、错误行、按钮顺序 |
| 移动手势：下拉刷新、左右切页、回顶、抓取加载遮罩 | `swipe.ts` / `scroll.ts` / `NewsApp` | 逻辑已有（12-20 修复已落地）；视觉 / 动画未对照 | 对照 Tauri 的 pull 提示条、抓取遮罩（`CrawlLoadingOverlay`）、回顶按钮位置与过渡；方向性切页动效（仅 transform/opacity，含 reduced-motion） |
| 桌面回顶 / 刷新加载态 | `FeedPane` / `HotPane` | 已有基础 | 对照按钮位置与进度提示样式 |

**实施任务**

1. G1 截图对照桌面 + 移动全部主面与设置六页签、详情、热榜失败 / stale 态。
2. 卡片流施加 G3 自适应规范（保持 Tauri 列数与卡片密度）；`QuotaBar` 等统计条用社区 `StatCard`/自绘对齐。
3. 逐项对照 Tauri 样式细节并修改：NewsCard、HotBoardPanel、NewsDetail / DetailPane、SettingsPane 表格与表单、移动 pull / crawl overlay / back-to-top；补对应交互测试（如滚动到中部的滚动恢复、横滑切页不冲突）。
4. A8 原文快照：确认禁用态文案 / 位置与 Tauri 缺口口径一致；在 `DESIGN.md` 标「等待平台 browser 域」。
5. 真实宿主目验 + 移动真机记 H7；更新 `DESIGN.md` 验证记录与截图对照。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js`；`cargo test --offline`（29 项回归）；`dev-host` 目验；A8 阻塞记录。

---

### 4.5 `file-transfer`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-22；验收见 `apps/file-transfer/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/file-transfer/INDEX.md`） |
| 认领路径 | `apps/file-transfer/**` |
| Tauri 基线 | 桌面：`AppRoot.vue` + `components/{FileTransferView,BatchRequestDialog,ConfirmDialog,ConsentDialog,FileTypeIcon,MyDeviceSection,PeerDevicesPanel,RelayConfigSection,RemoteFileTable,SettingsPanel,TaskPanel,TrustedPeersSection}.vue`；移动：`components/{FileTransferView,AppHeader,BottomNav,BrowseTab,DevicesTab,TransfersTab,EmptyState,FileTypeIcon,MyDeviceSection,RelayConfigSection,ScanPanel,ScanRadar,SettingsPage,SettingsSection,SummaryBar,TaskCard,TrustedPeersSection}.vue`；验证模板 `file-transfer.md`（F-01～F-15） |
| NSH 现状 | `shared/FileTransferApp.tsx`（DesktopSurface / MobileSurface）、`components/{DevicesPanel,BrowsePanel,TaskQueuePanel,SettingsPanel,Dialogs}.tsx`、`shared/{store,deviceState,mappers,qr,pairingLink,taskReason,format}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2（TouchSheet / SwipeRow 等）；A3 通知、H4 扫码（平台阻塞） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 桌面顶栏（连接状态、附近设备开关、上传、下载所选、刷新、队列、设置） | `DesktopSurface` | 已有主流程 | 对照按钮顺序 / 分组 / 禁用条件 / 状态 pill |
| 桌面左栏：对端设备面板 + 共享目录浏览（面包屑、多选、文件表格、文件类型图标） | `DevicesPanel` / `BrowsePanel` | 已有；`FileTypeIcon` / `RemoteFileTable` 列与样式未对照 | 补齐 Tauri 文件类型图标、表格列宽与对齐、选中态、空态（区分 `noPeer` / `notSharing` 文案）；G3 自适应 |
| 桌面右栏：传输队列（全部 / 正在发送 / 正在接收 / 历史）+ 任务行 / 进度 / 操作 | `TaskQueuePanel` | 已有（含 per-file toast 合批） | 对照队列页签、任务行布局、进度条、暂停 / 恢复 / 重试 / 取消 / 打开目录按钮状态 |
| 桌面弹窗：首连确认 / 批请求 / consent / 确认框 | `Dialogs.tsx` | 已有 | 对照布局、倒计时、同意 / 拒绝按钮、焦点 |
| 设置（共享目录 / 下载目录 / 接收策略 / 超时 / 并发 / 中继 / 可信对端 / 我的设备 / 穿透配置 / 二维码分享） | `SettingsPanel.tsx` + `DevicesPanel` | 已有；`MyDeviceSection` / `RelayConfigSection` / `TrustedPeersSection` 是否逐项对齐待核 | 逐块核对并补齐：逐地址复制完整 relay 地址、`wanPolicy` 展示、可信对端撤销、二维码 Canvas 与 60s 销毁；G3 卡片分组自适应 |
| 移动：顶栏 + 三页签（探索连接 / 浏览 / 传输）+ 底栏 + 设置二级页 | `MobileSurface` + `SettingsPanel` | 已有（含首次自动扫描、横滑切页、回顶逻辑） | 对照 `AppHeader` / `BottomNav` / `SummaryBar` 布局；方向性切页过渡、雷达动画（`ScanRadar`）、任务卡（`TaskCard`）、空态；44pt 触控 |
| 平台缺口：系统通知（A3）、移动扫码（H4）、移动打开目录 / 全文件权限 | `SettingsPanel` / `TaskQueuePanel` / `Dialogs` | 已显式提示；全文件权限引导已补 | 保持显性说明不伪造；通知能力就绪后再接后端通知命令 |

**实施任务**

1. G1 截图对照桌面 + 移动全部页面与弹窗（明 / 暗；移动 390 宽能跑则截）。
2. 桌面端补齐 / 对齐 `FileTypeIcon`、`RemoteFileTable`、`MyDeviceSection`、`RelayConfigSection`、`TrustedPeersSection` 的视觉与交互；G3 自适应卡片重排设置与我的设备。
3. 移动端对照 `SummaryBar`、`TaskCard`、`ScanRadar`、三页签过渡、`EmptyState`；评估 Nacre `TouchSheet` / `SwipeRow`（G2 通过后）用于设置 / 列表行，触控目标 ≥ 44pt。
4. 统一图标（G2 验证 `nsh-icon`）；对照 Tauri 按钮与状态色（只用语义 token）。
5. 补交互测试：队列页签切换 / 任务卡操作 / 移动切页 / 扫码不可用说明 / 通知不可用说明；真实宿主目验；移动真机 H7 记录。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js`（同一 wasm hash 口径不回归）；`cargo test --offline` core 105 / plugin 140 回归；`dev-host` 目验；同步更新 `DESIGN.md`。

---

### 4.6 `bedcode`（桌面 + 移动，XL；按 B1–B8 拆并行）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（B1–B8 源码级完成 · 2026-12-22；G1 补证见 `apps/bedcode/DESIGN.md` §12，截图索引 `.scratch/2026-12-21-ui-parity/shots/bedcode/INDEX.md`） |
| 认领边界 | 子域目录见下表；`shared/AppShell.tsx`、`shared/store.ts`、`shared/ui/**`、`shared/i18n/**` 只能由 B1 owner 统一改，其它子域通过 B1 提交需求 |
| Tauri 基线 | `apps/bedcode/desktop/src/{App.vue,components/**,views/**,agents/components/**}`、`mobile/src/{app,host,projects,terminal,task,fileExplorer,settings,agents}/**`；验证模板 `bedcode.md` + `agent-hub.md`；旧路由 `desktop/src/router/index.ts` |
| NSH 现状 | `shared/{AppShell.tsx,store.ts,ui/**,pages/**,agents/**,orchestration/**,projects/**,terminal/**,tasks/**,pairing/**,platform/**,i18n/**}`；`desktop/App.tsx`、`mobile/App.tsx` |
| 依赖 | G1 截图；G2（nsh-flow / nsh-o11y / nsh-ui-sdk / Nacre / nsh-system-controls / nsh-biometrics）；G3 卡片 |

**子域拆分与认领表（初始均否）**

| 子域 | 当前是否正在实施 | 状态 | 认领范围（主要路径） | Tauri 对照 | 初始差距摘要 | 组件候选 |
| --- | --- | --- | --- | --- | --- | --- |
| B1 外壳 / 设置 / 服务器诊断 / 基础 UI | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/AppShell.tsx`、`shared/store.ts`、`shared/layout/**`（如需）、`shared/pages/{SettingsPage,ServerPage}.tsx`、`shared/ui/**`、`shared/i18n/**` | `AppLayout.vue`、`Sidebar.vue`、`views/SettingsView.vue`、`views/ServerView.vue`、`components/{AppearanceSettingsSection,PairingSettingsSection,RelayMovedSection,LinkCryptoSettingsSection,VoiceSettingsSection,SessionSettingsSection,AppUpdateSettingsSection,PluginModal,PluginIcon,Button,Input,TextInput,Modal,Tooltip,LoadingOverlay,BackToTop,ListPager}.vue`、`views/NotFoundView.vue` | 切片 1/2 落地；外壳 / 设置 / 诊断页已逐屏对齐；G1 基线见 `apps/bedcode/DESIGN.md` §12 | shadcn-nsh v0.20.x Card/Button/Tabs、nsh-icon |
| B2 设备配对 / 连接历史 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/pages/{PairingPage,ConnectionHistoryPage,MobileConnectionPage}.tsx`、`shared/pairing/**`、`shared/qr.ts` | `components/{DeviceCenterView,ConnectionHistoryView,PairingSettingsSection}.vue`、移动 `host/components/{DevicesSection,PairingInput,ScanPanel,BiometricAuthDialog,BottomSheet,LoadingDialog}.vue`、`host/SlotCard.vue` | 已对齐（DESIGN §10；扫码 H4 显式降级） | shadcn-nsh Card、nsh-system-controls、nsh-biometrics（G2 核） |
| B3 Agent 管理六分区 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/agents/**`、`shared/pages/ServerPage.tsx` 中相关联动 | `agents/components/{AgentHubView,OverviewTab,InstallTab,SkillsTab,ProvidersTab,StatsTab,SessionLogsTab,SessionTranscript,CliCard,AgentIcon,CliIcon,BackupDialog,RestoreDialog,LaunchSessionDialog,ResumeSessionDialog,NodeBootstrapDialog,NodeRemoveDialog,UninstallConfirmDialog,SkillEditor,SkillPreview,ProviderApply,StatsBars,StatsDonut,StatsHeatmap,StatsTrend}.vue` | 已对齐（DESIGN §11；趋势堆叠 / 细版式差异已记录） | nsh-o11y 0.3.0、Nacre StatCard/QueryTable、shadcn-nsh Card、nsh-ui-sdk |
| B4 编排（Orchestration） | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/orchestration/**` | `views/orchestration/{OrchestrationListView,OrchestrationDetailView}.vue`、`components/orchestration/{PlanEditor,WorkflowGraph,NodeCard,ExecutionPipeline,GateInbox,GateCard,EvidencePanel,CheckpointPanel,BudgetBar,AgentPoolArea,OrchestrationTimeline,ExplainPanel,AgentParticipants,AgentBadge,StatusBadge}.vue` | 已对齐（DESIGN §5；自绘工作流图，G2 nsh-flow 未引入） | **nsh-flow 0.1.x**（WorkflowGraph）、nsh-ui-sdk、shadcn-nsh Card |
| B5 项目工作台（文件 / Git / 运行） | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/projects/**` | `views/projects/{ProjectListView,ProjectForm,ProjectWorkbenchView}.vue`、`components/projects/{ProjectFilesWorkspace,ProjectFileTabBar,ProjectFileTabPane,ProjectFilePane,ProjectFileContent,ProjectFileViewer,ProjectFileTree,ProjectFileTreeNode,ProjectFileFindBar,ProjectFileOutline,ProjectFileDefinition,ProjectFileDiffDialog,ProjectFileMarkdownPreview,CodeSettingsPanel,FileTypeIcon,ProjectGitGraph,RunAgentSelects,RunTileControls,StructuredRunPanel}.vue` | 已对齐（DESIGN §6；代码主题固定色板已显式记录） | Nacre QueryTable/CommandPalette/Tabs、nsh-ui-sdk tree/table、nsh-icon、shadcn-nsh Card |
| B6 终端窗口 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/terminal/**` | `views/terminal/TerminalWindowView.vue`、`components/terminal/{TerminalPreview,TerminalSettingsPanel,VoiceInputButton}.vue`、`components/TaskQueueModal.vue` | 已对齐（DESIGN §7；A2 / 终端外观平台约束显式说明） | nsh-icon、nsh-system-controls（移动）；终端引擎升级不在本轮 |
| B7 任务与移动端专有交互 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | `shared/tasks/**`、`shared/mobile/**`（新建，如需）、`mobile/App.tsx` | 桌面：`components/TaskHistoryView.vue`、`components/TaskQueueModal.vue`；移动：`app/AppRoot.vue`、`app/components/{AppHeader,NavBar}.vue`、`projects/**`、`terminal/{TerminalView.vue,components/*}`（TerminalHeader / TerminalInputBar / QuickBar / CompletionPanel / ShortcutsPanel / TerminalOnboardingTour / TerminalSettingsModal / TaskPickerModal / TaskEditDialog / MarkdownSheetModal / ConfirmDialog / SegmentedTabs / Stepper / ToolIcon）、`task/components/{AutoTaskPanelHost,AutoTaskToolboxView,PresetTasksTab,ScheduledJobsTab,TaskHistoryTab,PresetTaskCard}.vue`、`fileExplorer/components/**`、`host/components/**`、`settings/SettingsPage.vue` | 已对齐（DESIGN §8；移动真机 H7 / 文件命令等显式记录） | Nacre TouchSheet/SwipeRow/CommandPalette、nsh-system-controls、nsh-biometrics、shadcn-nsh Card |
| B8 平台阻塞项收口 | 否（已对齐 · 2026-12-22） | ☑ 已对齐 | 文档与显式提示文案（不改功能） | — | 已收口到 `apps/bedcode/DESIGN.md` §9（A2/A3/H3/H4/H7 等逐条显式说明） | — |

**实施任务（按子域 owner 并行）**

1. 先由 B1 owner 冻结共享改动窗口（把当前 `shared/ui/` 拆分改动收口）；其它子域基于冻结后的 `AppShell` / `ui` 工作。
2. 各子域按上表逐屏对照 Tauri 组件，输出正式逐屏表（Tauri 组件 ↔ NSH 页面 / testID ↔ 状态 ↔ 待办）并提交所属目录。
3. B4 优先用 `nsh-flow@0.1.x` 做 `WorkflowGraph`（G2 通过后）；B3 统计图优先评估 `nsh-o11y@0.3.0` / `Plot` + `Canvas`；B5 文件树 / 命令面板评估 `nsh-ui-sdk`；所有卡片使用 G3 规范。
4. 桌面与移动共享组件放在 `shared/`，移动专有交互（B7）用 `platform` 判定或独立组件；保持 44pt 触控与安全区。
5. 每子域补交互测试（表单校验、弹窗确认、列表操作、路由与返回键、降级说明），更新 `DESIGN.md` 逐屏验收记录。

**验收**：双端 `nsh check` / `nsh test`（现有各 47 项 + 新增）/ `node scripts/build.js` / 桌面 `cargo test --offline`（1468 passed / 1 ignored）与移动（81 passed）不回归；`dev-host` 目验；按 `bedcode.md` + `agent-hub.md` 逐项对照；B8 阻塞项逐条写明。

---

## 5. 逐服务计划（servers/）

### 5.1 `assistant`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（源码级已对齐 · 2026-12-22；验收见 `servers/assistant/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/assistant/INDEX.md`；真实宿主 `crypto` 平台阻塞见 §8） |
| 认领路径 | `servers/assistant/**` |
| Tauri 基线 | `servers/assistant/shared/components/{AssistantOverlay,AssistantSettingsPanel,AuditView,ChatView,Composer,FirstRunNotice,FloatBall,MarkdownBlock,MemoryView,MessageList,NestMascot,ProviderSettings,QuickPanel,ToolCards}.vue`、`desktop/src/components/ProviderSharePanel.vue`、`mobile/src/components/{AssistantSurface,AssistantMobileOverlay,ProviderImportPanel,ScanPanel}.vue`；验证模板 `assistant.md` |
| NSH 现状 | `shared/AssistantApp.tsx`、`components/{ChatScreen,MessageList,Composer,ToolCards,ProviderSettings,ProviderSharePanel,ProviderImportPanel,MemoryView,AuditView,SettingsPanel,OverlayBall}.tsx`、`shared/ui/{button,form,markdown,mascot,overlay,surface}.tsx`、`shared/store.ts` |
| 依赖 | G1 截图；G2（Nacre chat / thinking-orbs）；G3 卡片 |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 主面：对话流（消息气泡、Markdown、思考折叠、工具卡四档风险确认、急停） | `ChatScreen` / `MessageList` / `ToolCards` | 已有主流程；`FirstRunNotice` 已渲染（`ChatScreen` 365+） | 对照消息间距 / 气泡 / 工具卡 / 确认按钮布局与文案；补流式 / 停止 / 错误态视觉对照 |
| 输入区（多行输入、附件仅桌面、语音仅桌面、发送 / 停止、记忆注入提示） | `Composer.tsx` | 已有；桌面附件 / 语音，移动不渲染（H3） | 对照输入区高度 / 按钮位置 / 附件列表 / 语音波形与实时转写行 / 记忆注入条；移动输入安全区与键盘避让 |
| 设置抽屉 / 设置面板贡献面（供应商 / 通用 / 导出 / 分享） | `SettingsPanel` / `ProviderSettings` / `ProviderSharePanel` | 已有；贡献面窄白名单 | 对照设置分组、供应商卡片（G3 自适应）、模型字段、二维码分享确认 / 60s 销毁 |
| 供应商导入（移动粘贴导入；扫码 H4 不可用） | `ProviderImportPanel.tsx` | 已有 + 显式提示 | 对照导入摘要卡片、失败回滚文案、扫码禁用说明 |
| 记忆页（三视图 / 编辑 / 删除 / 过滤 / 清空） / 审计页 | `MemoryView` / `AuditView` | 已有 | 对照列表 / 分组 / 空态 / 清空确认；G3 卡片与统计条 |
| 全局浮层 `overlay`（旧：浮球 + QuickPanel 小窗可拖拽 / 展开 / 关闭 / 位置持久化） | `OverlayBall.tsx` | 仅渲染球体；注释已说明 NSH 宿主无「点击展开小窗 + 打开主面」通道 | 先探宿主 overlay surface 能力：可承载则实现 QuickPanel 等价小窗（拖动 / 展开 / 关闭 / 位置存储）；不可承载则登记 ⛔ 平台阻塞（宿主 overlay 展开 / 打开主面通道），不伪造点击行为 |
| 移动运行面（旧 `AssistantSurface` + `AssistantMobileOverlay`） | `mobile/App.tsx` + 共享 `ChatScreen` / `OverlayBall` | 共享主面已有；键盘避让 / 安全区待对照 | 对照旧移动顶栏 / 抽屉 / 安全区 / 键盘避让；移动语音与扫码保持显式不可用（H3/H4） |
| 吉祥物 / 思考状态动效（`NestMascot` 5 态） | `ui/mascot.tsx` + `mascot-state.ts` | 已有静态 / 基础状态 | 对照 Tauri 五态（idle / thinking / streaming / tooling / error）视觉与动效；可评估 `nsh-thinking-orbs@0.7.0`（G2 后） |

**实施任务**

1. G1 截图对照主面 / 设置 / 贡献面 / 记忆 / 审计 / 移动面（明 / 暗、桌面 1440×900 与移动 390 宽）。
2. 聊天与输入区逐项对齐（气泡、工具卡、附件、语音、确认框），补交互测试；G3 自适应改造设置与供应商卡片。
3. overlay 能力探测：与平台确认 overlay 是否存在可交互展开通道；若否，在 `DESIGN.md` 与 README 登记「QuickPanel 平台阻塞（宿主 overlay 交互 / 打开主面通道缺失）」，保留球体且不出假交互；平台补齐后再实现。
4. 动效：思考 / 流式 / 语音状态用 `Mascot` 或 `nsh-thinking-orbs`（G2 验证后），遵守 reduced-motion。
5. 真实宿主目验；移动 H3 / H4 / H7 记录；更新 `DESIGN.md` 验证记录（现有桌面 199 / 移动 3 项回归 + 新增）。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js`；`cargo test --offline`；`dev-host` 目验；截图对照与阻塞条目完整。

---

### 5.2 `auth-center`（桌面）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-21） |
| 认领路径 | `servers/auth-center/**` |
| Tauri 基线 | `servers/auth-center/desktop/src/components/{AuthCenterView,ConsumersCard,KeyCard}.vue`；验证模板 `auth-center.md`（F-01～F-09） |
| NSH 现状 | `shared/AuthCenterApp.tsx`（321 行，status / methods / consumers / keys 四卡）、`shared/{store,consumers,types}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2/G3 卡片 |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 页面外壳 / 服务属性 / 加载与错误态 | `AuthCenterApp.tsx` | 已有 | 对照页头、服务状态标签、加载 / 错误块布局 |
| 就位状态卡（状态 / 原因 / 重试） | `StatusCard` | 已有 | 对齐卡片内 label / 值 / 徽标排版；G3 自适应 |
| 认证方式卡（列表 / 可用状态） | `MethodsCard` | 已有 | 对齐行样式、可用 / 不可用徽标、空态文案 |
| 接入应用卡（消费方清单 / 状态 / surfaces） | `ConsumersCard` | 已有（声明式登记） | 对照表格 / 列表排版、状态徽标、刷新与错误态、计数 |
| 密钥代次卡（当前 / 上一代 / 轮换按钮 / 提示 / 错误） | `KeyCard` | 已有 | 对齐等宽字段、轮换确认 / 成功提示位置、按钮布局 |
| 只读性 / 页面边界 | 全页 | 已有（无编辑入口） | 逐项核对 F-09 只读边界；不新增页面 |

**实施任务**

1. G1 截图对照四卡（明 / 暗、1440×900 / 1280×800）；用 G3 自适应卡片栅格（宽 2 列 / 窄 1 列）重排。
2. 对齐标题、字段行、徽标、按钮、错误 / 空态与间距；图标统一（G2 后）。
3. 补 `nsh test` 交互：刷新、重试、轮换确认 / 成功 / 失败、消费方错误态；回归现有 10 项。
4. 真实宿主目验；更新 `DESIGN.md` 验证记录（现有 10 项 nsh test + 145 项 Rust 回归）。

**验收**：`nsh check` / `nsh test` / `node scripts/build.js` / `cargo test --offline`；`dev-host` 目验；截图一致。

---

### 5.3 `monitor`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-22；验收记录 `servers/monitor/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/monitor/INDEX.md`） |
| 认领路径 | `servers/monitor/**` |
| Tauri 基线 | 桌面：`components/{MonitorView,AlertPanel,HostProcessPanel,PlatformOverview,PluginInspector,RuntimeSignal,SystemPanel}.vue`；移动：`components/{MonitorView,HostProcessCard,MiniSignal,PluginCardMobile}.vue`；验证模板 `monitor.md`（F-01～F-12） |
| NSH 现状 | `shared/MonitorApp.tsx`、`components/{HeroCard,LedgerSection,PluginInspector,RuntimeSignal,PlatformOverview,SystemPanel,HostProcessPanel,AlertsSection}.tsx`、`shared/{store,alerts,platform,process,view}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2（nsh-o11y / Nacre StatCard）；G3 卡片；旧提供方监控面板平台无契约 |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 页头 / 实时刷新 / KPI Hero 卡 | `HeroCard` | 已有 | 对照 KPI 卡布局、数值强调、`unavailable` 提示；G3 自适应（桌面多列 / 移动单列） |
| 插件台账（列表 / 过滤 / 选中） | `LedgerSection` | 已有 | 对照表格列宽、过滤控件、行选中、空 / 错误态；评估 nsh-ui-sdk table 或 Nacre QueryTable 行为 |
| 插件详情（指标 / 配额 / 调用 / Trap / 背压） | `PluginInspector` | 已有（513 行） | 对照详情分块、指标行、进度条 / 徽标、未知指标说明；若有时序图用 `nsh-o11y@0.3.0` 对齐 Tauri 视觉 |
| 平台总览 / 系统面板 / 宿主进程面板 | `PlatformOverview` / `SystemPanel` / `HostProcessPanel` | 已有 | 对照卡片分组、字段排布、移动版（`HostProcessCard` / `PluginCardMobile` / `MiniSignal`）密度与换行 |
| 预警与阈值（设置 / 列表 / 通知状态） | `AlertsSection` | 已有 | 对照阈值表单 / 开关 / 预警行、触发态；移动通知能力说明 |
| 运行时信号 | `RuntimeSignal` | 已有 | 对照信号条 / 状态点样式 |
| 旧「提供方自定义监控面板」 | — | 宿主无 `mountMonitorPanel` 装载契约，未渲染 | 登记为平台阻塞（不恢复，不造假页签） |
| 旧多任务预览 | — | NSH 契约退役 | 不纳入（同 §0 非目标） |

**实施任务**

1. G1 截图对照桌面 + 移动（明 / 暗；1440×900 / 1280×800 / 移动 390 宽）。
2. 用 G3 卡片规范重排 KPI / 总览 / 预警 / 移动卡片；图表 / 指标可视化评估 `nsh-o11y@0.3.0` 与 `Plot` 的视觉一致性。
3. 台账 / 详情交互对齐（过滤、选中、空 / 错误态、插件指标不可用标记），补 `nsh test`。
4. 真实宿主目验（指标快照可用时）；移动真机 H7 记录；`DESIGN.md` 记录截图对照与平台阻塞。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js` / `cargo test --offline`；`dev-host` 目验；Tauri 截图一致。

---

### 5.4 `net-config`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已对齐 · 2026-12-22） |
| 认领路径 | `servers/net-config/**` |
| Tauri 基线 | 桌面：`components/{NetConfigView,WanPolicyCard}.vue`；移动：`components/NetConfigView.vue`；验证模板 `net-config.md`（F-01～F-10） |
| NSH 现状 | `shared/NetConfigApp.tsx`、`components/{Overview,RelaySection,DeploySection,ImportSection,ProbeSection,WanPolicySection}.tsx`、`shared/{store,logic,relay/*}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2/G3 卡片；H4 移动扫码（阻塞） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 当前配置总览 | `Overview.tsx` | 已有 | 对照配置状态摘要与快捷入口布局；G3 自适应 |
| 中继配置（导入 / 保存 / 清除 / 探测） | `RelaySection.tsx` | 已有 | 对照表单 / 状态展示 / 地址分块；复制走 NSH Clipboard（已声明 capabilities.clipboard） |
| 部署文本（生成 / 复制 / **下载 compose**） | `DeploySection.tsx` | 已有；**「下载 compose」硬编码报失败**（`downloadFailed.set(true)`） | **恢复 Tauri 功能**：改用 `HostBridge.saveFile`（`host.save_file` 已被 news/assistant 使用）；在 `desktop/nsh.json`（及需要时 `mobile/nsh.json`）的 `capabilities.host` 加 `host.save_file`，核对权限与调用点一一对应；成功 / 取消 / 失败三态与 Tauri 文案一致 |
| 地址导入（文本 / 分享链接；移动扫码） | `ImportSection.tsx` | 已有文本 / 链接解析；移动扫码显式不可用 | 保持扫码显式说明（H4）；对照导入成功 / 失败 / 预览布局 |
| 连通性探测 | `ProbeSection.tsx` | 已有 | 对照探测结果 / 错误 / busy 状态样式 |
| WAN 访问注册表 | `WanPolicySection.tsx` | 已有 | 对照表 / 卡片行、开关 / 状态、空态；移动单列堆叠 |
| 移动端整体 | `NetConfigApp` / 共享组件 | 已有 | 对照移动单列布局、触控 44pt、粘贴导入引导 |

**实施任务**

1. G1 截图对照桌面 + 移动（明 / 暗）。
2. 修复 / 恢复 compose 下载（`bridge.saveFile` + `capabilities.host` 同步 + 失败可见），补 `nsh test` 断言 `host.save_file` 调用与取消 / 失败路径。
3. G3 自适应卡片重排总览 / 部署 / 注册表卡片；统一图标（G2 后）。
4. 核对文案、复制反馈、探测结果排版；移动 H4 记录；真实宿主目验。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js` / `cargo test --offline`（35 项回归）；`dev-host` 目验；截图一致。

---

### 5.5 `speech`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（源码级已对齐 · 2026-12-22；验收见 `servers/speech/DESIGN.md`，截图索引 `.scratch/2026-12-21-ui-parity/shots/speech/INDEX.md`） |
| 认领路径 | `servers/speech/**` |
| Tauri 基线 | 桌面：`desktop/src/views/SpeechView.vue`；移动：`mobile/src/components/{SpeechSurface,ScanPanel}.vue`（无独立 verification 模板，按源码 + §2 截图） |
| NSH 现状 | `shared/SpeechApp.tsx`（约 1018 行，共享桌面 / 移动）、`shared/{store,logic,form,validation,qr,speechShare}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2/G3 卡片；H3 移动录音、H4 扫码（阻塞） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 远端供应商配置（讯飞 RTASR / OpenAI 兼容 / 就绪探测 / 凭据） | `SpeechApp` 对应分区 | 已有 | 对照表单字段顺序、已保存占位、开关、错误提示排版；G3 自适应卡片（桌面宽屏分组 / 移动单列） |
| 桌面诊断录音（开始 / 停止 / 100ms 拉取 / 实时文本定稿区分 / 任务轮询） | `SpeechApp` 诊断分区 | 已有 | 对照录音状态视觉、实时文本区、错误 / 重试；`setActive(false)` 暂停行为回归 |
| 桌面分享二维码（风险确认 / 60s 销毁 / 关闭 / 复制链接） | `SpeechApp` + `qr.ts` Canvas | 已有 | 对照确认框 / 二维码卡片 / 倒计时视觉、按钮位置 |
| 记录列表（元数据 / 结果） | `SpeechApp` 记录分区 | 已有 | 对照行布局、空态、加载 / 错误态 |
| 移动面（粘贴分享链接导入 / 记录 / 页内测试录音显式不可用 / 扫码显式不可用） | `SpeechApp` 移动分支 | 已有 + 显式说明 | 对照移动单列布局、触控 44pt、导入成功 / 失败反馈；H3 / H4 说明与 Tauri 缺口口径一致 |
| 页面外壳 / Toast / 保存成功提示 | `SpeechApp` | 已有 | 对照位置与时长（4s） |

**实施任务**

1. G1 截图对照桌面 + 移动（明 / 暗；移动 390 宽若能跑）。
2. G3 自适应卡片重排配置 / 记录 / 二维码区；统一图标（G2 后）。
3. 逐项对齐 Tauri `SpeechView` 的字段、按钮、提示文案与视觉；补交互测试（诊断录音启停 / 事件、二维码 60s 销毁、导入失败回滚、移动不可用说明）。
4. 真实宿主目验；H3 / H4 / H7 记录；更新 `DESIGN.md`（现有桌面 28 / 移动 25 项回归）。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js` / `cargo test --offline`（18 / 46 回归）；`dev-host` 目验；截图一致。

---

### 5.6 `vision`（桌面 + 移动）

| 项 | 内容 |
| --- | --- |
| 当前是否正在实施 | 否（已跳过 · 2026-12-22 用户指示跳过，保持现状；工作树内未提交改造保留待后续 owner） |
| 认领路径 | `servers/vision/**` |
| Tauri 基线 | 桌面：`desktop/src/views/VisionView.vue`；移动：`mobile/src/components/VisionSurface.vue`（无独立 verification 模板，按源码 + §2 截图） |
| NSH 现状 | `shared/VisionApp.tsx`、`components/{ModeCard,LocalCard,RemoteCard,TestCard,RecordsCard}.tsx`、`shared/{store,form,format,labels,errors,credentialKey}.ts`、`shared/ui/**` |
| 依赖 | G1 截图；G2/G3 卡片；图片选择受 SDK `fs_read` 文本限制（显性提示） |

**逐屏对照（初始）**

| Tauri 界面 / 区块 | NSH 对应 | 现状 | 待办 |
| --- | --- | --- | --- |
| 模式卡（auto / local-only / remote-only + 说明） | `ModeCard.tsx` | 已有 | 对照分段控件 / 说明文案 / 当前通道状态；G3 卡片 |
| 本地通道卡（Ollama 地址 / 模型 / 探测；移动端显式不可用） | `LocalCard.tsx` | 已有；移动显式 `vision-local-unavailable` | 对照字段排版、探测状态、禁用说明 |
| 远端通道卡（供应商 / Base URL / API Key 掩码 / 模型 / 探测） | `RemoteCard.tsx` | 已有 | 对照供应商选择、凭据占位、字段间距、错误行；G3 自适应（桌面双列 / 移动单列） |
| 测试识别卡（选图 / 提示词 / 结果 / 记录） | `TestCard.tsx` / `RecordsCard.tsx` | 已有；选图受平台限制（SDK HostFs 只返回 UTF-8 文本；picker 未装配时 `pick-unavailable`） | 对照选图区 / 结果预览 / 错误分类文案；保持显性限制说明；平台就绪后恢复二进制读图 |
| 记录列表 | `RecordsCard.tsx` | 已有 | 对照行布局 / 空态 / 清空操作 |
| 页面外壳 / 保存与探测 busy / 就绪徽标 | `VisionApp` | 已有 | 对照标题层级、徽标颜色 token、按钮位置 |

**实施任务**

1. G1 截图对照桌面 + 移动（明 / 暗；移动 390 宽）。
2. G3 自适应卡片重排：桌面双列配置（本地 / 远端）→ 窄窗单列 → 移动单列；记录 / 测试卡布局对齐。
3. 逐项对齐 Tauri 字段 / 文案 / 错误态；补交互测试（通道切换、探测失败、选图不可用提示、记录）；统一图标（G2 后）。
4. 真实宿主目验；记录 SDK 选图限制与 H7；更新 `DESIGN.md`（现有双端 27 项回归）。

**验收**：双端 `nsh check` / `nsh test` / `node scripts/build.js` / `cargo test --offline`（桌面插件 20 / 移动 21 回归）；`dev-host` 目验；截图一致。

---

## 6. 共享前置与全局任务（先做，避免 12 个 owner 重复踩坑）

| 编号 | 任务 | 当前是否正在实施 | 认领建议 | 具体工作 | 退出标准 |
| --- | --- | --- | --- | --- | --- |
| G1 | Tauri 基线截图归档 | 否（已对齐 · 2026-12-22） | 协调者 / 环境可用者 | 按 §2 准备 Tauri 两棵 worktree 的依赖与宿主；逐 app 截图并写 `INDEX.md`（Tauri 源组件 ↔ 截图 ↔ NSH 页面 / testID） | 12 个端点齐全（预览页法；Tauri 宿主窗口未起、Tauri 移动端未截记 H7）；各端点 `INDEX.md` 已写 |
| G2 | 社区组件接入探针与规范口径 | 是（当前会话 · 2026-12-22 · `.scratch/2026-12-22-g2/**` 临时探针目录 · 主工作树） | 单一 owner（与 G1 并行） | 按 §3.2 在临时 app / 单 app worktree 验证：`shadcn-nsh@v0.20.x` copy-in（Card/Button/Tabs）；`nsh add nsh-flow@0.1.x`、`nsh add nsh-o11y@0.3.0`、`nsh add github:aningdev/shadcn-nsh --tag v0.20.0`、`nsh add github:brookqin/nsh-thinking-orbs@0.7.0` 中的候选；Nacre / nsh-ui-sdk / nsh-icon / nsh-system-controls 依需验证；记录 `nsh check` / `nsh test` / `node scripts/build.js` / `just lint` / 打包结果 | findings 文档（可另建 `docs/plans/2026-12-21-ui-parity-findings.md`）；获准的库 + 精确版本 + 使用范围；`AGENTS.md` / `docs/FRONTEND.md` 依赖口径更新（若采用 nshm） |
| G3 | 自适应卡片 / 栅格参考实现 | 否（已对齐 · 2026-12-21） | 已由 `latency-bench` owner 兼（原建议：`latency-bench` 或 `auth-center`） | 在 `shared/ui/` 落地 `Card` 系列 + `CardGrid`（token 绑定、宽度断点、长文本、底部操作区），配 1 个页面示例与无头宽度测试 | 三档宽度（1440 / 1280 / 移动 390）明暗截图无溢出；`nsh test` 覆盖换行；其它 app 可按同一 API 拷贝引用 |

补充全局约束（所有 owner 遵守）：

- 当前仓库使用 **NSH 0.9.0**；`nsh.json` 暂无 `dependencies`。G2 未通过前不要自行加 nshm 依赖或改 `nsh.lock`。
- `shared/ui/` 是每个 app 的**唯一组件入口**：页面不得直接 import `nsh/base` 控件或社区库（除 `Editor` / `TextView` / `Terminal` / `Plot` 等原生内容组件可经 `ui` 包装）；新样式先在 `ui` 层加 variant。
- 统一图标家族后再替换（G2 验证 `nsh-icon`），不要混用手绘 glyph、emoji、字符图标。
- 高风险 / 长列表交互保持 `List` 虚拟化与 `onActiveChange(false)` 暂停；高频事件（file-transfer / bedcode 终端）保持 store 批处理。
- 修改 `nsh.json` 的 `capabilities.host` 必须与 `plugin.json.permissions` 及实际调用点一一对应；改完同步跑 `scripts/lib/sdk-bin/bin/manifest-validate.js`（如适用）与该 app `nsh test`。

---

## 7. 建议批次与并行排程（资源有限时参考）

| 批次 | 可并行认领 | 先决条件 | 说明 |
| --- | --- | --- | --- |
| 0 | G1、G2（可由同一人或两人并行） | 现有脏工作树先收口提交 / 各用独立 worktree | 截图与组件探针是所有 app 的共同输入 |
| 1 | `latency-bench`、`lanbitou`、`auth-center`、`net-config`（+ G3 由其中一个 owner 兼） | G1/G2；G3 参考实现 | 体量最小，先跑通「截图对照 → 改 ui → 无头测试 → dev-host 目验」模板；net-config 顺带修 compose 下载 |
| 2 | `news`、`ai-chatbox`、`monitor`、`vision`、`speech` | G1/G2/G3 | 每个 owner 独立目录；news / ai-chatbox 有双端验证要求 |
| 3 | `file-transfer`、`assistant` | G1/G2/G3 | assistant 的 overlay QuickPanel 先做平台能力探测；file-transfer 双端组件最多 |
| 4 | `bedcode` B1–B8（先 B1 收口共享层，再 B2–B7 并行，B8 文档收口） | G1/G2/G3 + B1 冻结 `ui`/`store`/`i18n` | B4 / B5 / B6 工作量最大，可再按「只读展示 / 编辑交互」拆更小单，但路径必须互斥 |

并行注意：

- 每个 owner 只改自己认领的目录；跨 app 的 `shared/` 组件变更走 G3 或协调者合入，不在 feature 分支改。
- 同一 app 的 `shared/store.ts`、`shared/ui/**` 与 i18n 文件只允许一个 owner 写；其它子域 owner 提需求。
- 每完成一个端点，把 §1 看板行改为 `☑ 已对齐（日期）`，并在 §10 变更记录追加一行；同时更新该 app 的 `DESIGN.md`、`README.md`（如需）与截图索引。

---

## 8. 平台阻塞 / 已退役面（不阻塞其他界面工作）

| 编号 | 能力 / 缺口 | 影响端点 | 本轮处理 | 状态 |
| --- | --- | --- | --- | --- |
| A2 | 多窗口 / bareWindow 未接（旧 `WebviewWindow` 独立终端窗口） | bedcode B6 / B8 | 主面内终端页面继续；独立窗口入口显式不可用；平台就绪后补 `nsh/desktop` 多窗口 | 平台阻塞 |
| A3 | 系统通知（桌面 `host-real` 未装配 notify 能力域） | file-transfer、bedcode | 应用内弹窗 / toast 继续；设置页保留显性「系统通知不可用」 | 平台阻塞 |
| A5 / H4 | 移动相机扫码 | file-transfer 移动、bedcode 移动、assistant 移动、net-config 移动、speech 移动 | 保留粘贴 / 手工输入路径 + 显式不可用说明；不伪造扫码 | 平台阻塞 |
| A8 | 浏览器渲染抓取（news 原文快照） | news 详情 | 原文切换保持禁用 + 说明；不调用 `news.capture-page` | 平台阻塞 |
| H3 | 移动宿主无插件音频采集 | speech 移动、assistant 移动 | 页内测试录音 / 语音入口显式不可用；桌面语音按既有能力 | 平台阻塞 |
| H7 / A6 | Android 嵌套 `AppView` 与移动宿主能力未就绪 | 所有双端 app 的移动真机验收 | 做到 `nsh check` / `nsh test` / 构建并在文档标注；不冒充真机通过 | 平台阻塞 |
| 平台契约 | 旧 `mountPreview` 多任务预览面退役 | 全部（旧桌面 app 都有） | 不恢复（§0 非目标） | 已退役 |
| 平台契约 | 旧提供方自定义监控面板（`mountMonitorPanel`） | monitor | 不渲染页签，README / DESIGN 写明 | 已退役 / 阻塞 |
| 平台通道 | assistant `overlay` 只有球体槽位，无「展开小窗 / 打开主面」通道；贡献面白名单只有 `app.invoke` / storage | assistant | 先探测；不可用则登记阻塞，不做假点击 | 待探测 |
| 平台能力 | `TextView` 代码高亮固定 token 色板（无法按 `codeTheme` 切换） | ai-chatbox（旧 6 档主题）；lanbitou / bedcode 代码块 | 评估 `nsh-gpu-lexer`（G2）；不可行则显式记录差异并提交平台诉求 | 待探针 |
| 平台能力 | `Editor` / `Terminal` 固定色板、字体 / 字间距 / web-links 限制；`Terminal.write` 仅 string | lanbitou、bedcode | 已收敛可用选项（不提供假选项）；`nsh-ghostty` 需 NSH 0.10，记为升级后候选 | 已知约束 |
| 平台能力 | 宿主 JS 运行时未启用 `nsh-platform-linux` 0.9.0 的 `crypto` feature（宿主 Cargo features 仅 `js`/`svg`/`net`/`updater`）→ 真实宿主无 `crypto` 全局 / 模块（`getRandomValues` / `subtle` 不可用） | assistant（加密初始化 / 流式 streamId / 工具审计摘要）、speech / vision（凭据 nonce） | 不引入弱随机源降级；assistant 主面显示本地化平台说明（`assistant.crypto.errorPlatform`），待平台启用 `crypto` feature 重建后复验 | 平台阻塞（2026-12-22 真实宿主发现） |
| SDK 限制 | `HostFs::fs_read` 只返回 UTF-8 文本；桌面 picker 未装配时 `pick-unavailable` | vision | 界面显性提示；G2 环境确认宿主装配情况；平台修复后恢复 | 平台阻塞 |
| 宿主能力 | net-config compose 下载 | net-config | **不是平台阻塞**：`HostBridge.saveFile` / `host.save_file` 已可用（news / assistant 在用），本轮直接修 | 可应用侧修复 |

---

## 9. 待拍板事项（含推荐默认）

1. **社区组件接入形态**：推荐「单件 copy-in（shadcn-nsh v0.20.x 的 Card/Button/Tabs 等 → 各 app `shared/ui`，零运行时依赖） + 大库 pin 版本 nshm（nsh-flow 0.1.x / nsh-o11y 0.3.0 / Nacre 等）」；同时把 AGENTS / FRONTEND 的「只依赖 NSH 与仓内 shared」口径改为允许 G2 批准清单。请 G2 后由协调者确认。
2. **是否升级 NSH CLI 到 0.10**：升级可解锁 shadcn-nsh 最新版、nsh-ghostty、nsh-longbridge、nsh-graph、nsh-fonts，但牵动平台宿主与全部 app 重建。**推荐本轮锁 0.9，不升级**；把升级作为独立跨仓议题单列。
3. **当前脏工作树处理**：推荐由协调者先把 12-21 的 `shared/ui/` 拆分与文档改动提交为基线（或明确保留在主干分支由各 worktree 继承），再开放并行认领，避免工作树互相覆盖。
4. **`nshm` 依赖的仓库口径**：若 G2 采用 nshm，需明确 `nsh.lock` 入库、版本升级流程与离线构建验证责任；推荐纳入「共享前置」统一管理，app owner 不改版本。

---

## 10. 变更记录（认领 / 完成日志）

| 日期 | 事项 | 变更 |
| --- | --- | --- |
| 2026-12-21 | 计划创建 | 首次登记 12 个 app/service + G1–G3；核对 15:20 工作树，无进行中的 UI 对齐认领（全部标记「否（待认领）」）；记录社区组件 NSH 0.9 兼容选型与 Tauri 基线截图流程 |
| 2026-12-21 | 认领 `latency-bench` + G3 | 认领 `latency-bench`（桌面）与 G3（自适应卡片 / 栅格参考实现，由该 owner 兼）；开始逐屏对照 Tauri `BenchView.vue`、落地 Card/CardGrid 参考实现与 G2 copy-in 子集探针 |
| 2026-12-21 | 完成 `latency-bench` + G3 | G3 参考实现落在 `apps/latency-bench/shared/ui/card.tsx`（Card 系列 + CardGrid，onLayout 断点 ≥1100/≥760，默认 3/2/1，档位区 4/2/1）+ `segmented.tsx`（ToggleGroup/Toggle 分段）；`BenchApp` 重排档位区 / 结果区并保持 14 项 `nsh test`、`nsh check`、`node scripts/build.js`、`cargo test --offline`(5)、`biome lint` 0 error、scripts 单测 126 项通过；真实宿主三档宽度 × 明暗截图与 Tauri 基线截图入 `.scratch/2026-12-21-ui-parity/shots/latency-bench/`（含 `INDEX.md`）；G2 copy-in 子集探针记入 `docs/plans/2026-12-21-ui-parity-findings.md`（G2 其余 nshm 探针待认领，G1 仅完成本 app 基线）。备注：自动 `test-host` 交互步被宿主无关授权弹窗遮挡，隔离宿主已手工目验通过；场景点击坐标同步为 `[180,213]` |
| 2026-12-21 | 认领 `auth-center` | 认领批次 1 的 `auth-center`（桌面服务，`servers/auth-center/**`，主工作树）；开始按 Tauri `AuthCenterView.vue` / `ConsumersCard.vue` / `KeyCard.vue` + `style.css` 逐屏对照，并补该端的 G1 基线截图（预览页法，同 `latency-bench` 先例） |
| 2026-12-21 | 完成 `auth-center` | Tauri 基线（`AuthCenterView.vue` / `ConsumersCard.vue` / `KeyCard.vue` 旧挂载包在预览页实跑）与 NSH 真实宿主 6 张截图（1440×900 / 1280×800 / 390×844 × 明暗）入 `.scratch/2026-12-21-ui-parity/shots/auth-center/`（含 `INDEX.md`）；`AuthCenterApp.tsx` 按 Tauri 重排：全宽顶栏分隔线 + 1080 内容列（≤720pt 页边距 32→18、元信息列距 32→18）、无边框 `bg-card` 卡片（18/20/20 内边距）、`bg-hover` 药丸状态 / 标签、认证方式 `auto-fill minmax(200px,1fr)` 栅格、错误条内联下划线重试链、密钥代次数 18px 等宽 + warning-ink 提示条、轮换按钮改 outline；`theme.json` 补 `radius-card` / `radius-button` / `radius-tag`；`shared/ui` 的 Card / Button / Tag / StateTag / MetaItem / ErrorNotice 同步；`nsh test` 12 项（新增认证方式栅格 4 列→390pt 单列、1080 内容宽 + 390 窄窗 18pt 边距 + 副标题换行 2 项）、`nsh check`、`nsh build`、cargo `wasm32-wasip3` release（wasm hash 不变 `5447a038…`）、`cargo test --offline` 145 项、`biome lint` 0 error、scripts 单测 126 项通过；`scripts/nsh-host-integration.mjs` 启动等待补等 `host startup chain complete` 后 `--only=auth-center` **PASS 1/1**。备注：本会话直接执行 `node scripts/build.js` 被运行环境 `CHAT_REFERENCE_PROTECTED` 拦截，以等价三步（`nsh build` → cargo wasm release → 复制产物 + 注入 `wasmHash`）验证；Tauri 宿主窗口实跑待 G1 |
| 2026-12-21 | 认领 `net-config` | 认领批次 1 的 `net-config`（桌面 + 移动服务，`servers/net-config/**`，主工作树）；恢复「下载 compose」（`HostBridge.saveFile` / `host.save_file` + `capabilities.host` 同步）并按 Tauri `NetConfigView.vue` / `WanPolicyCard.vue` + `style.css` 逐屏对照，补该端 G1 基线截图 |
| 2026-12-22 | 完成 `net-config` | Tauri 基线（`NetConfigView.vue` / `WanPolicyCard.vue` 旧挂载包预览实跑：1440×900 / 1280×800 明暗 + 390 明 + 空态）与 NSH 真实宿主 6 张截图（1440×900 / 1280×800 / 390×844 × 明暗，预置 relay + wanPolicy 配置态）入 `.scratch/2026-12-21-ui-parity/shots/net-config/`（含 `INDEX.md`）；**恢复「下载 compose」**：`bridge.saveFile` → `host.save_file`（双端 `nsh.json` 的 `capabilities.host` 加 `host.save_file`），成功 / 取消 / 失败三态（新增 `relay.deploy.downloaded` / `downloadCancelled` 文案），`nsh test` 断言调用参数 / 取消 / 失败 / 恢复成功；**修真实宿主无 WebCrypto**：宿主 `globalThis.crypto` undefined 且无标准 `crypto` 模块，`relayImport` 指纹复算改纯 TS SHA-256（`shared/relay/sha256.ts`；此前真宿主读已保存配置必报指纹不一致）；按 Tauri 重排：bg-card 顶栏 + 1200 内容列（≤720 边距 16）、三列概览（≤640 堆叠）、0.9/1.1 两栏（≥900 内容盒）、边框卡片 + hover border-strong、折叠分区（`Collapsible` + `Button`）、auto-fit 220px 元信息栅格、`Tag` 状态点 / `StatePill` / `StatusText`、模式条、等宽多行输入、WAN 行与失效区、空态 + 圆环图标、确认框 `danger-solid`；`theme.json` 补 `radius-card` / `radius-button` / `radius-tag` / `primary-light`；桌面 `nsh test` 40 项（新增下载三态 + 断点布局 + 折叠分区 3 项）、移动 17 项、`nsh check` / 双端 `nsh build`、`cargo test --offline` 35 项、biome 0 error、scripts 单测 126 项通过；`nsh-host-integration --only=net-config` **PASS 1/1**。备注：本会话直接执行 `node scripts/build.js` 被运行环境 `CHAT_REFERENCE_PROTECTED` 拦截，以等价 `nsh build` + 复制产物 + `wasmHash` 校验完成；Tauri 宿主窗口实跑待 G1；Tauri 移动端独立视图未截（H7 记录） |
| 2026-12-22 | 跳过 `vision` | 按用户指示跳过 `vision`（保留工作树内未提交改造，看板改回待认领），开始实施 `ai-chatbox` |
| 2026-12-22 | 完成 `ai-chatbox` | Tauri 基线（`ChatView` / `ChatMessage` / `ChatInput` / `ConversationList` / `ProviderConfigPage` / `ProviderForm` / `AppSettingsSection` 旧挂载包预览实跑：1440×900 / 1280×800 明暗 + 设置 / 模板 / 表单 / 空态 / 无供应商）与 NSH 真实宿主截图（1440×900 / 1280×800 × 明暗 + 设置 / 模板 / 表单 / 空态 / 无供应商，预置供应商 / 会话 / 消息 / reasoning / usage 种子）入 `.scratch/2026-12-21-ui-parity/shots/ai-chatbox/`（含 `INDEX.md`）；按 Tauri 重排：侧栏 208 / 折叠 36、顶栏标题 + 齿轮按钮、移动顶栏图标化、抽屉 288、输入区圆角容器 + 模型 chip + 32 / 40px 圆形发送 / 停止、用户消息白底气泡 + 人形头像、思考块浅色折叠条、模板 2 列 92px 卡、设置页 768 内容列 + 48px 行高 + 紧凑步进器 / 行内滑块、版本更新单行卡；`shared/ui` 新增 `RoundIconButton` / `NumberStepper` / `InlineSlider` / `SelectField variant="chip"` / 8 个绘制图标；`nsh test` 桌面 25 / 移动 16 项、`nsh check` 双端、双端 `node scripts/build.js`、`cargo test --offline` 桌面 15 / 移动 17 项通过；已知差异：代码主题平台阻塞、品牌图标以首字头像替代、操作按钮常显（group-hover 不生效）、表单输入 44px vs Tauri 38px、移动真机 H7 |
| 2026-12-22 | 完成 `news` | Tauri 基线（`NewsView` / `NewsCard` / `HotBoardPanel` / `DetailPage` / `SettingsPanel` 旧挂载包预览实跑：1440×900 / 1280×800 明暗 + 390 明）与 NSH 真实宿主截图（1440×900 / 1280×800 × 明暗，预置 circles / sources / items / hot_board 种子）入 `.scratch/2026-12-21-ui-parity/shots/news/`（含 `INDEX.md`）；按 Tauri 重排：顶栏三列居中文字分段 + 32px 图标按钮（移动三等分 tabbar）、680px 信息流列（feed note / 配额条 / 文字 chip / 无边框卡片：未读 3px 竖条、16px 标题两行、14px 摘要、已读淡化、星标）、760px 热榜（28px 药丸 chip、24px 排名、指标右对齐）、760px 详情（26px 标题、下划线文字动作 + 实心主操作、来源块）、设置页 168px 竖排页签 + 760px 内容列；`theme.json` 补 `radius-card` / `radius-button` / `radius-tag`；`shared/ui` 新增 `link` 变体与 `IconButton`、Card / Notice / EmptyState 去边框；`nsh test` 桌面 19 / 移动 11 项、`nsh check` 双端、双端 `node scripts/build.js`、`cargo test --offline` 29 项、biome lint 0 error 通过；移动真机 H7、原文快照 A8 显式记录 |
| 2026-12-22 | 认领 `monitor` | 认领批次 2 的 `monitor`（桌面 + 移动服务，`servers/monitor/**`，主工作树）；按 Tauri `MonitorView.vue` / `style.css` 逐屏对照，并补该端 G1 基线截图（预览页法） |
| 2026-12-22 | 完成 `monitor` | Tauri 基线（`MonitorView` / `PlatformOverview` / `HostProcessPanel` / `PluginInspector` / `RuntimeSignal` / `SystemPanel` / `AlertPanel` 旧挂载包预览实跑：1440×900 / 1280×800 明暗 + 390×844 明暗 + 滚动段落）与 NSH 真实宿主 6 张截图（1440×900 / 1280×800 / 390×844 × 明暗，另滚动段落与暗色 1280）入 `.scratch/2026-12-21-ui-parity/shots/monitor/`（含 `INDEX.md`）；按 Tauri 重排：WASMNEST 顶栏；primary 墨色 Hero（44–62px headline、实时点 / 更新时间 / 对比色刷新按钮、错误条、透明底 150px 信号图、30px 五列 vitals）；无边框 `bg-card` 30px 分区标题；总览 / 宿主进程 4 卡栅格（≤1024 两列、≤760 单列、占用前三 / 明细行 / 水位条）；台账 0.78/1.22 两栏（≤1024 单列且台账→详情→宿主维度）、筛选药丸、选中左 3px 条、4px 水位条；详情 30px 名称 / 34px 内存 / 20px 小节 / 3 列调用数字 / 2 列授权总线 / 配额折叠；`bg-muted` 宿主维度卡；预警左 3px 状态条白卡 + 默认收起的阈值设置（2 列设置栅格）；`Disclosure` 改 `If` 条件渲染修复 NSH 0.9 `Collapsible` 关闭时内容仍在树中（默认展开）问题；`theme.json` 双端补 `radius-card` / `radius-button` / `radius-tag`；桌面 `nsh test` 15 项（新增宽窄栅格 / 两栏转单列 / 默认折叠断言）、移动 11 项、双端 `nsh check`、`nsh build`、`cargo test --offline` 2 / 1 项通过；`nsh-host-integration --only=monitor` **PASS 1/1**。备注：`node scripts/build.js` 被运行环境 `CHAT_REFERENCE_PROTECTED` 拦截，以等价 `nsh build` + 复制产物 + 注入 `wasmHash`（`3b344496…`）验证；`biome` 不在本机 PATH，未跑 `just lint`；Tauri 宿主窗口实跑待 G1；Tauri 移动端未截与真机受 H7 阻塞；旧提供方监控面板平台阻塞保留 |
| 2026-12-22 | 完成 `file-transfer` | 桌面 / 移动逐屏对齐：桌面顶栏对端 pill + 图标按钮组、共享目录表格（面包屑 / 表头 / 复选列 / 文件类型图标 / 行选中）、队列四页签 + 方向徽章；移动 AppHeader + 三页签横滑 + SummaryBar + 常驻发送条 + BottomNav 四图标、扫描雷达与空态图标卡；新增 `FileTypeIcon` / `MobileChrome`，`theme.json` 补 `radius-card/tag/button/nav`；`nsh test` 桌面 11 / 移动 13 项、双端 `nsh check`、双端 `node scripts/build.js`（wasmHash `192e6884…` 不回归）、biome 0 error 通过；A3 通知 / H4 扫码 / H7 真机显式保留，Tauri 截图待 G1 |
| 2026-12-22 | 完成 `assistant` | 桌面 / 移动逐屏对齐：侧栏 232 + 会话选中条、800px 消息列与用户气泡、四档工具卡、20px 输入卡 + 圆形附件/发送、设置抽屉与贡献面、记忆/审计 nest-page；移动 280 抽屉 + 安全区/键盘避让、44pt 圆形操作、overlay 品牌球；新增 `glyph.tsx` 与 `RoundIconButton` / `IconButton` / `Chip`；`nsh test` 桌面 203 / 移动 4 项、双端 `nsh check` / `node scripts/build.js`（wasmHash `448fd4f6…`）、biome 0 error 通过；overlay QuickPanel 经宿主 allowlist 核实为平台阻塞（球体不伪造点击）；H3/H4/H7 记录，Tauri 截图待 G1 |
| 2026-12-22 | 完成 `speech` | 桌面 / 移动逐屏对齐：1180 内容列、卡片式供应商/语种单选、诊断录音电平条与定稿区分、分享二维码风险确认 + 60s 销毁、记录表格；移动就绪状态卡 + 粘贴导入 + 48px 分段与 ≥44pt 触控；`theme.json` 补 `radius-card/button`；`nsh test` 桌面 30 / 移动 28 项、双端 `nsh check` / `node scripts/build.js`（wasmHash `7534639b…` / `2d0b3f69…`）、biome 0 error 通过；H3/H4/H7 显式保留，Tauri 截图待 G1 |
| 2026-12-22 | `bedcode` B4–B7 实施 | **B4 编排**：列表三分区 / 筛选 / 创建 / 行卡，详情摘要 / 预算 / 门控收件箱 / 检查点 / 参与者 / 计划 JSON 编辑 / 自绘工作流图 / 执行流水线 / 时间线 / 证据；**B5 项目工作台**：列表排序筛选 / 新建改名移除，工作台多标签文件区 + 文件树懒加载 / 查找 / 大纲 / 跳定义 / Diff / Git 提交图 / Run tiles / 结构化诊断 / 代码查看设置；**B6 终端**：标题栏 / 状态栏 / 工具栏 / 设置面板（主题与背景图显式不可用）/ 任务队列弹窗 / A2 独立窗口显式禁用；**B7 移动**：终端 QuickBar / `/` 补全 / 快捷键 / 首次引导 / 底部 sheet / 任务选择，移动任务四分区 + 预设工具箱 + 定时任务 + 历史、文件浏览与查看命令缺失显式不可用；`nsh test` 桌面 143 / 移动 114 项、双端 `nsh check` / `node scripts/build.js`（wasmHash `0d3bdea8…` / `7a3f125a…`）、biome 0 error 通过；剩余 B2 配对 QR、B3 Agent 视觉细节、B8 文档收口与 G1 截图 |
| 2026-12-22 | 完成 `bedcode` B2/B3 + B8 收口 | **B2**：桌面设备中心改顶层「设备配对 / 设备列表」分页（网络信息条 / 配对码倒计时 / NSH Canvas 二维码可关闭 / 隧道卡 / 设备与历史行卡），移动配对保留手输码 + 生物识别说明、扫码 H4 显式降级、连接历史 BottomSheet / LoadingDialog；**B3**：统计分区按 Tauri 重排（KPI 六卡 / 指标选择 / 趋势 Plot / 节奏热力 / CLI 占比环 / 项目与模型排行 / 适配器降级 / 清空），概览 CLI 卡片栅格化，备份 / 还原 / 卸载 / Node 移除弹窗版式对齐；**B8**：`apps/bedcode/DESIGN.md` §9 平台阻塞项总表（A2/A3/H3/H4/H7 / 移动文件命令 / 预设写面 / 终端外观）；`nsh test` 桌面 153 / 移动 118 项、双端 `nsh check` / `node scripts/build.js`（wasmHash `0d3bdea8…` / `7a3f125a…`）、biome 0 error 通过；剩余：G1 Tauri 实跑截图与移动真机验收 |
| 2026-12-22 | G1 补证（4 端点 Tauri 基线 + NSH 真实宿主） | 为 `file-transfer` / `assistant` / `speech` / `bedcode` 补 Tauri 旧挂载包预览截图（`tauri-version` 工作树 `pnpm run build:frontend` → `.scratch/.../preview/tauri-<slug>.{html,js}` + `capture-tauri-preview.mjs`，mock `AppMountEnv` / Tauri event 桥；bedcode 另挂宿主 `tauri-host.css`）：共 37 张（明暗 / 1280 / 队列 / 设置 / 弹窗 / 记忆 / 审计 / 分享二维码 / 录音 / 统计 / 日志 / 项目 / 编排 / 配对等）；四端点各写 `shots/<slug>/INDEX.md` 与 `DESIGN.md` G1 补证节。NSH 真实宿主：`nsh-host-integration --only=<slug>` 四端点 **PASS 1/1**（assistant 2642ms / file-transfer 10909ms / speech 4005ms / bedcode 87638ms），隔离 XDG 独立宿主补拍 1280×800 明 / 1440×900 暗各 8 张。**真实宿主发现平台阻塞**：宿主 JS 沙箱无 `crypto` 全局 / 模块（平台宿 `nsh-platform-linux` features 未启用 `crypto`），assistant 主面显示 `crypto is not defined`，speech/vision 凭据 nonce 同受影响；不引入弱随机源，登记 §8 平台阻塞并记录根因与复验路径。另将 assistant 缺 crypto 的失败态文案收口为本地化平台说明（`shared/crypto.ts` + `store.ts` + i18n，`nsh test` 桌面 204 / 移动 4 项通过，`nsh check` 双端通过，等价 `nsh build` 重建双端 bundle + wasmHash `448fd4f6…` 不变，真实宿主复拍确认）。G1 看板转 ☑（12 端点 `INDEX.md` 齐全；Tauri 宿主窗口未起 / Tauri 移动端未截记 H7）；G2 大库探针仍待认领 |
