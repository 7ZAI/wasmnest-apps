# Changelog

本文件记录 **News**（`com.wasmnest.news`）的版本变更。桌面与移动端共用同一版本号、同一份 Rust 产物与发布 tag。

- 版本真源：`apps/news/{desktop,mobile}/plugin.json` 的 `version`，双端必须一致。
- 发布 tag：`news-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md)。
- 当前 `0.0.1` 为开发版本，尚未发布（没有 `news-v0.0.1` tag）。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 变更（NSH 前端迁移）

- 双端前端从 Vue 3 + Vite 挂载包 / 移动壳运行面重写为 NSH TSX（`nsh-ui/1`）：新增 `shared/`（signal store、纯逻辑、合并 i18n、自有 `ui` 层、FeedPane / HotPane / DetailPane / SettingsPane / forms）、`desktop/App.tsx` 与 `mobile/App.tsx`、`nsh.json`、`theme.json`、自有 `scripts/build.js`；删除旧 Vue / Vite / Vitest / preview / devMock / `entry.ts` / `activate` 与旧 SDK / `@tauri-apps/api` 依赖。
- `plugin.json` 双端去 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`、补 `contributes.uiEvents = ["plugin:news:refreshed"]`；移动端移除 `contributes.routes`（设置改为应用主面内自绘二级页 + `reportRoute`，A7）。Rust 双端共享产物与 36 / 30 条命令不变。
- `shared/store.ts` 经 `HostBridge` 覆盖信息流 / 详情 / 热榜 / 设置读写 / 阅读 / 导出 / 自动抓取；`onPluginEvent` 消费 `plugin:news:refreshed`；复制链接优先 `news.copy-link`，失败回退 `host.clipboard_write`，仍失败展示可选中链接；外链走 `host.open_external_url`；导出下载走 `host.save_file`。
- 原文快照（A8）在阅读态显性禁用「原文」入口并给出宿主未装配浏览器渲染能力的原因，不调用 `news.capture-page`。
- `test:run` 改为 `nsh test`：桌面 16 项（纯逻辑 8 + 无头界面 8）、移动 11 项（纯逻辑 8 + 移动界面 3）；新增 `DESIGN.md` 并更新 `README.md`。

### 新增

- 桌面设置页「数据」与「关于」重做：数据页按卡片分区管理自动抓取、配额、阅读缓存与导出；关于页展示应用信息、能力清单、双端差异与数据隐私说明。
- 配额改为可设置：每日入库上限（默认 200，范围 10–2000）与今日 / 每圈 / 每源展示上限均可在桌面设置页调整，越界值后端拒绝，保存后从下一次查询起生效。
- 内置源新增「人民网」与「澎湃新闻·时事」：用 HTTP 抓取首页 / 频道页的当日文章链接（标题、链接、发布日期），不依赖 RSS 与无头浏览器；种子版本升至 4，升级只补新增源，不复活已删默认项。
- 桌面正文阅读增加「文字 / 原文」切换：原文由宿主 Obscura 无头浏览器渲染整页快照，保留图片与 CSS 排版；`network:browser` 权限按需申请，快照不落本机库，超长页面截断并显性提示。
- 新增 `news.capture-page` 命令；移动端不声明、运行期按桌面专属命令拒绝。
- 移动端补齐平台热榜：新增「热榜」分段、平台筛选、排名列表与条目详情；`news.list-hot-providers` / `news.get-hot-board` 双端声明并可用，移动端预授权覆盖热榜平台域名。

### 变更

- 移除「实时」信息流：其 6 小时窗口与首次抓取排序和今日高度重叠，源抓取状态在设置 → 源 中已完整可见；主视图统一收敛为「今日 / 热榜 / 收藏」，双端一致。
- 「圈子」由独立主视图改为今日页内的筛选 chips：今日默认展示全部圈子，可按圈子过滤，不再出现与今日内容完全一致的第二个列表。
- 展示配额移除「实时视图最多显示」，保留今日 / 每圈 / 每源三项；`FeedView` 收敛为 `today` / `saved`，圈子过滤并入 `today` 的 `circleId` 参数。

## [0.0.1] - 2026-12-02

### 新增

- 双端个人新闻聚合：今日 / 圈子 / 实时 / 收藏四条信息流，桌面另有平台热榜；两端加载同一份 wasm 产物，Rust 为共享业务核 + 双端同构插件。
- 确定性热度分：新鲜度 × 源权重 × 圈子权重 × 来源数 `^0.75`；今日 / 圈子按分数降序，实时按首次抓到时间倒序，收藏按收藏时间倒序。
- 源管理：八种源种类（RSS / HN / Reddit / GitHub Trending / YouTube RSS / HTML 榜单 / X GraphQL / Instagram GraphQL），新增 / 编辑 / 删除 / 启停 / 权重 / 圈子归属；URL 校验与归一化，YouTube 频道页自动转订阅地址。
- 圈子管理：命名分组 + 权重；删除圈子不删源，源回到「未分组」。
- 内置 3 个圈子与 18 个源（含 9 个中文源），中文源首次权重更高；种子按版本增量升级，只补新增项，不复活用户删掉的源。
- 抓取与调度：桌面 15 分钟定时 + 激活 / 回前台补抓；移动打开 / 回前台 / 下拉刷新；手动刷新每源 60 秒防抖；失败退避 5 / 15 / 60 分钟，连续 3 次失败标红。
- 命令级预算：单次批量刷新 15 秒 / 6 个源，未处理源显性延后；停用置关闭信号，停用窗口内的刷新 / 热榜 / 阅读 / AI 命令立即失败。
- 去重：跨源同归一化 URL 合并并追加来源归属；同源标题指纹去重；v1 不做跨源事件聚类。
- 配额：滚动 24 小时入库上限 200 条；展示上限今日 100 / 每圈 40 / 每源 15、实时 50 / 每源 15，收藏不限；候选池 500，折叠原因分源 / 圈 / 全局计数。
- 清理：30 天前的非收藏条目与关联数据；每源抓取日志保留 200 行。
- 桌面正文阅读：订阅流全文入库时抽取，其余按需抓原文；自建 HTML 抽取、结构化块、链接密度与编码质量判据；非归档缓存 7 天、归档永久、总量软上限 128 MB；失败分类与旧正文 `stale` 回退。
- AI 摘要（默认关闭）：OpenAI 兼容端点与 BYOK；今日前 N 条批量摘要，后端单批 20 条、前端分片 5 条显示进度；单条 200 字；关闭时零 AI 请求。
- 平台热榜（桌面）：14 个平台，公开榜 + 登录态榜；成功快照缓存 10 分钟、失败复用窗口 2 分钟，失败保留旧榜并标 stale；单榜 30 条。
- 助手工具面：`news.today-summary` / `news.search-items` / `news.refresh-source` / `news.add-source` 四个工具。
- 数据导出：圈子、源（不含凭据）、AI 端点 / 模型 / 开关、已读与收藏 id 导出为 JSON；不含 API Key、凭据明文与正文缓存。
- 移动运行面：顶部分段 + 左右横滑、下拉刷新、抓取详情收起、设置二级页、系统浏览器打开原文、前端剪贴板回退。
- 桌面多任务卡片只读预览面（`mountPreview`）。
- 应用内检查更新入口（移动关于页）。

### 变更

- 桌面设置页改为整页二级面：竖排六页签、文字「返回」；源与圈子的新增 / 编辑一律走弹窗。
- 桌面「回到顶部」改用 SDK 共享组件，删除桌面应用内重复实现；移动保留跟随多个滚动区的应用内组件。
- 单条已读 / 未读与收藏保留；不提供「全部已读」批量操作。
- 首次抓取与后台刷新期间显示抓取加载遮罩，避免把「正在抓」看成空列表。

### 安全

- i18n 消息改为构建期预编译，移除运行时消息编译器，CSP 不需要 `unsafe-eval`。
- 授权源凭据与 AI Key 明文保存在本机插件库，界面只回掩码 / 末四位；日志与导出 JSON 不包含明文。
- 抓取只经宿主 `host.http_fetch`，应用内不直连网络；系统浏览器打开原文校验 http(s) scheme。
