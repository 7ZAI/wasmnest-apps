# News 设计系统（NSH 版）

`apps/news` 双端（桌面 / 移动）NSH TSX 界面的设计、交互承载、降级口径与验证基线。桌面与移动共享 `shared/` 的界面与 signal store，按 `HostBridge.params.platform` 适配阅读功能与触控目标。

## 设计目标

- **三段主视图 + 圈子 chips**：今日（24 小时窗口，按热度排序，圈子 chips 过滤）/ 平台热榜 / 收藏；顶部工具栏含刷新与设置；详情是覆盖在一级视图上的二级面（摘要 / 正文阅读切换）。
- **设置为主面内自绘二级面（A7）**：六页签（源 / 圈子 / AI 摘要 / 抓取记录 / 数据 / 关于）。不再声明 `contributes.routes` / `contributes.settings`，改为应用内状态切换 + `bridge.reportRoute` 上报（`/settings`、`/today`、`/hot`、`/saved`、`/item/<id>`、`/hot/<rank>`）；返回键逐层消费：复制失败浮层 → 阅读态 → 摘要 → 详情 → 设置 → 交平台（`backResult`）。
- **事件接入（A1）**：`plugin.json.contributes.uiEvents = ["plugin:news:refreshed"]`，store 经 `HostBridge.onPluginEvent` 订阅并在 cleanup 释放；事件到来重载信息流 / 源 / 圈子 / 配额。
- **失败可见**：后端分类码经 `parseError` / `errorText` 映射本地化文案（含 NSH 错误信封 `params.upstream_code` / `detail`）；抓取失败横幅、热榜 stale/error、表单校验与命令失败 toast 全部显性呈现，不伪造成功。
- **凭据不回显**：凭据 / AI Key 只显示掩码与长度（`maskLabel`），输入框 `masked`；导出 JSON 不含凭据与 AI Key（后端契约不变）。
- **双端差异**：正文阅读仅桌面（`isDesktop()` 判定，移动端不渲染阅读入口、不调用阅读 / 快照命令）；移动端 44pt 级触控目标由大尺寸按钮与行高承载。

## 原文快照缺口（A8）

宿主 `host-real` 未装配 `wasmnest-server-browser`（M0 findings A8），`news.capture-page` 不可用。阅读态仍保留「文字 / 原文」切换控件，但「原文」选项**显性禁用**（`disabled` + `accessibilityLabel` 说明），下方常驻提示 `news.reader.snapshot.unavailable`（「当前宿主未装配浏览器渲染能力，原文快照暂不可用；可在系统浏览器中打开原文。」），**不调用** `news.capture-page`。平台补装能力域后再恢复原文切换。

## 主题与 token

`theme.json` 复用服务层统一暖色语义 token（浅 / 深两套），并补 `radius-card` / `radius-button` / `radius-tag` 三档圆角（与 Tauri 版 `--radius-*` 对齐）。展示代码只用语义 token class（`bg-background`、`bg-card`、`text-muted-foreground`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角。

## `ui` 层（`shared/ui/`）

`Button`（primary / secondary / ghost / danger / **link**（下划线文字按钮），size / selected / busy / disabled）、`IconButton`（32px 方形图标按钮）、`Card`（无边框 `bg-card` 块面）、`TextField`（单行 / 多行 / masked）、`SelectField`（`nsh/base` Select + 自绘 trigger）、`NumberField`（`nsh/base` NumberInput + 自绘加减 glyph）、`Switch`、`Tabs`、`Modal`（原生 Dialog + Scroll）、`ConfirmDialog`（原生 Dialog）、`Notice`（无边框色块）、`Tag`、`EmptyState`（无虚线边框）、`Hint`、`FieldLabel`、图标 glyph（刷新 / 设置 / 返回 / 星标，View 线条自绘）。页面只组合这些组件。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 主视图 / 设置页签切换（selected） | `variant="primary"` + `selected` 样式切换 | 150ms ease-out | 即时 |
| 卡片 / 热榜行 hover | `hover:bg-muted`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 详情 / 弹层 / 确认框出现 | `nsh/base` Dialog / 条件渲染 | 原生 | 原生 |
| 刷新中 / 保存中（busy） | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme`（nsh-sdk） | 原生 token 切换 | 原生 |

## UI 对齐（2026-12-22，Tauri 基线）

按 `docs/plans/2026-12-21-nsh-ui-parity-with-tauri.md` §4.4 逐屏对照 Tauri `NewsView.vue` / `NewsCard.vue` / `HotBoardPanel.vue` / `DetailPage.vue` / `SettingsPanel.vue`：

- **顶栏**：52px、三列网格（左右 72px 槽）、居中文字分段（14px，选中 info 下划线）、右侧刷新 / 设置 32px 图标按钮；移动端为 44px 三等分 tabbar + 设置图标。
- **信息流**：桌面 680px 内容列居中；头部标题 14px + 提示 12px + 截止时间 / 条数；配额条单行；圈子 chip 为文字下划线样式；卡片为无边框 `bg-card`（12px 14px 13px 18px 内边距、未读 3px 竖条、标题 16px / 摘要 14px 两行截断、已读淡化、收藏星标）；空态为左对齐大标题 + 动作 + 源列表卡片 + 类型标签。
- **热榜**：760px 内容列；标题 + 条数 + 刷新图标；平台 chip 28px 药丸（选中 `bg-accent` + `border-strong`，需登录虚线 + warning 点）；榜单行无边框卡片、24px 方排名、指标右对齐。
- **详情**：覆盖在顶栏下方，760px 内容列；返回 + 标签、kicker、26px 标题、下划线文字动作 + 实心主操作、15px/26px 摘要、来源块顶部分隔线。
- **设置**：52px 页头 + 168px 竖排页签（选中 `bg-accent` + 左 2px info 条）+ 760px 内容列；列表行为无边框卡片，行动作统一为下划线文字按钮。
- 截图与逐屏索引：`.scratch/2026-12-21-ui-parity/shots/news/INDEX.md`（Tauri 预览页 vs NSH 真实宿主，1440×900 / 1280×800 × 明暗）。

## 验证记录

- 桌面：`nsh check` 通过；`nsh test` **19 passed**（纯逻辑 8 + 无头界面 11）；`node scripts/build.js` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_news.wasm`（`wasmHash` 注入）；插件 native 单测 **29 passed**；`biome lint` 0 error。
- 移动：`nsh check` 通过；`nsh test` **11 passed**（纯逻辑 8 + 移动界面 3）；`node scripts/build.js` 产出同上（同一份 wasm 摘要）。
- 真实宿主：`run-news-host.mjs` 隔离 XDG + 预置 `plugin.db` 种子数据，1440×900 / 1280×800 × 明暗四组截图完成（信息流 / 热榜 / 设置源页签 / 详情），见截图索引。
- 覆盖：首屏取数与圈子筛选、详情已读 / 收藏 / 复制兜底、宿主剪贴板与外链失败提示、刷新横幅与 `plugin:news:refreshed` 事件重载、热榜切换 / stale / empty、源表单校验与增改删 + 后端错误 toast、圈子 / 凭据 / AI / 数据页签（刷新间隔、阅读清理、导出 JSON 复制与下载）、阅读流程与原文快照显性禁用、移动设置页 `reportRoute` 与返回键消费、移动不调用阅读命令。
- **未执行**：真实宿主 `plugin:news:refreshed` 经 HttpEventSink → AppView 的端到端（仅假宿主事件驱动）；移动真机验收（Android 嵌套 `AppView` 平台前置，A6/H7）；Tauri 宿主窗口实跑（只跑应用面预览页）。旧 Tauri 验证路径已退役。
