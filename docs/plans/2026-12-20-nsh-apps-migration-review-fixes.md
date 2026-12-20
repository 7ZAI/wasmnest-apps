# NSH 应用迁移功能一致性审核修复清单

> 日期：2026-12-20
> 范围：`apps/` 下 6 个业务应用、10 个端点（latency-bench / lanbitou / news / ai-chatbox / file-transfer / bedcode）
> 基线：`HEAD` 的旧 Vue 前端功能页面
> 依据：本轮 NSH 应用迁移静态功能审核结论（旧 Vue 页面对照结果）
> 说明：本清单只列修复项与验收口径；`servers/` 服务层迁移不在本清单范围。

---

## 0. 优先级总览

| 优先级 | 应用 | 事项 | 阻塞程度 |
| --- | --- | --- | --- |
| P0 | `bedcode` | 移动端共享前端调用桌面命令面，移动端所有业务命令失败 | 阻断移动端发布 |
| P1 | `bedcode` | 迁移未完成：占位页、设置缺组、配对/QR/隧道缺失、项目工作台/终端/移动端能力缩水、旧 Vue 双栈残留 | 阻断功能一致性验收 |
| P1 | `news` | 热榜失败态丢失、详情关闭丢失滚动/焦点、移动端下拉/横滑/回顶/加载遮罩丢失 | 阻断功能一致性验收 |
| P1 | `file-transfer` | 系统通知丢失且未标注、逐文件 toast 未合批、移动端打开目录/全文件权限/自动扫描/横滑回退 | 阻断功能一致性验收 |
| P2 | `lanbitou` | 缺少 `Ctrl/Cmd+F`、`Ctrl/Cmd+\` 快捷键，列表重命名/键盘导航退化 | 功能缺口 |
| P2 | `ai-chatbox` | 代码主题选择被固定色板说明替换（已文档化）、测试连接错误提示退化、重命名交互简化 | 页面差异 |
| P2 | `news` | 首屏误报设置加载失败、详情缺 URL/来源标题、已归档按钮仍可点、关于页版本硬编码 | 页面差异 |
| P3 | `file-transfer` | 空态语义、接收状态文案、穿透配置复制/策略展示缺失 | 页面细节 |
| P3 | `latency-bench` | 命令耗时统计包含元数据解析（口径偏移） | 仪表口径细节 |

---

## 1. 全局验收前置

所有修复完成后，每个端点至少执行：

```sh
cd apps/<slug>/<end>
nsh check
nsh test
pnpm run build
cargo test --offline --manifest-path <crate>/Cargo.toml
```

跨端应用需双端分别执行；真实宿主交互面修复还需补真实宿主目验或记录明确的平台前置。不得把无头 `nsh test` 通过当作真实窗口/真机验收通过。

---

## 2. `bedcode`（P0 / P1）

### 2.1 P0：修复移动端命令面不一致

**问题**

共享代码统一调用桌面命令，但移动端 manifest 与移动 Rust 后端只提供 `bedcode.*` 命令：

- `apps/bedcode/shared/pairing/store.ts:121`：`session.pairing.generate`
- `apps/bedcode/shared/pairing/store.ts:160`：`session.devices.paired-list`
- `apps/bedcode/shared/projects/store.ts:210`：`project.list`
- `apps/bedcode/shared/projects/store.ts:235`：`run.list`
- `apps/bedcode/shared/projects/store.ts:252`：`agent.list-agents`
- `apps/bedcode/shared/tasks/store.ts:102`：`task.queue-list`
- `apps/bedcode/shared/terminal/TerminalPage.tsx:118`：`session.output.pull`
- `apps/bedcode/shared/terminal/TerminalPage.tsx:184`：`session.get`
- `apps/bedcode/shared/agents/store.ts:123`：`agent.list-agents`

移动端命令面现状：

- `apps/bedcode/mobile/plugin.json`：`commands` 只有 `bedcode.*`
- `apps/bedcode/mobile/rust/src/commands.rs:24-149`：只分发 `bedcode.*`

**修复要求**

任选其一，但必须单源、完整、fail-visible：

1. **方案 A（推荐）**：在共享前端建立双端命令适配层（例如 `shared/platform/commands.ts`），桌面端映射 `session.* / project.* / run.* / task.* / agent.*`，移动端映射 `bedcode.*`（`bedcode.subscribe` / `bedcode.send-input` / `bedcode.start-run` / `bedcode.list-projects` / `bedcode.list-runs` / `bedcode.list-agents` / `bedcode.request-pairing` / `bedcode.verify-pairing-code` / `bedcode.tunnel-status` 等），页面只调用适配层命令。
2. **方案 B**：为移动端 Rust 与 `mobile/plugin.json` 补齐共享代码使用的桌面命令名；或把移动端特有能力统一回 `bedcode.*` 并在桌面端兼容。不得双写两套业务逻辑。

同时修复测试盲区：

- 移动端测试必须使用 `platform: "android"`（或对应移动平台）打开，并对 `apps/bedcode/mobile/plugin.json` 的 commands 白名单做校验。
- 增加至少一条移动端端到端假宿主用例：配对 → 项目列表 → 启动运行 → 终端输出轮询 → 任务列表，全部断言调用移动端真实命令名。

**验收**

- 移动端 `nsh test` 中所有操作路径只出现移动端 manifest 声明的命令。
- 补充的移动命令面契约测试通过；不再使用 `platform: "linux"` 冒充移动端运行。

---

### 2.2 P1：补齐迁移未完成页面与清理旧 Vue 双栈

**问题**

- 旧 Vue 前端仍有 155 个 `.vue` 文件残留，违反“不保留双栈共存”的迁移口径。
- `apps/bedcode/shared/pages/PlaceholderPage.tsx:68-87`：`/orchestrations`、`/orchestrations/:id` 仍为 `migrationPending` 占位。
- 旧 Orchestration 的列表、详情、计划编辑、执行流水线、证据、门控/收件箱、Agent Pool、预算/检查点等页面未迁移。

**修复要求**

- 删除 `apps/bedcode/desktop/src/**`、`apps/bedcode/mobile/src/**` 中已退役的旧 Vue 入口/组件/旧测试与仅服务旧前端的配置（保留 Rust 后端）。
- 将 `OrchestrationsPage`、`OrchestrationDetailPage` 替换为真实页面，按旧 `views/orchestration/*` 与 `components/orchestration/*` 功能面逐一迁移；无法一次性完成的部分必须在路由页显性列出缺失功能，不得仅显示通用“迁移中”。
- 清理旧前端依赖残留与构建配置引用。

**验收**

- 仓库中不再存在旧 Vue 业务前端源码（Rust 后端除外）。
- `/orchestrations` 与 `/orchestrations/:id` 具备旧页面主流程（列表、创建/编辑、详情、执行/证据/门控查看），并有对应 `nsh test` 用例。

---

### 2.3 P1：补齐设置页分组与交互

**问题**

旧 `useSettingsSections.ts` 包含 7 组设置，新 `apps/bedcode/shared/pages/SettingsPage.tsx:144-146` 仅剩 3 组；且外观色板只读展示（`SettingsPage.tsx:21-35`），`store.setPalette` 已有但无选择入口。

**修复要求**

- 补齐设置分组：
  - 外观：6 档色板可选（warm / cool / forest / ocean / sunset / violet），保存失败提示可见，持久化到 `appearance.palette`。
  - 配对设置：二维码有效期、配对码有效期（60–3600 秒，校验与保存失败提示）。
  - 中转服务器（Relay）：只读状态 + 可用时的跳转/说明（NSH 无导航通道时显性说明）。
  - 链路加密：强制 `required` 状态、失败原因、修复入口（保留旧有 fail-visible 语义）。
  - 语音输入：终端语音开关、自动插入开关（或按平台能力显性标注不可用原因）。
  - 会话默认值：默认执行环境、默认启动命令、默认端口（按宿主可实现能力落后端命令；不可用项显性说明）。
  - 应用更新：保留现有检查更新，补齐版本号来源与错误提示。
- 每个分组补齐 i18n 文案并核对旧文案。

**验收**

- 设置页 7 个分组全部存在；色板可切换并重载后保持；每个开关/输入写入后重新打开页面值一致；失败路径有可见提示。

---

### 2.4 P1：补齐配对页与移动端连接页

**问题**

- 新 `PairingPage.tsx:158-193` 只有配对码与已配对设备，且始终展示 `migrationPendingHint`。
- 缺少旧 `DeviceCenterView.vue` 的 LAN/WAN 二维码 tab、二维码 Canvas 绘制、复制链接、倒计时/过期、生成失败/中继降级/WAN 禁用错误提示、隧道状态与加密状态、可信设备/Consent 处理。
- 旧移动 `DevicesSection.vue` 的扫码、手动配对输入、生物识别认证、中继目标发现、隧道状态全部缺失。

**修复要求**

- 桌面补齐二维码生成/展示（纯 TS 矩阵 + NSH `Canvas`）、LAN/WAN 切换、复制链接、倒计时与错误态；后端命令使用 `session.qr.*` 或按实际命令面接入。
- 补齐隧道/中继状态只读展示与错误显性提示。
- 移动端实现与平台能力匹配的连接流程：扫码在无相机能力时显性标注不可用，保留手动输入/配对码/生物识别认证路径；对接移动端实际命令面（见 2.1）。
- 移除配对页上“始终显示”的迁移中提示，改为只在未交付子功能处显示明确缺口。

**验收**

- 桌面：生成配对码、生成并展示 QR、切换 LAN/WAN、过期/取消、复制链接、错误态均可用。
- 移动：手动配对/认证路径可完成配对；扫码不可用有明确说明；隧道/设备状态与本机后端命令一致。

---

### 2.5 P1：补齐项目工作台、文件查看与终端能力

**问题**

- 新 `ProjectWorkbenchPage.tsx` 只有单文件树懒加载 + 单文件查看 + 线性 Git 列表 + 运行启停；旧工作台的多标签页、Diff 弹窗、大纲/查找/跳定义/折叠、文件监听、代码查看设置、Git Graph、Run Tiles/Agent 选择/结构化运行面板均缺失。
- 新 `TerminalPage.tsx` 仅覆盖输出轮询与基础输入；旧终端设置（主题/字体/行距）、复制粘贴/选择、快捷输入栏、任务队列弹窗、重连倒计时、会话页签、引导页等缺失。

**修复要求**

- 项目工作台按旧功能清单逐项迁移：文件 Tab 与状态记忆、文件 Diff、Markdown 预览切换（已存在则核对）、文件树刷新与监听事件、查找/大纲/折叠/定义跳转、代码查看设置、Git 提交列表/分支/图、运行卡片与 Agent 配置。
- 终端页补齐可迁移的应用侧能力：终端显示设置、复制/粘贴（走宿主 clipboard）、任务队列入口、重连/断线提示、会话标题/响铃、resize 策略、输入辅助；`Terminal` 主题/字间距/web-links 与多窗口继续按平台约束显性标注缺口。
- 移动端终端需恢复旧移动输入栏/快捷键/横滑等核心输入体验，不能只复用桌面内嵌终端页。

**验收**

- 按旧功能清单形成对照表，每项标记“已迁移 / 平台阻塞（显式说明）/ 缺失”；验收时逐项走查。
- 至少补充：文件树展开/查看、Git 页签、运行启停、终端输出轮询、停止生成、终端 resize 的 `nsh test` 用例。

---

### 2.6 P2：返回处理器与移动导航状态

**问题**

- `apps/bedcode/shared/AppShell.tsx:311-326` 在组件内注册返回处理器，注销函数未保存；`store.dispose()` 也未清空 `backHandlers`，反复挂载会累积处理器。
- `AppShell.tsx:309,328-334` 的 `mobileTab` 与路由不同步，深链/外部路由变化时底栏高亮错误。

**修复要求**

- `registerBack` 的返回值交给 `cleanup`（或由 store 在 dispose 时统一清空）。
- 移动底栏高亮从 `store.route()` 推导，或路由变化时同步 `mobileTab`。

**验收**

- 重复挂载/卸载后返回键只触发一次；移动端切页、深链进入、返回后底栏高亮与当前页一致。

---

### 2.7 P2：补齐缺失 i18n 键

**问题**

- `apps/bedcode/shared/pairing/store.ts:165,177` 使用的 `pairing.devices.loadFailed`、`pairing.devices.removeFailed` 不在文案表，失败时界面显示 key。

**修复要求**

- 在共享中英文文案表补齐这两个键，并检查所有共享页面使用的 key 是否存在（可加静态检查脚本防止回归）。

**验收**

- 设备列表加载失败/移除失败界面显示可读文案，不显示原始 key。

---

## 3. `news`（P1 / P2）

### 3.1 P1：热榜失败态恢复

**问题**

`HotPane.tsx:86-113` 未处理 `hotBoard.state === 'failed'`、`errorKind`、`errorDetail`、`authHint`；失败榜单会落入空态。旧 `HotBoardPanel.vue` 有错误面板、认证提示与“打开设置”入口。

**修复**

- 在 `HotPane` 增加失败态分支：展示 `errorKind` 文案、`errorDetail`、`auth.required` 时的提示与打开设置按钮、重试按钮。
- `stale` 分支补充 `errorKind` 展示；保留过期快照与重试语义。

**验收**

- 假宿主返回 `{ state: 'failed', errorKind: 'auth.required', errorDetail: ... }` 时页面显示错误、认证提示与设置入口，而非空态。

### 3.2 P1：详情关闭恢复滚动与焦点

**问题**

`NewsApp.tsx:84-95` 条件渲染卸载 `FeedPane/HotPane`；旧 `NewsView.vue:382-384,623-663` 保持挂载并恢复 `scrollTop`/焦点。

**修复**

- 详情打开时保持一级列表挂载并加不可交互遮罩（或等效惰性渲染），记录 `savedScrollTop` 与 `returnFocus`，详情关闭后恢复。
- 确认虚拟化 `List` 的滚动位置恢复方式（使用 `ListRef` 滚动定位/保持挂载）。

**验收**

- 信息流/热榜滚动到中部打开详情再返回：滚动位置与焦点落点保持，不闪白、不回到顶部。

### 3.3 P1：移动端手势与页面元素恢复

**问题**

旧移动端有下拉刷新、左右滑动切页、回到顶部、抓取加载遮罩、设置悬浮入口；新双端共用桌面顶栏且 `shared/swipe.ts`、`shared/scroll.ts` 未被引用，桌面端也丢失 `BackToTop` 与 `CrawlLoadingOverlay`。

**修复**

- 按平台/视口恢复移动端交互：下拉刷新（复用 `swipe.ts` 判定）、左右切换今日/热榜/收藏、回到顶部按钮（复用 `scroll.ts` 缓动）、刷新时抓取加载遮罩或等效显性进度态。
- 桌面端恢复对应视图的回到顶部与刷新加载态。
- 核对 `news.pull.*`、`news.toolbar.backToTop`、`news.crawling.*` 等文案键重新被消费。

**验收**

- 移动端页面结构与旧版逐项对照通过：顶栏/分段、下拉刷新、滑动切页、回顶、加载遮罩、详情/设置导航；桌面端回顶与刷新遮罩可用。

### 3.4 P2：首屏误报、详情信息与版本号

- `FeedPane.tsx:212-216`：改为 `store.readerSettingsReady() && store.readerSettingsWarning() !== null` 时才显示设置加载失败告警，避免初始化阶段误报。
- `DetailPane.tsx:87-109`：摘要态补回原文 URL 与 `origin.sourceTitle` 展示（只读文本/可复制），按旧 `NewsDetail.vue` 对照。
- `DetailPane.tsx:142-150`：已归档时隐藏归档按钮并显示只读徽标（或按钮禁用并明确文案），避免重复归档请求。
- `SettingsPane.tsx:758-759`：版本号改为从运行信息/构建注入读取（如 `appInfo().version`），禁止硬编码 `0.0.1`。

**验收**

- 初始化不再闪现设置加载失败提示；详情摘要展示链接与来源标题；已归档不再重复提交；关于页版本随构建版本变化。

### 3.5 已知平台缺口

- 原文快照 `news.capture-page` 在宿主未装配 browser 能力前继续显性禁用（`DetailPane.tsx:119-127,154-156`），待平台补齐后恢复「原文」切换与 `usePageSnapshot` 等价逻辑。

---

## 4. `file-transfer`（P1 / P2 / P3）

### 4.1 P1：系统通知缺失或显性标注

**问题**

旧桌面 `notifications.ts` / `useReceiving.ts` 使用 `peer-connected`、`peer-disconnected` 与待确认批次通知；新前端未订阅这些事件、未声明 `uiEvents`，界面也没有通知不可用说明。

**修复**

- 若宿主 `notify` 能力可用：后端提供通知命令（薄命令 + `notify` 权限），前端在事件到达时调用；或由宿主事件通道触发。
- 若暂不可用：在设置页/相关状态处显性标注“系统通知当前不可用”及原因，且保留前台 toast/弹窗提醒。
- 在 `plugin.json` 补齐实际订阅的事件主题；不要声明未使用的主题。

**验收**

- 后台到达待确认批次/对端连接/断开时：有通知（可用时）或明确不可用提示（不可用时），且未静默失败。

### 4.2 P1：恢复逐文件接收 toast 合批

**问题**

`shared/store.ts:1190-1203` 每个事件新增一条 toast；旧 `useReceiving.ts` 在 3 秒窗口内累加 `per-file` 计数。

**修复**

- 实现 `per-file` 合并窗口：窗口内复用同一条 toast 并累加 `count`（必要时更新 `totalSize`）；`batch` 模式仍立即独立弹出；移除/过期时正确清理窗口状态。

**验收**

- 3 秒内连续 5 个 `per-file` 事件只出现 1 条 toast 且计数为 5；窗口结束后下一条事件新开 toast；`batch` 不受合并影响。

### 4.3 P1：移动端打开所在目录与全文件访问引导

**问题**

`shared/store.ts:1168-1172` 移动端固定报错；旧移动端通过宿主目录解析打开，失败时按 `needs_all_files_access` 弹引导（去设置/取消/提示文案）。`transfer.history.allFilesAccess.goToSettings/cancel/after` 未使用。

**修复**

- 恢复移动端打开目录：按宿主能力调用 `reveal-in-dir` 或移动端等价命令；若平台不支持则不等于“成功”。
- `isNeedsAllFilesAccess` 错误时弹出引导对话框（标题/说明/去设置/取消），调用宿主可用的设置跳转能力；不可跳转时显性说明路径。

**验收**

- 移动端下载完成可打开所在目录；缺权限弹出引导并可取消；返回结果/错误不静默。

### 4.4 P1：移动端自动扫描与滑动切页

**问题**

旧移动端首次进设备页自动扫描、扫描最短展示 2200ms、雷达动画、底栏横滑切页；新 `DevicesPanel.tsx:203-215` 扫描 busy 立即结束，无自动扫描，无横滑。

**修复**

- 恢复首次进入设备页自动触发一次扫描（且不重复自动触发）。
- 扫描状态按最短展示时长 + 真实命令完成共同结束；恢复雷达/进行中视觉反馈。
- 恢复设备/浏览/传输三页的左右滑切换（可复用 `swipe.ts` 类似纯函数），不与横向 chip/列表滚动冲突。

**验收**

- 首次进入设备页自动扫描并有可感知过程；切页手势与点击底栏均可用；手动再次扫描可重复触发。

### 4.5 P3：穿透配置与细节文案

- `SettingsPanel.tsx:362-415`：补回逐地址复制完整 relay 地址按钮与 `wanPolicy` 展示；保留“配置中心迁移”说明。
- `BrowsePanel.tsx:91-95`：按旧逻辑区分“未连接对端（`noPeer`）”与“已连接但对端未共享（`notSharing`）”，使用正确空态标题。
- `TaskQueuePanel.tsx:133`：接收任务进行中展示 `transfer.task.receiving`（“正在接收”），不要复用传输中的发送态文案。
- 文档化移动扫码不可用（A5）与设置页显性提示保持一致。

---

## 5. `lanbitou`（P2）

### 5.1 补齐快捷键

**问题**

旧 `App.vue` 的 `Ctrl/Cmd+F`（聚焦侧栏搜索）、`Ctrl/Cmd+\`（切换侧栏）在 `LanbitouApp.tsx:129-138` 中缺失。

**修复**

- 增加 `mod+f`（编辑器内且非 `Shift` 时让给编辑器自身搜索，编辑器外/`Shift` 聚焦搜索框并展开侧栏）与 `mod+\\` 切换侧栏的快捷键绑定。
- 确认 NSH `keymap` 支持对应键并验证不吞编辑器快捷键。

**验收**

- 编辑器外按 `Ctrl/Cmd+F` 展开侧栏并聚焦搜索框；`Ctrl/Cmd+\` 可切换侧栏；编辑器内查找行为正确。

### 5.2 恢复列表重命名与键盘导航

**问题**

`NoteList.tsx:37-47,111-135` 缺少 `Esc` 取消、失焦提交、上下方向键移动焦点。

**修复**

- 重命名输入支持 `Esc` 取消与 `Enter` 提交；评估失焦提交（与 NSH 输入组件能力对齐，不能失焦即丢编辑或误提交空标题）。
- 笔记列表项支持上下方向键移动焦点（与旧 NoteList 语义一致）。

**验收**

- 重命名可按 `Esc` 取消、`Enter`/保存提交；方向键可在笔记项之间移动焦点。

---

## 6. `ai-chatbox`（P2）

### 6.1 处理代码主题差异

**问题**

`AppSettingsSection.tsx:100-105` 不再提供代码主题下拉，改为固定色板说明；旧实现提供 6 档主题。

**修复**

- 若平台 `TextView` 仍不支持主题映射：保留当前显性说明，并同步更新页面验收口径；同时确认存储中旧 `codeTheme` 值仍被兼容读取（已实现则补测试断言）。
- 若平台提供主题能力：恢复 6 档选择并映射到组件调色板。

**验收**

- 设置页无“假选项”；旧 `codeTheme` 数据不会导致加载失败；`DESIGN.md` 与页面一致。

### 6.2 测试连接错误提示与重命名交互

- `ProviderForm.tsx:80-83`：恢复旧 `resolvePluginErrorText` 等价分类，按业务错误码/错误分类给出可读文案，未知错误仍回退 `testFailed`。
- `ConversationList.tsx:32-42`：恢复 `Esc` 取消重命名与双击标题进入重命名（如平台支持双击/手势）；至少补齐 `Esc` 处理与焦点行为。

**验收**

- 测试连接失败可区分 API 错误/网络错误/权限错误（至少不再全为通用文案）；重命名 `Esc` 可取消、不保存。

---

## 7. `latency-bench`（P3）

- `BenchApp.tsx:66-71`：将 `echoMeta(response)` 解析移出 `tClick → tResp` 计时区间（例如先取 `tResp` 再解析元数据），与旧 `BenchView.vue` 的“应答落手即记录”口径一致；同步更新 `bench.ts` 注释与测试断言（如有）。

**验收**

- 命令耗时只覆盖 `appInvoke` 往返；结果行 `len/hash` 展示不回归。

---

## 8. 收口检查表

- [ ] `bedcode` 移动端命令面统一并有移动端命令契约测试
- [ ] `bedcode` 旧 Vue 源码清理完成，无占位页
- [ ] `bedcode` 设置 7 组、外观可选、配对 QR/隧道、项目工作台、终端及移动连接体验补齐
- [ ] `news` 热榜失败态、详情滚动恢复、移动手势/回顶/加载遮罩、首屏误报、详情字段与版本号修复
- [ ] `file-transfer` 通知、toast 合批、移动打开目录/权限引导、自动扫描/横滑、穿透配置信息修复
- [ ] `lanbitou` 快捷键与列表键盘交互修复
- [ ] `ai-chatbox` 代码主题口径、测试连接错误分类、重命名交互修复
- [ ] `latency-bench` 计时口径对齐
- [ ] 每个应用/端点 `nsh check`、`nsh test`、`pnpm run build`、`cargo test --offline` 通过
- [ ] 桌面交互面完成真实宿主目验；移动端受平台前置项逐条记录缺口，不冒充真机通过
