# BedCode NSH 设计说明（M6 分片迁移）

> 状态：**切片 1–7 已交付**（外壳 / 配对与设置 / Agent 管理 / 项目与文件 / 终端核心 / 任务队列 / 主面内终端窗口）。
> 规范真源：`.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md`；
> 计划：`docs/plans/2026-12-19-nsh-apps-migration.md` 4.6 节。

## 1. 设计系统

- 语义 token 全部来自 `desktop/theme.json` / `mobile/theme.json`（与仓内其他 NSH
  应用同一套暖色语义基座）。页面只消费 `bg-background` / `text-foreground` /
  `border-border` / `bg-card` 等语义类，不写裸色值。
- 组件只组合 `nsh/base` 与应用自有 `shared/ui/`（Button / IconButton / Card /
  SectionHeader / TextField / SelectField / NumberField / Segmented / Switch /
  Modal / ConfirmDialog / Tabs / StatusDot / ProgressBar / Notice / EmptyState）。
- 工作台布局：桌面 = 可折叠侧边栏（六项导航）+ 内容区；移动 = 内容区 + 底部四项导航。
  导航项与路由集中在 `shared/AppShell.tsx` / `shared/types.ts`，双端同构。

## 2. 动效清单

| 位置 | 动效 | 说明 |
| --- | --- | --- |
| 按钮 / 开关 / 输入 | 颜色与位移 150ms ease-out | 只动颜色、透明度、`transform`；`motion-reduce:transition-none` 关闭 |
| 导航选中态 | 底色 / 文字色切换 150ms | 不做位移动画，避免整块工作区抖动 |
| 设置页 / 配对页内容 | 无整页过渡 | 工作台高频切页，按旧应用口径压成瞬时，防止闪屏 |
| Toast | 静态浮层 + 自动消失 | 不引入入场动画，减少合成层 |

reduced-motion：所有 transition 均带 `motion-reduce:transition-none`；没有依赖
动画传递状态语义的交互。

## 3. 验证记录（2026-12-20，切片 1–7）

| 项 | 结果 |
| --- | --- |
| 桌面 `nsh check` | 通过 |
| 桌面 `nsh test tests/index.test.ts` | **47 passed**（外壳 / Agent / 项目 / 终端 / 任务） |
| 桌面 `node scripts/build.js` | 通过（`bundle.js` / `plugin.json` / `icon.svg` / `bedcode_plugin_terminal_session.wasm` / `wasmHash`） |
| 桌面 `cargo test --offline` | **1468 passed / 1 ignored** |
| 移动 `nsh check` | 通过 |
| 移动 `nsh test tests/index.test.ts` | **47 passed** |
| 移动 `node scripts/build.js` | 通过（同一 `rustLibrary`，独立 wasm 摘要） |
| 移动 `cargo test --offline` | **81 passed** |

切片 3 的 Agent 域测试覆盖：清单解析（合法 / 缺字段 / 空 / 重复）、失败归因、统计汇总、
概览探测与重试、安装命令参数（`cli` / `mirror`）、Skills 编辑装载与保存、供应商应用目标、
统计时间窗切换、会话日志详情。

切片 4 的项目域测试覆盖：项目卡片与打开工作台、新建项目参数、文件树展开、Markdown 预览、
代码查看器、Git 提交列表、运行启动与停止。

切片 5–7 的终端与任务测试覆盖：UTF-8 跨分片解码（中文 / emoji / 逐字节）、轮询节奏、
`session.output.pull` 参数、`session.close`、任务队列自动选中 / 添加 / 自动模式、
历史与定时任务分区。

## 4. 切片边界与待补验

- 切片 1（应用外壳与基础面）：完成。旧 Vue 源码暂留作后续切片的迁移输入，
  收口阶段统一删除；`package.json` 已切到 NSH 构建链。
- 切片 2（设备配对 / 连接历史 / 设置 / 服务器诊断）：配对码生成 / 状态 / 取消、
  已配对设备在线/离线、连接历史分组与清空、网络信息、链路加密、版本更新完成。
  **QR 二维码展示与扫码尚未接入**（桌面二维码矩阵 + Canvas / 移动扫码 H4 降级），
  登记为待补项。
- 切片 3（Agent 管理）：完成概览 / 安装与更新 / Skills / 供应商 / 使用统计 / 会话日志六个分区，
  以及配置一键备份 / 还原与启动会话、恢复会话弹窗。`plugin.json` 双端已补 `plugin:bedcode:*`
  事件白名单（探测 / 安装 / Node 引导 / Skills / 供应商 / 统计全量状态回流）；安装输出与
  终端输出轮询沿用后端正确性真源。用量趋势使用 NSH `Plot`，会话详情使用 `TextView`。
- 切片 4（项目 / 运行 / 文件）：项目列表与新建 / 重命名 / 移除、工作台运行控制（启动 / 停止）、
  文件树懒加载、只读 `Editor` 代码查看（按文件名识别语言）、Markdown `TextView` 预览、Git 提交列表。
  文件内容由后端做 2 MB / 二进制校验；超大文件显性提示，不伪造空内容。
- 切片 5（终端核心）：NSH `Terminal` 承接 xterm；`session.output.pull` 轮询（快档 50ms /
  空闲 250ms、单 tick 4×16 KiB）、ack 背压（64 KiB / 250ms）、`truncated` 清屏重锚、
  UTF-8 边界解码、resize 120ms 防抖（`needsConfirmation` 时显式二次确认）、
  `session:output-available` 事件仅作加速。scrollback 显式 10000。主题 / 字间距 /
  web-links 按平台组件能力显式收敛（设置面板不提供无效选项）。
- 切片 6（任务队列 / 定时任务 / 历史）：队列按运行维度管理（添加 / 编辑 / 上移下移 /
  移除 / 清空 / 自动执行 / 自动应答）、任务历史、定时任务（创建 / 删除 / 重置）。
  系统通知未接入宿主，界面显式说明不伪造提醒；语音输入在本迁移切片显式不可用。
- 切片 7（独立终端窗口）：独立窗口依赖平台多窗口契约（A2）仍未就绪；终端以主面内
  页面提供，项目工作台的「打开窗口」进入主面终端页，未伪造独立窗口。
- 切片 8（移动端同构）：共享页面（外壳 / 设置 / 配对 / Agent / 项目与文件 / 终端 /
  任务）双端同构，移动端 `nsh check` / `nsh test` / `node scripts/build.js` 通过；Android
  真机验收受 H7 阻塞，不能以无头结果冒充真机通过。
- **待补项**：配对 QR 二维码展示（纯矩阵 + Canvas）与移动扫码 H4 降级提示；真实宿主
  H-01 / H-02 / H-05 目验；任务完成系统通知；语音输入 `audio:capture` 接入。
- 真实宿主窗口截图与明暗 / reduced-motion 目验未执行（本机无 NSH 播放器窗口
  可用时按无头验证记录）；H-01 / H-02 / H-05 待收口补验。
## 5. B4 编排（Orchestration）逐屏对齐（2026-12-22）

范围 `apps/bedcode/shared/orchestration/**`：`OrchestrationsPage`（列表 / 任务 / Agent 池）、`OrchestrationDetailPage`（详情）、`components.tsx`（徽章 / 预算 / 参与者 / 节点卡 / 门控 / 检查点 / 证据 / 时间线 / 流水线 / 工作流图 / Agent 池）、`layout.ts`（色调映射、相对时间、工作流与流水线纯布局）、`store.ts` / `types.ts`（对齐后端 `orchestration.*` 全命令与 wire 形状）。Tauri 基线按 `views/orchestration/{OrchestrationListView,OrchestrationDetailView}.vue` 与 `components/orchestration/*.vue` 源码逐屏对照；Tauri 宿主截图受 G1 未就绪，标注「未截 Tauri 基线，待 G1 补证」。

### 5.1 列表

| Tauri 区块 | NSH 实现 | 结论 |
| --- | --- | --- |
| 顶栏（标题 + 计数 + 实时降级 + 刷新 + 新建） | 标题随分区切换、计数 chip、`orchestration-refresh` / `orchestration-create` / `task-create` | 已对齐 |
| 三分区页签（编排 / 任务 / Agent 池） | `Tabs`（`orchestration-tab-list/tasks/pool`，下划线选中态） | 已对齐 |
| 模板提示 + 筛选（项目 / 状态 / 清除 / 计数） | `orchestration-filter-project` / `-status` / `-clear-filters` + `N / M` 计数 | 已对齐 |
| 行卡片（标题 / 模式 / 无计划 / 状态徽章 + 项目 / 来源模板 / 进度 / 失败 / 相对更新时间 + Agent + 打开 / 删除 + 进度条） | `orchestration-row-<id>` 卡片：`MetaChip`、`OrchestrationBadge`、来源模板、状态色进度条 | 已对齐 |
| 空态（无编排 / 无任务 / 筛选无匹配） | `orchestration-empty` / `task-empty` / `orchestration-no-matches` | 已对齐 |
| 创建弹窗（项目 / 标题 / 目标 / 模式 / 自动编排 Agent / 执行前批准） | `Modal` + `SelectField` / `TextField` / `Switch`，testID `orchestration-create-*` | 已对齐 |
| 创建任务弹窗（模板 / 标题 / 目标） | `task-create-form` + `task-create-*`，无模板时显性提示 | 已对齐 |
| 删除确认 | `ConfirmDialog`（`orchestration-delete-confirm`） | 已对齐 |
| Agent 池（池成员卡 + 刷新 CLI） | `AgentPoolPanel` 只读展示 `meta.agentProfiles`（启用 / 就绪 / 可编排标签） | 部分对齐：池成员新建 / 编辑 / ACP 适配器 / 登录探测属 B3 Agent 管理子域，本子域只读展示并保留刷新入口 |

### 5.2 详情

| Tauri 区块 | NSH 实现 | 结论 |
| --- | --- | --- |
| 工具栏（返回 / 标题 / 状态徽章 / 刷新） | `orchestration-back` / `orchestration-detail-status` / `orchestration-detail-refresh` | 已对齐 |
| 摘要卡（项目 / 模式 / 编排 Agent / 批准策略 / 计划版本 / 已批准 / 预算 chips + 目标 + 来源模板 + 动作条 + 失败原因） | `MetaChip` 组 + 目标段 + 模板链接文本 + 动作 `orchestration-<kind>`（approve/start/resume 主按钮、cancel/delete 危险、其余 ghost） | 已对齐 |
| 预算条（墙钟 / 派发 / 并发等维度水位） | `BudgetBar`（`orchestration-budget` + `-dimension`），满额转危险色 | 已对齐 |
| 门控策略（off / readonly / all，升 all 二次确认） | `orchestration-gate-policy` + `-<policy>` + 确认块 `-confirm` | 已对齐 |
| 门控收件箱（GateCard：选项按钮 + 自定义答复 + 答复态） | `GateInbox` / `GateCard`（`orchestration-gate-<id>`、`-option-<id>-<value>`、`-custom`、`-answer`） | 已对齐 |
| 检查点（清单 + diff / 回滚，默认关闭 fail-visible） | `CheckpointPanel`（`orchestration-checkpoint`）；后端返回 `checkpoint-disabled` 时如实展示 warning | 已对齐（后端默认关闭为已知约束） |
| 参与者（按 Agent 汇总成功 / 活跃 / 失败，可点筛选） | `Participants`（`orchestration-participant`） | 已对齐 |
| 计划区（无计划 / 规划中 / 节点卡 + 选中解释 / 重试 force 确认 / 计划错误 + planner 输出） | 规划中提示、节点卡 `orchestration-node-<key>`、`ExplainPanel`（`orchestration-explain`）、`orchestration-retry-force-confirm`、`orchestration-plan-errors` / `-planner-output` | 已对齐；计划编辑见 5.4 |
| 工作流图（分层 DAG + 正交边 + 状态色 + 图例） | `WorkflowGraph` 自绘：`layoutWorkflow` 分层定位 + `View` 绝对定位节点 + 正交连线 + 图例（`orchestration-workflow` / `-node`） | 已对齐（曲线边改为正交折线，见 5.4） |
| 执行流水线（节点泳道 + 阶段分段 + 成功进度 + 总耗时） | `ExecutionPipeline`（`ornchestration-pipeline`）用 `pipelineLanes` 渲染分段条 | 已对齐 |
| 时间线（事件序列 + 圆点色 + 截断提示） | `OrchestrationTimeline`（`orchestration-timeline`）+ `orchestration-events-truncated` | 已对齐 |
| 证据（按节点 / 尝试分组，diff 文件 / 违反 scope / command / verdict / note） | `EvidencePanel`（`orchestration-evidence`） | 已对齐 |
| 删除确认 | `ConfirmDialog`（`orchestration-detail-delete-confirm`） | 已对齐 |

### 5.3 验证结果（实跑）

- 桌面：`nsh check` 通过；`nsh test tests/index.test.ts` **58 passed**（新增 4 项：筛选 / Agent 池 / 空态、详情预算 / 检查点 / 工作流 / 流水线 / 时间线 / 证据、门控策略二次确认、选中节点解释 + 门控自定义答复）；`node scripts/build.js` 通过（`wasmHash 0d3bdea8…`）。
- 移动：`nsh check` 通过；`nsh test tests/index.test.ts` **38 passed**（新增 1 项：编排面桌面专属、按平台不可用显式说明）；`node scripts/build.js` 通过（`wasmHash 7a3f125a…`）。
- `npx --yes @biomejs/biome@2.6.11 lint apps/bedcode`：本子域改动 **0 error**（仅 `noNonNullAssertion` 等 warning，与既有代码同口径）。
- `nsh.json` / `nsh.lock` 未改（G2 未通过，工作流图自绘不引入 nsh-flow / nshm 依赖）。

### 5.4 遗留差异 / 平台阻塞

- **计划编辑**：后端有 `orchestration.update-plan`，本轮用 JSON 文本编辑（`orchestration-plan-json` / `-save`），未实现 Tauri 可视化 `PlanEditor`（分节点表单）。属实现深度差异，非平台阻塞。
- **工作流图边**：以正交折线代替 Tauri 的 SVG 三次贝塞尔曲线（NSH 无内联 SVG），节点 / 分层 / 状态色 / 图例一致。
- **圆角**：本 app `theme.json` 仅有单一 `radius` token，卡片 / 按钮 / 标签统一 `rounded-(--radius)`；Tauri 的 `radius-card/button/tag` 三档差异未细分。
- **实时轮询**：Tauri 列表 3s rollup、详情 1s 轮询；NSH 本轮改为手动刷新 + 动作后刷新（`orchestration.events` 增量命令已接，保留截断显性提示），未起后台定时器。
- **移动端**：编排为桌面专属能力，移动端按 `AppShell` 既有口径显示「不可用」说明；Android 真机验收受 H7 阻塞，不以无头结果冒充真机通过。
- Tauri 宿主窗口实跑与明暗 / reduced-motion 截图待 G1；本轮仅按 Tauri 源码逐屏对照。
## 6. B5 项目工作台（文件 / Git / 运行）逐屏对齐（2026-12-22）

对照 Tauri `apps/bedcode/desktop/src/views/projects/{ProjectListView,ProjectForm,ProjectWorkbenchView}.vue`
与 `components/projects/**`（ProjectFilesWorkspace / ProjectFilePane / ProjectFileTabPane /
ProjectFileTree( Node ) / ProjectFileFindBar / ProjectFileOutline / ProjectFileDefinition /
ProjectFileDiffDialog / CodeSettingsPanel / FileTypeIcon / ProjectGitGraph / StructuredRunPanel）。

### 6.1 项目列表（ProjectsPage）

| Tauri 元素 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 工具栏（标题 / 计数 / 刷新 / 新建） | `bedcode-projects` + `projects-count` / `projects-refresh` / `projects-create` | 已对齐 |
| 加载态 / 空态（含新建入口） | `projects-loading` / `projects-empty` | 已对齐 |
| 项目卡网格（1 列 / 桌面双列） | `project-card-<id>`，移动 `w-full`、桌面 `flex-wrap` | 已对齐 |
| 卡片头（名称 + 活跃运行徽标 + 环境徽标） | `project-card-*`（success-light 徽标 + `Tag muted` 环境） | 已对齐 |
| 路径 / 最近活动 / 最近 agent / 运行数 | 卡片内 mono 路径 + 三行元信息 | 已对齐 |
| 底部操作（打开 / 打开代码 / 改名 / 移除） | `project-open-<id>` / `project-open-code-<id>` / `project-rename-<id>` / `project-remove-<id>` | 已对齐 |
| 排序与执行环境筛选 | `projects-sort`（最近活动 / 名称 / 运行数）+ `projects-filter`，纯前端排序筛选 | 已实现（Tauri 无显式控件，按本任务要求补充） |
| 新建弹窗（环境平台过滤 / WSL 发行版 / 目录必填 / 名称可选） | `project-form` + `project-form-env` / `-distro` / `-dir` / `-browse` / `-name` / `-submit` | 已对齐（WSL 发行版经 `session.environment.wsl-distros`） |
| 重命名 / 移除确认 | `project-rename` + `project-rename-input` / `-save`；`project-remove-confirm` | 已对齐 |

### 6.2 工作台（ProjectWorkbenchPage）

| Tauri 元素 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 页头（返回 / 名称 / 环境 / 路径 / 活跃运行 / 刷新） | `workbench-back` / `workbench-refresh` + 名称与环境徽标 | 已对齐 |
| 运行 tiles（agent 图标 / 状态点 / 标题 / 状态 / ACP 标记 / 相对时间） | `run-card-<id>` + `run-open-<id>` / `run-stop-<id>` | 已对齐 |
| 新建运行 Agent 选择 | `run-agent-select` + `run-start`（选择 agent 或纯终端） | 已对齐 |
| 结构化运行（ACP）只读诊断面板 | `run-diagnostics-<id>` → `structured-run-panel` / `-title` / `-refresh` / `-failure` / `-diagnostics` / `-log` / `-log-path` / `-error`（`run.diagnostics`） | 已对齐 |
| 主视图切换（工程文件 / Git） | `workbench-main-tabs` + `workbench-tab-files` / `workbench-tab-git` | 已对齐 |
| 双栏：文件树侧栏 + 内容区 | `file-tree` + 内容区；文件树懒加载 `file-node-<path>`，几何图标折叠 / 展开 | 已对齐 |
| 多标签文件区（打开 / 切换 / 关闭） | `file-tabs` + `file-tab-<path>` / `file-tab-close-<path>` | 已对齐 |
| 只读代码查看（Editor 按语言） | `code-viewer`，`languageForPath` 注册表 | 已对齐 |
| Markdown 预览 / 源码切换 | `markdown-preview` + `file-toggle-preview` | 已对齐 |
| 文件 Diff 弹窗 | `file-toggle-diff` → `file-diff`（`project.file-diff`，含二进制 / 空 / 截断提示） | 已对齐（内联改弹窗，符合 Tauri） |
| 查找栏 / 跳行 | `file-find-toggle` → `file-find` + `-input` / `-count` / `-prev` / `-next` / `-goto` / `-goto-submit` / `-close`（`searchLines` + `Editor.goToLine`） | 已对齐 |
| 符号大纲 | `file-outline-toggle` → `file-outline` + `file-outline-symbol-<i>`（`code.outline`，pending 经 `plugin:bedcode:outline` 事件补齐） | 已对齐 |
| 跳定义 | `file-definition-toggle` → `file-definition` + `file-definition-candidate-<i>`（`code.definition`，候选跳到目标文件并定位行） | 已对齐 |
| 代码查看设置（字号 / tab / 换行 / 行号 / 字体） | `files-settings-toggle` → `code-settings` + `-fontsize` / `-tabsize` / `-wordwrap` / `-linenumbers` / `-font`（KV `project.codeSettings` 持久化） | 已对齐（主题色板平台固定，见 6.4） |
| Git 提交列表 + 提交图 | `git-branch` / `git-commit-count` / `git-commit-row` / `git-log` / `git-truncated`（`layoutGitGraph` 车道 + 圆点 + refs 徽标） | 已对齐（Graph 边以车道点 + 竖线近似，见 6.4） |

### 6.3 验证结果（实跑）

- 桌面：`nsh check` 通过；`nsh test` **132 passed / 0 failed**（B5 新增 8 项：多标签打开切换关闭、文件内查找与跳行、代码大纲、跳定义、Git 提交图、代码查看设置持久化、结构化运行诊断、项目排序筛选控件）；`node scripts/build.js` 通过（`wasmHash 0d3bdea8…`，Rust 未改）。
- 移动：`nsh check` 通过；`nsh test` **80 passed / 0 failed**（B5 新增 2 项：移动隐藏排序筛选控件、工作台运行卡片可见且文件 / Git 区不渲染）；`node scripts/build.js` 通过（`wasmHash 7a3f125a…`）。
- `npx --yes @biomejs/biome@2.6.11 lint apps/bedcode`：本子域改动 **0 error**（全仓 80 warning，均 `noNonNullAssertion` 等既有同口径）。
- `shared/ui/` 仅做可复用增补：`glyph.tsx` 追加几何图标与 `FileTypeIcon`、`form.tsx` 的 `Segmented` 加 `testID`、`editor.tsx` 透传 `tabSize`；不改既有其他页面行为与 testID。
- Rust 未改，未跑 `cargo test`。

### 6.4 遗留差异 / 平台阻塞

- **文件监听**：Tauri 以 `project.file-stat` 1.5s 轮询改动点；NSH 本轮未接轮询（无后台定时器），改动标记与自动重载留待后续，不静默刷新。
- **代码主题**：NSH `Editor` 固定色板，无法随 `codeSettings.theme` 切换；设置面板仅提供字号 / tab / 换行 / 行号 / 字体等真实可承载项，主题项显式提示不可用（平台能力）。
- **左右分屏**：Tauri 支持同一工作区左右两栏代码区；NSH 本轮实现单栏多标签（任务要求的「文件树 / 内容区双栏」已达成），左右分屏未做。
- **Git 图渲染**：NSH 无内联 SVG，提交图以每行车道圆点 + 竖直连线近似表达拓扑（`layoutGitGraph` 车道与合并收拢算法与 Tauri 一致），不做贝塞尔曲线。
- **右键菜单 / 折叠大纲联动**：Tauri 有右键上下文菜单与大纲驱动的代码折叠；NSH 未实现右键菜单，折叠依赖 `Editor` 自带行折叠，未做大纲→折叠联动。
- **移动端**：移动工作台维持运行面（tiles 单列、按钮 ≥44pt），文件 / Git 浏览为桌面专属（与既有口径一致）；Android 真机验收受 H7 阻塞，不以无头结果冒充真机通过。
- Tauri 宿主窗口实跑与明暗 / reduced-motion 截图待 G1；本轮按 Tauri 源码逐屏对照 + 无头交互验证。
## 7. B6 终端窗口逐屏对齐（2026-12-22）

对照 Tauri `apps/bedcode/desktop/src/views/terminal/TerminalWindowView.vue`、
`components/terminal/{TerminalPreview,TerminalSettingsPanel,VoiceInputButton}.vue` 与
`components/TaskQueueModal.vue`。范围 `apps/bedcode/shared/terminal/**`、
`shared/tasks/TaskQueueModal.tsx`（新增）、`shared/ui/{terminal,glyph}.tsx`（透传 / 图标增补）、
`shared/i18n/{en,zh-CN}.ts` 的 `session.terminal.*` 增补。终端色板由平台固定（内置 ANSI 16 色），
设置面板只暴露 NSH `Terminal` 真实支持的 `fontFamily / fontSize / lineHeight / cursorClass`。

### 7.1 终端页（TerminalPage）

| Tauri 元素 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 标题栏（状态圆点 + mono 会话名 + 状态文案 + 终端标题 + 响铃） | `bedcode-terminal` 顶栏：`StatusDot` + 名称 + `terminal-status-label` + 标题 + `terminal-bell` | 已对齐 |
| 工具栏任务队列入口 | `terminal-open-tasks` → `TaskQueueModal`（对齐旧弹窗） | 已对齐 |
| 工具栏停止 / 设置 / 清屏 / 复制 / 字号 | `terminal-stop`（非存活禁用）/ `terminal-settings-open` / `terminal-clear`（`Terminal.reset`）/ `terminal-copy` / `terminal-font-dec`·`terminal-font-inc` | 已对齐 |
| 独立窗口入口 | `terminal-open-window` 显式 `disabled` + `terminal-window-unavailable` 说明（A2） | 平台阻塞（A2，显式禁用） |
| 终端输出区（PTY 轮询 / 事件加速 / UTF-8 边界 / resize / 响铃） | `terminal-surface`（`TerminalView` 透传 `fontFamily`/`lineHeight`/`cursorClass`） | 已对齐 |
| resize 需确认（另一端正渲染） | `terminal-resize-force` 内联确认条 | 已对齐 |
| 状态条（连接状态 + 运行时长 + 移动链路） | `terminal-connection-state` + `terminal-uptime`（每秒推进）+ 移动 `mobilePhase` | 已对齐（重连以轮询失败态呈现） |
| 移动输入区 / 特殊键（Ctrl+C/Tab/Esc/方向） | `mobile-terminal-status` + `mobile-terminal-input`/`-send`/`-ctrl-c`/`-tab`/`-esc`/`-up`/`-down`/`-left`/`-right`，按钮 ≥44pt，方向键用共享 `ChevronGlyph` | 已对齐（B7 专有快捷栏 / 补全 / 引导不在此子域） |

### 7.2 终端设置面板（TerminalSettingsPanel）

| Tauri 设置项 | NSH 能力判定 | 状态 |
| --- | --- | --- |
| 字体（fontFamily） | 真实可设（默认跟随主题等宽；可选常见等宽栈，缺失回退 monospace） | 已提供 |
| 字号（fontSize） | 真实可设（8–20px 档位） | 已提供 |
| 行距（lineHeight） | 真实可设（字号 × 倍率 → 行高点数） | 已提供（替代 Tauri letterSpacing） |
| 光标（cursorClass） | 真实可设（方块 / 竖线） | 已提供 |
| 终端主题（6 套色板） | 平台固定 ANSI 16 色，不可切换 | 显式说明不可用（`terminal-theme-unavailable`） |
| 背景图片 + 不透明度 | 宿主无终端背景图命令 | 显式说明不可用（`terminal-bg-unavailable`） |

### 7.3 任务队列弹窗（TaskQueueModal）

| Tauri 元素 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 弹窗头 / 关闭 / 前往任务页 | `task-queue-modal` + `task-modal-close` / `task-modal-open-page` | 已对齐 |
| 错误条 / 清空内联确认 | `task-modal-error`；`task-modal-clear` → `task-modal-clear-confirm`/`-ok`/`-cancel`（`task.queue-clear`） | 已对齐 |
| 当前任务状态（idle / 执行中 / 等待输入 / 重试） | `task-modal-current`（`task.history-list[0]` 状态映射） | 已对齐 |
| 自动执行 / 自动应答开关 | `task-modal-auto-execute` / `task-modal-auto-answer`（`task.set-auto-mode`） | 已对齐 |
| 添加任务（回车 / 按钮，`task.queue-add`） | `task-modal-prompt` + `task-modal-add` | 已对齐 |
| 预设任务加入队列 | `task-modal-preset-<id>`（`task.preset-enqueue`，加入后刷新） | 已对齐 |
| 活动任务取消 | `task-modal-active` + `task-modal-active-cancel`（`task.queue-cancel`） | 已对齐 |
| 队列列表（上移 / 下移 / 编辑 / 删除） | `task-modal-row-<id>` + `-up`/`-down`（`task.queue-reorder`）/`-edit`(`task.queue-update`)/`-remove`(`task.queue-remove`) | 已对齐 |
| 定时任务分区（列表 / 重置 / 删除） | `task-modal-scheduled-row-<id>` + `-scheduled-reset`(`task.scheduled-reset`)/`-scheduled-delete`(`task.scheduled-delete`)；新建在任务页 | 已对齐（新建入口保留在任务页） |

### 7.4 验证结果（实跑）

- 桌面：`nsh check` 通过；`nsh test` **143 passed / 0 failed**（B6 新增 11 项：设置纯逻辑 5、标题栏 / 状态 / 运行时长、连接状态、重连提示、设置面板可用项 + 主题 / 背景图显式不可用、A2 独立窗口禁用、任务队列弹窗队列 / 预设 / 定时任务 + 添加）；`node scripts/build.js` 通过（`wasmHash 0d3bdea8…`，Rust 未改）。
- 移动：`nsh check` 通过；`nsh test` **88 passed / 0 failed**（B6 新增 8 项：设置纯逻辑 5、设置面板 + 主题显式不可用 + 命令仍走 `bedcode.*`、任务队列弹窗移动命令、共享控件触控 ≥44pt）；`node scripts/build.js` 通过（`wasmHash 7a3f125a…`，Rust 未改）。
- `npx --yes @biomejs/biome@2.6.11 lint apps/bedcode`：本子域改动 **0 error**（全仓 83 warning，均既有 `noNonNullAssertion` 同口径，B6 新增文件无 warning）。
- `shared/ui/` 仅可复用增补：`terminal.tsx` 透传 `fontFamily`/`lineHeight`/`cursorClass`/`sendComposing`，`glyph.tsx` 追加 `CopyGlyph` / `TrashGlyph` 并导出；不改既有其他页面行为与 testID。
- Rust 未改，未跑 `cargo test`。

### 7.5 遗留差异 / 平台阻塞

- **独立终端窗口（A2）**：宿主多窗口 / `bareWindow` 未接；主面内终端保持可用，`terminal-open-window` 显式禁用并给出说明，平台就绪后再接 `nsh/desktop` 多窗口。
- **终端主题 / 背景图**：`Terminal` 固定 ANSI 16 色、无背景图命令；设置面板以禁用态 + 说明呈现，不提供假选项（`nsh-ghostty` 需 NSH 0.10，记为升级后候选）。
- **字间距**：NHS `Terminal` 无 letterSpacing，改用受支持的 `lineHeight`（行高 = 字号 × 倍率）。
- **语音输入**：桌面 `audio:capture` 未装配、移动 H3；状态条保留语音不可用说明，不伪造入口。
- **重连倒计时**：以轮询失败态（`pullWarning` / `outputError`）呈现连接状态；精确秒级倒计时依赖移动端 `terminal-state` 事件 detail，B7 再细化。
- **移动端专有交互**：快捷栏 / 补全 / 引导 / 会话恢复横幅留待 B7；本子域仅做共享面布局与 ≥44pt 触控。
- Tauri 宿主窗口实跑与明暗 / reduced-motion 截图待 G1；本轮按 Tauri 源码逐屏对照 + 无头交互验证。
## 8. B7 移动任务与文件浏览逐屏对齐（2026-12-22）

移动终端专有交互（快捷栏 / 补全 / 快捷键 / 引导 / 会话恢复横幅，`shared/mobile/terminal/**`
与 `shared/AppShell.tsx` 移动运行面）由终端子域 owner 完成，记于其自身验证；本子域只做移动
**任务面**与**文件浏览**，不改动终端成果。对照 Tauri `mobile/src/task/components/{AutoTaskToolboxView,
PresetTasksTab,PresetTaskCard,ScheduledJobsTab,TaskHistoryTab,AutoTaskPanelHost}.vue`、
`mobile/src/fileExplorer/components/{FileExplorer,FileSidebar,FileViewerModal,CodeViewerSettingsModal}.vue`。
范围：新增 `shared/mobile/tasks/**`、`shared/mobile/files/**`，`shared/AppShell.tsx` 移动 `tasks` 路由接线、
`shared/i18n/mobile/{task,fileExplorer}.ts` 文案增补。移动 `tasks` 路由由复用桌面三页签改为移动四分区。

### 8.1 任务面（MobileTasksPage）

| Tauri 区块 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 页签容器（预设 / 定时 / 记录） | `bedcode-tasks` + 四分区页签 `tasks-tab-auto` / `-preset` / `-scheduled` / `-history`（自动任务并入本页第一分区） | 已对齐（自动任务在 Tauri 为终端 sheet，此处并入任务页并与终端入口并存） |
| 自动任务面板（当前状态 / 自动执行应答 / 添加 / 预设快捷 / 队列增删改排序 / 清空） | `task-auto-panel`：`task-current`、`task-auto-execute`、`task-auto-answer`、`task-prompt`、`task-add`、`task-preset-*`、`task-row-*`（`-up`/`-down`/`-edit`/`-remove`）、`task-clear`→`task-clear-confirm` | 已对齐（命令 `task.queue-*` / `task.set-auto-mode`） |
| 预设任务编辑卡（内容 / 项目×Agent 目标 / 从文件引用） | `mobile-preset-toolbox`：`preset-draft`、`preset-pick-project`、`preset-pick-agent`、`preset-from-file`、`preset-add` | 版式对齐；新建需桌面预设命令，显式禁用说明 |
| 预设任务卡片（图标 / 正文 / 日期 / 目标 / 状态 + 执行 / 编辑 / 删除） | `preset-card-<id>` + `preset-execute-<id>`（`task.preset-enqueue` 真实入队）/ `preset-edit-<id>` / `preset-delete-<id>` | 执行已对齐；编辑 / 删除显式禁用说明 |
| 定时任务（创建表单：名称 / 项目 / Agent / 触发时间 / 指令；列表 / 重置 / 删除） | `mobile-scheduled-jobs`：`scheduled-create-open`、`scheduled-name`、`scheduled-project`、`scheduled-agent`、`scheduled-trigger`、`scheduled-prompts`、`scheduled-create-submit`、`scheduled-row-<id>`、`scheduled-reset-<id>`、`scheduled-delete-<id>`→`scheduled-delete-confirm` | 已对齐（`task.scheduled-create/delete/reset` 真实命令） |
| 任务记录（状态筛选 / 行清单 / 分页加载） | `mobile-task-history`：`history-status-filter`、`history-row-<id>`、`history-empty`、`history-load-more` | 已对齐（`task.history-list`） |

### 8.2 文件浏览（MobileFileExplorer，终端侧栏与任务面共用组件）

| Tauri 区块 | NSH 实现 / testID | 状态 |
| --- | --- | --- |
| 顶部工具行（分支 / 刷新 / 设置 / 关闭） | `mobile-file-explorer`：`mobile-file-refresh`（禁用）、`mobile-file-settings`、`mobile-file-close` | 版式对齐 |
| 项目文件树（懒加载 / 折叠 / 过滤） | `mobile-file-tree-unavailable` + `-hint` | 显式不可用（移动无文件读取命令） |
| 文件查看弹窗（内容 / Markdown / 源码） | `mobile-file-view`→`mobile-file-viewer-unavailable` | 显式不可用（无文件内容命令，不伪造内容） |
| 代码查看设置（字号 / Tab / 换行 / 行号 / 字体 / 主题） | `mobile-code-settings`：`mobile-code-font-size`、`mobile-code-tab-size`、`mobile-code-word-wrap`、`mobile-code-line-numbers`、`mobile-code-font-family`、`mobile-code-theme-unavailable` | 可用项真实落 `projects.codeSettings`；高亮主题显式不可用 |

### 8.3 验证结果（实跑）

- 移动：`nsh check` 通过；`nsh test` **114 passed / 0 failed**（存量 96 项不回归 + 本子域新增：任务四分区 / 预设执行与新建禁用 / 任务记录 / 定时列表与创建 / 触发时间非法拒绝 / 文件浏览与查看弹窗与设置显式不可用 / 时间解析纯函数）；`node scripts/build.js` 通过（`wasmHash 7a3f125a…`，Rust 未改）。
- 桌面：`nsh check` 通过；`nsh test` **143 passed / 0 failed**（未回归；`AppShell` 双端共用，移动任务页仅在 `isMobile` 渲染）。
- `npx --yes @biomejs/biome@2.6.11 lint apps/bedcode`：本子域改动 **0 error**；全仓 75 warning 均为既有 `noNonNullAssertion` / `noUnusedImports` 等，新增文件无命中。

### 8.4 遗留差异 / 平台阻塞

- **文件读取命令缺失（平台阻塞）**：移动插件命令面只有项目 / 运行 / Agent / 任务命令，无文件树与文件内容命令；文件浏览与查看弹窗按 fail-visible 显式提示不可用，不伪造空树 / 假内容。宿主补齐文件命令后经同一 `MobileFileExplorer` 直接启用。
- **预设任务写面缺失（平台阻塞）**：移动端仅 `task.preset-list` / `task.preset-enqueue`，无新建 / 编辑 / 删除命令；工具箱表单动作显式提示「请在桌面端操作」，执行入队为真实命令。
- **触发时间选择器**：`nsh-system-controls` 日期时间选择器未接入（G2 探针未完成），定时任务触发时间以本地时间文本（`YYYY-MM-DD HH:mm`）录入并在提交前转 UTC ISO；格式不符显式报错，不静默生成错误时间。
- **预设任务目标（项目×Agent）**：移动端无预设目标持久化命令，卡片目标显示「未绑定项目 / Agent」；编辑卡的项目×Agent 选择仅作草稿展示，不落库。
- **移动真机（H7）**：Android 嵌套 `AppView` 未就绪，本轮为无头 `nsh test` 通过，不冒充真机验收；Tauri 移动端截图待 G1。
## 9. 平台阻塞项收口（B8，2026-12-22）

| 编号 | 能力 / 缺口 | 影响面 | 当前处理 |
| --- | --- | --- | --- |
| A2 | 宿主多窗口 / bareWindow 未接 | 独立终端窗口 | 主面内终端可用；独立窗口入口 `disabled` + 说明，不伪造窗口 |
| A3 | 宿主系统通知未装配 | 任务完成 / 失败提醒 | 应用内状态与提示承接；不调用系统通知 |
| H3 | 移动宿主无插件音频采集 | 移动语音输入 | 入口显式不可用，不伪造 |
| H4 | 移动相机扫码 | 移动配对扫码 | 保留手输地址 / 配对码路径，扫码入口显式说明 |
| H7 | Android 嵌套 `AppView` 未就绪 | 全部移动真机验收 | 只完成 `nsh check` / `nsh test` / 构建与无头验证，不冒充真机通过 |
| 移动文件命令 | 移动插件无文件树 / 文件内容读取命令 | 移动文件浏览与查看弹窗 | `MobileFileExplorer` 显式不可用；命令补齐后直接启用 |
| 移动预设任务写面 | 移动仅 `preset-list` / `preset-enqueue` | 预设任务新建 / 编辑 / 删除 | 显式提示「请在桌面端操作」，执行入队真实可用 |
| 终端外观能力 | `Terminal` 固定 ANSI 16 色、无背景图 / 字间距 | 终端主题 / 背景 / 字体细节 | 设置面板只提供可用项，不可用项显式说明；`nsh-ghostty` 列为 NSH 0.10 升级候选 |
| 旧 `mountPreview` 多任务预览 | NSH 契约已退役 | — | 不恢复、不造假页签 |
## 10. B2 设备配对 / 连接历史逐屏对齐（2026-12-22）

范围 `shared/pages/{PairingPage,MobileConnectionPage,ConnectionHistoryPage}.tsx` + `shared/pairing/**` + `shared/qr.ts`。Tauri 基线按 `desktop/src/components/{DeviceCenterView,ConnectionHistoryView}.vue`、`mobile/src/host/components/{DevicesSection,PairingInput,ScanPanel,BiometricAuthDialog,BottomSheet,LoadingDialog}.vue` 源码逐屏对照；Tauri 宿主截图受 G1 未就绪，标注「未截 Tauri 基线，待 G1 补证」。

### 10.1 桌面设备中心（PairingPage）

| Tauri 组件 / 区块 | NSH 实现 | 状态 |
| --- | --- | --- |
| 页头工具栏（标题 + IP:端口 + 刷新 / 生成配对码） | `bedcode-pairing` 顶部条：标题 + `ip:port` + `pairing-refresh` / `pairing-generate-code` | 已对齐 |
| 顶层分页「设备配对 / 设备列表」 | `pairing-tab-pairing` / `pairing-tab-devices`（满宽分段，选中实心） | 已对齐 |
| 网络信息条（IPv4 / 端口 / 隧道 / 加密） | `pairing-network`：`pairing-host-select`、端口、`pairing-tunnel-mode`（直连 / 中继）、`pairing-tunnel-encryption` | 已对齐 |
| 配对码卡片（居中大号码 / 倒计时徽标 / 取消 / 生成 / 空态 6 位码位占位） | `pairing-code`：`pairing-code-value`、`pairing-code-countdown`、`pairing-cancel-code`、`pairing-generate-code-card`、`pairing-code-placeholder` | 已对齐 |
| QR 卡片（标题 + 局域网 / 外网内部分页 + 生成 / 取消 / 倒计时 + Canvas 白底衬底 + 错误） | `pairing-qr`：`pairing-qr-tab-lan/wan`、`pairing-qr-generate`、`pairing-qr-clear`（取消关闭）、`pairing-qr-canvas`（NSH Canvas 纯矩阵绘制）、`pairing-qr-placeholder`、`pairing-qr-error/peer-error/relay-error/wan-disabled` | 已对齐 |
| 隧道状态卡（模式 + 加密常量徽标） | `pairing-tunnel`：`pairing-tunnel-mode`、`pairing-tunnel-encryption` | 已对齐 |
| 在线 / 离线设备分区行卡（状态点 + 名称 + 状态徽标 + 指纹 + 历史 / 移除 + 元信息） | `pairing-devices-panel`：`paired-device-row`、`pairing-device-name`、`pairing-device-fingerprint`、`pairing-device-history-<id>`、`pairing-device-remove-<id>` | 已对齐 |
| 移除确认弹窗 | `pairing-remove-confirm`（`ConfirmDialog` danger） | 已对齐 |
| 连接历史（按连接日分组 / 统计 / 清空） | `ConnectionHistoryPage`：`bedcode-history`、`history-statistics`、`history-clear`→`history-clear-confirm` | 已对齐 |

### 10.2 移动连接页（MobileConnectionPage）

| Tauri 组件 | NSH 实现 | 状态 |
| --- | --- | --- |
| 配对输入（地址 + 配对码） | `mobile-pairing-card`：`mobile-pairing-code-input` / `mobile-pairing-code-verify`；地址输入 `mobile-pairing-address` **显式禁用**并说明「地址自动发现、当前宿主不支持手动填写」 | 版式对齐；手动地址平台不可用（显式说明） |
| 请求配对 / 生物识别认证 | `mobile-pairing-request`、`mobile-biometric-auth` + `mobile-biometric-hint`（按平台能力说明） | 已对齐 |
| 扫码面板（H4） | `mobile-qr-card`：`mobile-scan-unavailable` Notice 显式「未接入相机」，保留 `mobile-qr-token-input` 粘贴路径 | 显式降级（H4） |
| 隧道状态 + 外网开关 | `mobile-tunnel-card`：`mobile-tunnel-mode`、`mobile-tunnel-encryption`、`mobile-tunnel-allow-wan` | 已对齐 |
| 连接历史（底部 sheet） | `mobile-history-open`→`mobile-history-sheet`（`BottomSheet` 列最近连接 / 遗忘） | 已对齐 |
| LoadingDialog | `mobile-loading` 全屏遮罩「正在处理…」（操作在途） | 已对齐 |

### 10.3 验证结果（实跑）

- 桌面：`nsh check` 通过；`nsh test` **153 passed**（配对新增：顶层分页切换、QR 生成后可取消关闭、设备列表在线 / 离线移除确认；设备相关旧用例改为先切「设备列表」分页）；`node scripts/build.js` 通过（`wasmHash 0d3bdea8…`）。
- 移动：`nsh check` 通过；`nsh test` **118 passed**（新增：地址显式不可用与扫码降级说明、连接历史底部弹层）；`node scripts/build.js` 通过（`wasmHash 7a3f125a…`）。
- `biome lint apps/bedcode`：本子域改动文件 **0 error / 0 warning**（全仓其余 78 warning 为既有语料，不在本子域范围）。

### 10.4 遗留差异 / 平台阻塞

- **可信设备**：后端 `session.devices.paired-list` 只有在线 / 离线两态，无独立「trusted」字段；「可信设备」即已配对设备的在线 / 离线分组，不新造字段。
- **入场密钥轮换**：Tauri `pairing.key.rotate` 在本仓后端无对应命令，未接入，界面不呈现假按钮；待后端补 `session.pairing.rotate` 后补。
- **移动手动地址**：移动消费面 `bedcode.verify-pairing-code` 只收 `code`，无地址参数；地址输入按 fail-visible 禁用并说明。
- **移动扫码（H4）/ 真机（H7）**：相机扫码显式不可用；Android 嵌套 `AppView` 未就绪，仅无头验证，不冒充真机通过。
- Tauri 宿主窗口实跑与明暗 / reduced-motion 截图待 G1。

## 11. B3 Agent 管理六分区逐屏对齐（2026-12-22）

范围 `shared/agents/**`（AgentsPage / pages/OverviewTab / InstallTab / SkillsTab / ProvidersTab / StatsTab / LogsTab）+ `shared/agents/store.ts` / `types.ts`。Tauri 基线按 `desktop/src/agents/components/{AgentHubView,OverviewTab,InstallTab,SkillsTab,ProvidersTab,StatsTab,SessionLogsTab,StatsTrend,StatsBars,StatsDonut,StatsHeatmap,BackupDialog,RestoreDialog,LaunchSessionDialog,...}.vue` 源码逐屏对照。

### 11.1 六分区对齐

| 分区 | NSH 实现 | 状态 |
| --- | --- | --- |
| 概览 | `panel-overview`：授权横幅、环境条（9 项）、node 引导 / 升级 / 移除、测速行、CLI 卡片**自适应栅格**（≥ 280px 列，`overview-clis`）、卸载确认 | 对齐；CLI 卡栅格化（卡片态齐全） |
| 安装与更新 | `panel-install`：测速 / 镜像 / 安装 / 更新 / 卸载（`inst-*`） | 功能对齐，细版式待 G1 |
| Skills | `panel-skills`：列表 / 编辑 / 预览 / 保存（`skill-row-*`、`skills-editor`） | 功能对齐，细版式待 G1 |
| 供应商 | `panel-providers`：预设列表 / 应用目标 / 自定义源（`preset-row-*`、`preset-apply`） | 功能对齐，细版式待 G1 |
| 使用统计 | `panel-stats`：**KPI 六卡**（会话 / Token / 缓存命中 / 时长 / 费用 / 覆盖）、**指标选择**、趋势主图（NSH `Plot`）、**节奏热力图**（7×24 自绘）、**CLI 占比环**（NSH `Canvas` 描边弧 + 图例）、**项目 / 模型排行条形**、适配器降级、数据清空 | 已对齐（对齐 Tauri StatsTab 版式） |
| 会话日志 | `panel-logs`：来源 / 查询 / 分页表格 / 详情（`log-row-*`、`log-detail`） | 功能对齐，细版式待 G1 |

### 11.2 弹窗

| 弹窗 | NSH 实现 | 状态 |
| --- | --- | --- |
| 备份 / 还原 | `backup-dialog` / `restore-dialog`（`Modal` + security / overwrite 警示 + 目录选择 + 计划列表） | 已对齐版式 |
| 启动会话 | `launch-dialog`（环境 / 工作目录 / 命令） | 已对齐 |
| 卸载确认 / Node 移除 | `overview-uninstall-confirm` / `overview-node-remove-confirm` | 已对齐 |
| 技能编辑 / 预览 | `skills-editor` 内联编辑 / 预览 | 功能对齐 |

### 11.3 验证结果（实跑）

- 桌面：`nsh check` 通过；`nsh test` **153 passed**（新增：统计页 KPI 六卡 / 节奏热力 / CLI 占比环与空态、备份与还原弹窗打开并展示计划）；`node scripts/build.js` 通过（`wasmHash 0d3bdea8…`）。
- `biome lint apps/bedcode`：本子域改动文件 **0 error / 0 warning**。

### 11.4 遗留差异 / 平台阻塞

- **趋势堆叠模式**：Tauri `StatsTrend` 支持单指标 / 四段构成堆叠切换；NSH 趋势主图为单指标面积折线（`Plot`），构成堆叠为后续（`Plot` 多序列能力评估中），差异已记录，不伪造堆叠。
- **安装 / Skills / 供应商 / 日志细版式**：功能与信息层级对齐，Tauri 的表格列宽 / sticky 表头 / 行内展开等像素级细节待 G1 截图后精修。
- **G2 图表库**：未引入 `nsh-o11y`（G2 未通过），统计图均用 NSH `Plot` / `Canvas` / 语义 token 自绘近似 Tauri echarts 观感。
- Tauri 宿主窗口实跑与明暗截图待 G1；移动端不提供 Agent Hub（深链显示「仅桌面端」）。

## 12. G1 补证：Tauri 基线 + NSH 真实宿主（2026-12-22）

- **Tauri 基线**：`tauri-version/apps/bedcode/desktop` 的 `pnpm run build:frontend` 产出旧挂载包，经临时预览页
  `.scratch/2026-12-21-ui-parity/preview/tauri-bedcode.html`（宿主样式 `tauri-host.css` + mock `AppMountEnv` /
  Tauri event 桥 / 宿主面命令：agent 注册表与探测、安装 / 引导 / 使用统计、项目与运行、设置 TTL、链路加密能力、
  设备与历史、隧道快照、编排列表）实跑截图：1440×900 明暗（Agent Hub 概览）、1280×800 明、使用统计、会话日志、
  项目列表明暗、设置页明暗、编排列表、设备配对（配对分页 / 设备列表分页），共 12 张；索引与 Tauri 组件 ↔
  NSH testID 对照见 `.scratch/2026-12-21-ui-parity/shots/bedcode/INDEX.md`。
- **NSH 真实宿主**：`node scripts/nsh-host-integration.mjs --only=bedcode` **PASS 1/1**（87638ms，首次激活 8.8MB
  wasm；`open → load-appview → render`），并隔离 XDG 补拍 `host-1280x800-light.png` / `host-1440x900-dark.png`
  （真实宿主概览探测到本机已装 CLI，明暗均正常渲染）。
- **剩余**：G2 大库（nsh-flow / nsh-o11y / Nacre / nsh-icon 等）未引入，路径探测仍待认领；A2 / A3 / H3 / H4 / H7
  平台阻塞见 §9；Tauri 移动端未截。
