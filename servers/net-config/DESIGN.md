# Remote Services 设计系统（NSH 版）

`servers/net-config` 双端 NSH 界面的设计与动效基线。桌面与移动共用同一份 TSX、
语义 token 与 `ui` 层；移动端按 `platform.desktop` 隐藏桌面专属下载按钮并展示扫码入口。
版式逐屏对照 Tauri 基线（`tauri-version` worktree
`servers/net-config/desktop/src/components/{NetConfigView,WanPolicyCard}.vue` + `style.css`）。

## 设计目标

- **配置真源一眼可见**：概览条（三列统计卡）给中继配置、允许外网的业务数与连通性摘要；当前配置卡展示 PeerId / 本地复算指纹 / 准入 / 配额 / 地址 / 来源。
- **失败可见**：读取失败、指纹不一致、保存 / 移除失败、探测错误码、宿主清单不可用都显性上屏，不降级成「未配置」或「成功」。
- **不可逆操作二次确认**：移除中继配置与清除失效条目都经原生 `Dialog` 确认；平台返回键先关闭确认框（`backResult consumed=true`）。
- **凭据不展示**：只展示 PeerId 与本地复算指纹，不展示任何密钥材料。
- **下载三态可见**：桌面「下载 compose」走宿主原生保存对话框（`host.save_file`），成功 / 取消 / 失败分别呈现，不把取消或失败伪装成成功。
- **桌面与移动差异**：桌面端提供复制（NSH 原生 `Clipboard`）与 compose 下载；移动端保留文本 / 分享链接粘贴导入，扫码入口显式标注暂不可用（宿主无相机能力，H4）。

## 主题与 token

`theme.json` 复用 monitor / auth-center 的暖色语义 token（浅 / 深两套）：`background` /
`card` / `foreground` / `muted-foreground` / `text-secondary` / `border` / `border-strong` /
`bg-hover` / `input` / `ring` / `primary` / `primary-light` / `destructive` / `success` /
`warning` / `info` 及 `*-ink` / `*-light`。2026-12-22 补入 Tauri 刻度 token：`radius-card`
10px、`radius-button` 8px、`radius-tag` 6px、`primary-light`（light `#efede5` / dark
`rgba(236, 232, 220, 0.12)`）。展示代码只用语义 token class，不写裸色值与任意圆角。

## `ui` 层（`shared/ui/`）

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | primary / secondary（outline：透明底 + `bg-hover` 边）/ ghost / danger（outline `danger-ink`）/ danger-solid（确认框主按钮）；sm / md；busy / disabled / selected / expanded；`layout`（center / row-between / row-start）；焦点环 `ring-primary` |
| `TextField` | `Input` | 单行与多行输入（导入框 `multiline` + `mono`，`min-h-24`） |
| `Switch` | `Switch` | 业务远程访问开关（off 轨道 `border-strong` 填充、thumb `bg-card`，track / thumb 完整样式） |
| `ConfirmDialog` | `Dialog` | 不可逆操作的 alertdialog 确认框（420px、卡片圆角、取消在前、`danger-solid` 确认） |
| `Disclosure` / `Chevron` | `Collapsible` + `Button` | 卡片内可折叠分区（Tauri `<details open>`）：标题行是 `nsh/base` Button（`expanded` 语义），chevron 由旋转边框绘制 |
| `Card` / `SectionHeader` / `MetaGrid` / `MetaItem` | `View` / `Text` | 卡片（`border-border` + `radius-card` + 20/22/22 内边距 + hover `border-strong`）、分区标题、`auto-fit minmax(220px,1fr)` 元信息栅格、键值对 |
| `Tag` / `StatePill` / `StatusText` | `View` / `Text` | 标签（`bg-card` + 语义文字 + `radius-tag`，可选状态点）、卡头药丸（`bg-hover`）、行内 primary / danger 状态文字（Tauri `.nc-ok` / `.nc-error-inline`） |
| `Hint` / `ErrorNotice` / `EmptyState` / `MonoText` | `View` / `Text` | 提示（secondary 12px）、错误条（`bg-hover` 圆角条 + `danger-ink` + 明细）、空态（虚线框 + 44px 圆环图标 + 标题 / 提示）、等宽文本 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:bg-(--bg-hover)` 洗色、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` + `reduceMotion()` 时去掉 scale |
| 刷新 / 导入 busy 状态 | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 状态药丸 / 标签切换 | 条件渲染 + 语义色切换 | 即时 | 即时 |
| 业务开关切换 | `Switch` track `transition-colors` + thumb `transition-transform` | 150ms ease-out | `motion-reduce:transition-none` |
| 可折叠分区展开 / 收起 | `Collapsible`（`open` 由 app 持有）+ Chevron 旋转（边框旋转 150ms） | 150ms ease-out | `reduceMotion()` 时不加 transition |
| 卡片 hover 边框 | `hover:border-(--border-strong)` + `transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 确认对话框打开 / 关闭 | 原生 `Dialog` 动画（slide / fade） | 原生 | 原生减少动效 |
| 部署形态切换 / 结果图标 | 条件 class 切换（选中 `bg-(--primary-light)`） | 150ms ease-out | 即时 |
| 错误 / 成功 / 下载三态提示出现 | 条件渲染 | 即时 | 即时 |
| 窄窗断点（页边距 32→16、两栏 0.9/1.1→单列、概览三列→单列、部署表单三列→单列） | 根 `onLayout` 宽度信号重算 `gridTemplateColumns`（窗口尺寸由用户控制，不做位移动画） | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

## 逐屏对照 Tauri 基线（2026-12-22）

Tauri 基线源：`tauri-version` worktree `servers/net-config/desktop/src/components/NetConfigView.vue` /
`WanPolicyCard.vue` + `style.css`；截图来自该 worktree 旧挂载包（`pnpm install --frozen-lockfile &&
pnpm run build:frontend` 产出的 `dist/index.js`）在临时预览页（mock `AppMountEnv`：已配置 relay、
WAN 策略三行含一条失效、宿主清单三插件；内联宿主暖色 token）里的 Chromium 实跑
（1440×900 / 1280×800 明暗、390×844 明、1440×900 空态）。**未起 Tauri 宿主窗口**；Tauri
移动端是独立视图（无 `entry.ts`，需宿主移动壳），本轮未截，见缺口。截图与索引见
`.scratch/2026-12-21-ui-parity/shots/net-config/INDEX.md`。

| 区块 | Tauri 基线 | NSH 实现 / testID | 结论 |
| --- | --- | --- | --- |
| 页头 | `.nc-topbar` `bg-card` + 底部 1px 分隔线，26 / 18 内边距；1200 内容列（≤720px 页边距 32→16）；34×34 标记 + 21px 标题 + 右侧刷新 | 顶栏 `border-b border-border bg-card pt-[26px] pb-[18px]` + `max-w-[1200px] px-8`（窄窗 `px-4`）；标记 34×34 + `text-xl` 标题 + `net-config-refresh` | 已对齐（标题字号按 `text-xl` 20 映射；标记字形见差异 1） |
| 概览 | 三列统计卡（边框卡片 + 列间 1px 分隔、16 / 20 内边距、12px 标签 + 14px 600 值、数值等宽）；≤640px 单列化 | `net-config-overview`（inline grid `repeat(3,minmax(0,1fr))`，`net-config-overview-relay/wan/probe`），窄窗 `minmax(0,1fr)` + 顶部边框 | 已对齐 |
| 两栏布局 | `@container (min-width:900px)` → `0.9fr / 1.1fr`，gap 16，顶对齐 | 根 `onLayout` 宽度算内容盒（1200 含边距），≥900 且桌面端 → `minmax(0,0.9fr) minmax(0,1.1fr)`，否则单列 | 已对齐（断点按根宽度 / 内容盒口径） |
| 当前配置卡 | 卡头标题 + 药丸（已配置 / 空）+ 清空成功文字；错误条 `bg-hover` + detail；虚线空态（44px 圆环图标 + 标题 + 提示）；元信息栅格（peerId、指纹 + 已本地复算校验、准入、配额、版本、导入时间、来源、可拨地址跨列）；底部移除 danger 按钮 | `net-config-current-card`、`net-config-state-configured/-empty`、`net-config-relay-cleared`、`net-config-load-error`、`net-config-current-empty`、`net-config-current` 及各 `net-config-current-*` 字段、`net-config-import-clear`；`MetaGrid` / `MetaItem` / `EmptyState` | 已对齐（错误条不再附内联重试；刷新在页头，与 Tauri 一致） |
| 业务 WAN 注册表 | 卡头标题 + 计数标签；错误条；宿主清单不可用 warning + 明细；空提示；行 `bg-hover` 12/14（名 600 + id mono + 状态标签带 6px 点 + 更新时间 + 开关）；失效区虚线框（标题 + 计数 + 提示 + 行列表 + 清除 danger 按钮）；清除成功文字 | `net-config-wan`、`-count`、`-error`、`-hosts-unavailable`、`-empty`、`net-config-wan-row-<id>` / `-name-` / `-state-`（`Tag dot`）/ `-updated-` / `-toggle-`、`net-config-wan-orphans`、`-orphan-row-<id>`、`-orphan-clear`、`-orphans-cleared` | 已对齐（开关沿用仓内 36×20 规格，Tauri 38×24，见差异 4） |
| 部署文本卡 | 可折叠分区（`<details open>` + chevron）；三列表单 `1fr 8rem 7rem`（≤720 单列）；分段模式条（`border-strong` 外框 + 选中 `primary-light`）；错误 / 空提示；`<pre>` 代码块（`bg-input` + `bg-hover` 边框 + 左侧 primary-light 线）；复制 / 下载按钮 + 复制成功 / 失败等状态文字 | `net-config-deploy`（`Disclosure` + `net-config-deploy-toggle`）、表单 `net-config-deploy-{advertise,port,version}`、模式 `net-config-deploy-mode-*`、`net-config-deploy-error/-empty/-output`、`-copy`、`-download`、`-copied`、`-copy-failed`、`-downloaded`、`-download-cancelled`、`-download-failed` | 已对齐；下载经 `bridge.saveFile`（`host.save_file`）恢复，成功 / 取消 / 失败三态 |
| 导入卡 | 可折叠分区；多行文本框（等宽、placeholder 提示）；提交按钮 + 成功文字；错误条 + 明细 | `net-config-import`、`net-config-import-input`（`multiline mono min-h-24`）、`-submit`、`-ok`、`-error`、移动扫码 `net-config-scan` + `-scan-unavailable` | 已对齐（桌面无扫码按钮；移动端保留显式不可用说明） |
| 探测卡 | 可折叠分区；探测按钮 + 成功文字；无配置提示；报告元信息栅格（addr / peerId / rtt / 握手耗时 / 检测时间）；错误条；不支持提示；doctor 命令代码块 | `net-config-probe`、`net-config-probe-button`、`-ok`、`-empty`、`-result` + `-rtt`、`-error`、`-unsupported`、`-doctor` | 已对齐（探测结果改用 `MetaGrid` 平铺，不再套边框子卡） |
| 确认弹窗 | 420px 卡片、标题 + 正文 + 取消 / 危险主按钮（实心 `danger-ink`） | `ConfirmDialog`：`max-w-[420px]`、`danger-solid` 确认、取消在前 | 已对齐 |
| 移动端 | Tauri 移动是独立视图（独立页头副标题、`mobile-net-config-*` testID、移动专用导入 / 设置） | NSH 共用桌面布局：390 宽下自动单列（页边距 16、概览堆叠、表单单列、两栏折叠），扫码入口显式不可用 | 部分对齐：单列 / 触控 / 扫码说明已核对；Tauri 移动专属页头与结构未逐项复刻（缺口） |

### 已知差异（显式记录）

1. **页头标记字形**：Tauri 是 24×24 网络节点 SVG；NSH 用圆环 + 圆点几何 glyph（同 auth-center），待 G2 `nsh-icon` 统一。
2. **字号刻度映射**：Tauri 的 `calc(Npx * --ui-scale)` 用仓内 Tailwind 刻度（`text-xl` / `text-base` / `text-xs`）映射，跟随系统文字缩放。
3. **卡片 hover 阴影**：Tauri `box-shadow: var(--shadow-card-hover)`；NSH 主题无阴影 token，仅 `hover:border-(--border-strong)` 颜色反馈。
4. **开关尺寸**：Tauri 38×24；NSH 沿用仓内统一 36×20（`h-5 w-9`），off 轨道填 `border-strong`、thumb 用 `bg-card`。
5. **空态图标**：Tauri 用的是「太阳 / 网络」SVG；NSH 用 44px 圆形底 + 圆环几何 glyph。
6. **指纹复算实现**：Tauri 走 WebCrypto `crypto.subtle.digest`；NSH 真实宿主没有全局 WebCrypto、也没有标准 `crypto` 模块（实测 `Error loading module 'crypto'`），改为纯 TS SHA-256（`shared/relay/sha256.ts`），本地复算口径不变（同一 `sha256(ed25519 公钥)`）。
7. **可折叠分区**：Tauri 原生 `<details>`；NSH 用 `nsh/base` `Collapsible` + `Button`（`expanded` 语义），默认展开、点击标题收起 / 展开。
8. **Tauri 移动端专属视图**：NSH 移动端继续用共享组件（单列响应式），未单独复刻 Tauri 移动页头 / testID 前缀。

## 验证记录

- 桌面：`nsh check` 通过；`nsh test` **40 项通过**（纯逻辑 15 + 无头界面 25）；`nsh build` 产出
  `bundle.js` 123.9 KB（js）/ 319.8 KB（bytecode），无 unknown class 警告。
- 移动：`nsh check` 通过；`nsh test` **17 项通过**（纯逻辑 15 + 移动界面 2）；`nsh build` 产出同上（共享 crate）。
- Rust：`cargo test --offline --manifest-path desktop/rust/Cargo.toml` **35 项通过**；
  `wasmHash` 与实际 wasm 字节一致（`80a5bb6d…`，本轮未改 Rust，wasm 未变）。
- Biome（`@biomejs/biome` 2.6.11）：`servers/net-config` 0 error（2 条既有 `useOptionalChain` warning 在 `relayImport.ts`）；仓根 0 error。
- **真实宿主目验**（Xvfb + 平台仓 `nsh-app-wasmnest-desktop` debug 宿主 + 本工程 `.build/plugins/com.wasmnest.net-config` 真实产物；
  隔离 `XDG_*` 并预置 `network.relay` / `network.wanPolicy` 两键与 `host.settings.v1` 暗色）：
  1440×900 / 1280×800 明暗、390×844 明暗 6 张截图核对：页头 / 三列概览 / 0.9–1.1 两栏 / 卡片边框 / 折叠分区 /
  部署表单三列 / 模式条 / 导入多行框 / WAN 行与失效区 / 确认框样式；390 宽单列、16pt 页边距、概览堆叠；
  截图：`.scratch/2026-12-21-ui-parity/shots/net-config/nsh-*.png`（清单见同目录 `INDEX.md`）。
- **`node scripts/nsh-host-integration.mjs --only=net-config`**：**PASS 1/1**（open → load-appview → render，4462ms）。
- `node --test scripts/__tests__/*.test.mjs`：126 项通过。
- 构建入口说明：本会话运行环境对直接执行 `node scripts/build.js` 的调用返回运行时保护拦截
  （`CHAT_REFERENCE_PROTECTED`，与仓内脚本无关）。等价步骤已执行并核对：`nsh build` 产出双端 bundle、
  复制进 `.build/plugins/com.wasmnest.net-config/`，`wasmHash` 与实际 wasm 字节一致。
- 缺口：Tauri 宿主窗口实跑（基线来自旧挂载包预览实跑）；Tauri 移动端截图 / 移动真机（H7）；
  H4 扫码不可用保持显式说明（本会话无法真机验证）。
