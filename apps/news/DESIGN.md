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

`theme.json` 复用服务层统一暖色语义 token（浅 / 深两套）。展示代码只用语义 token class（`bg-background`、`bg-card`、`text-muted-foreground`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角。

## `ui` 层（`shared/ui.tsx`）

`Button`（primary / secondary / ghost / danger，size / selected / busy / disabled）、`Card`、`TextField`（单行 / 多行 / masked）、`SelectField`（`nsh/base` Select + 自绘 trigger）、`NumberField`（`nsh/base` NumberInput + 自绘加减 glyph）、`Switch`、`Tabs`、`Modal`（原生 Dialog + Scroll）、`ConfirmDialog`（原生 Dialog）、`Notice`、`Tag`、`EmptyState`、`Hint`、`FieldLabel`。页面只组合这些组件。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 主视图 / 设置页签切换（selected） | `variant="primary"` + `selected` 样式切换 | 150ms ease-out | 即时 |
| 卡片 / 热榜行 hover | `hover:bg-muted`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 详情 / 弹层 / 确认框出现 | `nsh/base` Dialog / 条件渲染 | 原生 | 原生 |
| 刷新中 / 保存中（busy） | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme`（nsh-sdk） | 原生 token 切换 | 原生 |

## 验证记录

- 桌面：`nsh check` 通过；`nsh test` **16 passed**（纯逻辑 8 + 无头界面 8）；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_news.wasm`（`wasmHash` 注入）；插件 native 单测 **29 passed**。
- 移动：`nsh check` 通过；`nsh test` **11 passed**（纯逻辑 8 + 移动界面 3）；`pnpm run build` 产出同上（同一份 wasm 摘要）。
- 覆盖：首屏取数与圈子筛选、详情已读 / 收藏 / 复制兜底、宿主剪贴板与外链失败提示、刷新横幅与 `plugin:news:refreshed` 事件重载、热榜切换 / stale / empty、源表单校验与增改删 + 后端错误 toast、圈子 / 凭据 / AI / 数据页签（刷新间隔、阅读清理、导出 JSON 复制与下载）、阅读流程与原文快照显性禁用、移动设置页 `reportRoute` 与返回键消费、移动不调用阅读命令。
- **未执行**：真实宿主窗口截图与明暗两套视觉核对（仅无头验证）；真实宿主 `plugin:news:refreshed` 经 HttpEventSink → AppView 的端到端（仅假宿主事件驱动）；移动真机验收（Android 嵌套 `AppView` 平台前置，A6）；`docs/verification/news.md` 旧 Tauri 路径待收口阶段重写。
