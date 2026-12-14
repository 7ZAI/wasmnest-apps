# News（`com.wasmnest.news`）

个人新闻聚合：按源与圈子汇集 24 小时内的信息条，另有收藏与平台热榜。桌面三段（含热榜与正文阅读），移动两段；两端加载同一份 wasm。

`apps/news/{desktop,mobile}` **只有前端**，Rust 全在应用级 `apps/news/rust/`——双端加载同一份 wasm 产物（`apps/news/rust/plugin` 为双端同构 crate，`rust/core` 为共享业务核）。

|           | 桌面                                            | 移动                                                  |
| --------- | ----------------------------------------------- | ----------------------------------------------------- |
| 入口      | `src/entry.ts` → `mountApp` + `mountPreview`    | `src/index.ts` → `activate` / `deactivate`            |
| 插件形态  | `full`（`platform: "both"`）                    | `full`（`platform: "both"`）                          |
| 宿主位置  | 宿主侧边栏「新闻」                              | 宿主壳应用列表「新闻」                                |
| Rust 来源 | `rust/plugin`（同一 crate）                     | `rust/plugin`（`wasmnest.sharedRustManifest` 指向它） |
| 产物      | `wasmnest_plugin_news.wasm`                     | 同一份 `.wasm`                                        |
| 运行面    | 今日（可筛选圈子）/ 收藏 / 热榜三段 + 设置整页 | 今日（可筛选圈子）/ 收藏两段 + 设置二级页            |

## 功能特性

### 信息流

- **今日**：24 小时窗口，按确定性热度分排序——`新鲜度 × 源权重 × 圈子权重 × 来源数^0.75`，新鲜度以发布时间为基准、12 小时半衰期；同分按发布时间、再按 id 保证稳定。顶部圈子 chips 可按兴趣圈过滤；未归属的源聚合到「未分组」。
- **收藏**：收藏时间倒序，不设时间窗口；收藏条目不受 30 天清理影响。
- **已读与单项操作**：单条标记已读 / 未读、收藏 / 取消收藏；不提供「全部已读」。
- **复制与打开原文**：桌面复制走后端系统剪贴板；移动后端不支持剪贴板，前端回退 `navigator.clipboard`，失败时展示可选中链接。双端都可在系统浏览器打开原文，失败显性提示。

### 源与圈子

- **八种源种类**：`rss` / `hn` / `reddit` / `github-trending` / `youtube-rss` / `html-list` / `x-graphql` / `ig-graphql`。用户可选七种；`html-list` 只服务内置网页列表（当前为人民网首页与澎湃新闻时事频道），由 HTTP 直接解析页面数据，不对用户开放自定义选择器；`x-graphql` / `ig-graphql` 标为实验性。
- **管理**：源的新增 / 编辑 / 删除 / 启停 / 权重 / 圈子归属；圈子的新增 / 编辑 / 删除 / 权重。桌面与移动的表单共用同一套后端校验，URL 为空、非 http(s)、重复地址都会就地拒绝。
- **地址归一化**：YouTube 频道页自动转 `feeds/videos.xml`；订阅地址与条目 URL 归一化时剔除 `utm_*` / `fbclid` / `gclid` / `mc_eid`，其余 query 保序保留。
- **凭据**：授权源可保存 cookie / bearer / csrf / 自定义 UA；界面只显示掩码与长度，明文保存在本机，**不进日志、不进导出 JSON**。
- **内置数据**：3 个圈子（国内 / 科技 / 国际）与 20 个内置源（HN、GitHub Trending、Reddit r/worldnews、BBC World、The Verge、The Guardian World、3 个 YouTube 频道、11 个中文源，含人民网与澎湃新闻·时事网页列表）。中文源首次播种权重更高；种子按版本增量迁移，只补新增项，不复活用户删掉的源。

### 抓取与调度

- **桌面定时**：激活期注册 15 分钟 `news.tick`；激活 / 回到前台时距上次成功超过 15 分钟即补抓。
- **移动补抓**：没有宿主定时器，靠打开应用、回到前台与下拉刷新触发；不承诺后台实时。
- **手动刷新**：每源 60 秒防抖；失败退避 5 → 15 → 60 分钟（封顶 60 分钟），退避到期即重试、不再叠加 15 分钟节拍；连续 3 次失败标红并给出错误分类。
- **命令预算**：单次批量刷新最多 15 秒 / 6 个源，未处理源显性返回 `deferred` 并在界面提示「稍后继续」，不把长刷新拖过关闭窗口。
- **优雅关闭**：停用置进程内关闭信号，停用窗口内的刷新 / 热榜 / 阅读 / AI 命令立即失败；已发出的请求因宿主 HTTP 无取消原语不会被中断。前端有挂载实例级生命周期守卫，卸载后的迟到结果不弹错。
- **失败可见**：HTTP 状态、解析失败、授权拒绝、网络失败都按分类码上报；源列表、抓取日志与横幅逐条展示，不显示 0 条冒充成功。

### 去重、配额与清理

- **两级去重**：跨源同归一化 URL 合并为一条并追加来源归属（列表显示来源数）；同源地址不同但标题指纹相同则丢弃新条目。v1 不做跨源事件聚类，不同 URL 的同一事件保持两条。
- **入库配额**：默认滚动 24 小时最多新增 200 条，按源权重降序保留，超出部分显性计入 `quotaDropped`；桌面设置页可在 10–2000 条之间调整。
- **展示配额**：默认今日 100 条 / 每圈 40 / 每源 15；收藏不限。桌面设置页可在限定范围内调整这三项展示上限；候选池上限 500，折叠原因分「源 / 圈 / 全局」计数，界面可展开查看。
- **清理**：启动时删除 30 天前的非收藏条目及其关联数据；每源抓取日志保留最近 200 行。

### 正文阅读（仅桌面）

- 订阅流自带的全文（`content:encoded` 或长 HTML 描述）在入库时抽取为本机正文；其余条目按需抓原文。
- 自建轻量 HTML 抽取：优先 `article` / `main` 等语义容器，按链接密度与字符数筛选，过滤导航噪声；输出结构化块（标题 / 段落 / 列表 / 引用 / 代码）。
- 缓存策略：非归档正文 7 天，归档永久；本机正文总量软上限 128 MB，超出先淘汰最旧的非归档正文；单篇上限 256 KB / 2000 块，截断落在字符边界。
- 失败显性：抽取失败、编码异常、容量不足、URL 不可读都有分类；刷新失败时可保留旧正文并标 `stale`。
- 原文快照（桌面）：阅读态可切「文字 / 原文」；原文由宿主 Obscura 渲染整页 JPEG，保留图片、CSS 布局与排版，按需生成、不落本机库；超长页面截断并显性提示，互动内容仍走系统浏览器。
- 设置页可开关阅读、查看缓存条数 / 占用并清除（非归档 / 全部）；移动端归一为关闭，不提供阅读命令。

### AI 摘要（双端，默认关闭）

- 自配 OpenAI 兼容端点、模型与 API Key；Key 明文保存在本机，界面只回末四位与长度。
- 手动为「今日」前 N 条批量生成摘要（后端单批最多 20 条，前端分片 5 条并显示进度）；单条摘要上限 200 字，按句子边界截断。
- 关闭时**不存在任何 AI 请求**；失败按鉴权 / 网络 / 结构分类，不伪造摘要。
- 助手代抓路径保留为显性不可用（`news.assistant-fetch`），不静默回退。

### 平台热榜（仅桌面）

- 14 个平台：知乎 / B 站 / 百度 / 头条 / V2EX / 掘金 / 澎湃 / 少数派为公开榜；微博 / 抖音 / 小红书 / X / Instagram / YouTube 需要登录态凭据。
- 榜单按平台保存点时刻快照：成功缓存 10 分钟，失败复用窗口 2 分钟；刷新失败保留上一次成功快照并标 `stale`，不显示空榜。
- 单榜最多 30 条，条目详情并入应用内统一详情页；授权缺失或过期给出「去设置」入口。

### 助手工具面

`plugin.json.contributes.assistantTools` 声明四个工具：`news.today-summary`（读今日头条）、`news.search-items`（搜索本地条目）、`news.refresh-source`（刷新单源）、`news.add-source`（新增源）。前两个只读，后两个为写风险。助手侧调用与界面走同一套命令与校验。

### 双端运行面

- 桌面：设置是整页二级面（非弹窗），竖排六页签（源 / 圈子 / AI / 日志 / 数据 / 关于），文字「返回」；源与圈子的新增 / 编辑一律走弹窗。回到顶部使用 SDK 共享组件。
- 移动：顶部分段 + 左右横滑切页；首次补抓显示抓取加载弹窗；下拉才展开截止时间 / 配额 / 失败源等详情；设置走宿主二级页，同样六页签。返回逐级回到列表 / 主界面。回到顶部保留应用内组件（需要跟随信息流 / 详情 / 设置三个不同滚动区）。
- 双端 i18n 均为构建期预编译（zh-CN / en），不依赖运行时消息编译器。

## 使用方式

**桌面**：侧边栏「新闻」→ 默认落在「今日」→ 顶部分段切换今日 / 收藏 / 热榜，今日页顶部 chips 可筛选圈子 → 点卡片看摘要与来源，可进正文阅读；右上齿轮进设置，管理源、圈子、凭据、AI、抓取日志、配额、正文缓存与导出。

**移动**：宿主壳应用列表打开「新闻」→ 顶部分段或左右滑切换 → 点卡片看详情，可收藏、标记已读、复制链接或浏览器打开 → 右下角圆球进设置二级页。

## 实现结构

### 工程布局

| 路径                                                           | 职责                                                                                                                                                                  |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rust/core/src/domain.rs`                                      | 双端 wire 形状：视图、信息条、源 / 圈子、设置、正文、配额、错误分类词表                                                                                               |
| `rust/core/src/ports.rs`                                       | 出网 / 库 / 时钟 / 调度 / 剪贴板 / 日志 / 事件 / 助手 / 配额临界区 / 生命周期端口                                                                                     |
| `rust/core/src/adapters/`                                      | 八种源种类的请求构造与解析（RSS、HN、Reddit、GitHub Trending、YouTube、GraphQL、HTML 榜单）                                                                           |
| `rust/core/src/{urlutil,dedup,views,schedule,quota,budget}.rs` | URL 归一化与指纹、去重判据、热度分与窗口、补抓 / 防抖 / 退避、展示与入库配额、命令预算                                                                                |
| `rust/core/src/{engine,hot,reader,summary,commands,store}.rs`  | 抓取编排与视图装配、热榜、正文阅读、AI 摘要、写路径校验与导出、`plugin.db` 表结构与读写                                                                               |
| `rust/plugin/src/platform.rs`                                  | 运行期端探测：定时器与系统剪贴板只在桌面可用，未知端值显性失败                                                                                                        |
| `rust/plugin/src/host_ports.rs`                                | 端口 trait 的宿主实现；只做类型转换与错误分类，判据全在核里                                                                                                           |
| `rust/plugin/src/lib.rs`                                       | 激活 / 停用、命令分派、刷新与配额锁、关闭信号                                                                                                                         |
| `desktop/src/components/`                                      | NewsView / NewsCard / NewsDetail / NewsReader / HotBoardPanel / SettingsPanel / SourceForm / CircleForm / CredentialForm / QuotaBar / DetailPage / 预览面 |
| `desktop/src/composables/`                                     | `useNewsFeed`（列表 / 详情 / 刷新 / 收藏）/ `useSettings` / `useReader` / `useHotBoard` / `useLifecycle`                                                              |
| `mobile/src/components/`                                       | NewsView / NewsCard / SettingsPage / SourceForm / CircleForm / CredentialForm / QuotaBar / BackToTopButton / 抓取加载遮罩                                             |
| `mobile/src/composables/`                                      | `useNewsFeed` / `useSettings` / `useSwipe` / `useLifecycle`                                                                                                           |

### 关键约定

- **核不读时钟**：所有需要「现在」的判据（窗口、退避、排序）都接显式 `now_ms`，native 单测可用任意时间点直测。
- **核零 SDK 依赖**：出网、库、剪贴板、定时器全经端口；插件层 1:1 委派，不在适配层做业务判据。
- **双端单产物**：移动端在运行期探测平台后拒绝阅读与热榜命令（在参数解析前报 `unknown command`）；桌面才注册定时器与系统剪贴板。失败不伪装成功。
- **错误契约**：命令失败统一 `Err`，消息形如 `<分类码>: <原因>`；抓取失败不是命令错误，`news.refresh-*` 以结果字段返回并按源展示。
- **构建目标**：双端共享产物源使用 `wasm32-unknown-unknown` + SDK `componentize` 工具，不使用桌面常见的 wasip3 直出；移动端 `build` 直接指向平台仓 `wasmnest-mobile/scripts/plugin-build.js`（SDK CLI 不读 `sharedRustManifest`）。

## 命令面

桌面 36 条、移动 28 条；移动不声明 `news.tick` 与阅读 / 热榜 / 原文快照命令，其余同名。

| 用途               | 命令                                                                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 视图 / 详情        | `news.list-feed`、`news.get-item`、`news.list-circles`、`news.list-sources`                                                  |
| 刷新 / 调度        | `news.refresh-all`、`news.refresh-stale`、`news.refresh-source`、`news.tick`（桌面）                                         |
| 已读 / 收藏 / 链接 | `news.mark-read`、`news.set-favorite`、`news.copy-link`                                                                      |
| 源 / 圈子          | `news.add-source`、`news.update-source`、`news.delete-source`、`news.add-circle`、`news.update-circle`、`news.delete-circle` |
| 凭据               | `news.list-credentials`、`news.save-credential`、`news.delete-credential`                                                    |
| 正文（桌面）       | `news.read-item`、`news.archive-item-content`、`news.reader-stats`、`news.clear-reader-cache`、`news.capture-page`           |
| 热榜（桌面）       | `news.list-hot-providers`、`news.get-hot-board`                                                                              |
| 设置 / 数据        | `news.get-settings`、`news.set-settings`、`news.list-fetch-log`、`news.quota-status`、`news.export-json`                     |
| AI / 助手          | `news.ai-summarize`、`news.today-summary`、`news.search-items`、`news.assistant-fetch`                                       |

导出 JSON 包含圈子、源（不含凭据）、设置中的 AI 端点 / 模型 / 开关、已读与收藏 id；**不含** API Key、凭据明文与正文缓存。桌面可下载或复制，移动展示只读文本框并可复制。

## 数据与存储

业务数据全部在插件私有库 `plugin.db`（`storage` 权限），宿主只提供无业务语义的数据库原语。

| 表                                      | 职责                                       |
| --------------------------------------- | ------------------------------------------ |
| `meta`                                  | schema 版本、种子版本                      |
| `circles` / `sources` / `source_state`  | 圈子、源与最近抓取 / 退避状态              |
| `items` / `item_origins` / `item_state` | 信息条、来源归属、已读 / 收藏状态          |
| `credentials`                           | 授权源凭据（明文存库，界面只回掩码）       |
| `settings`                              | AI 开关 / 端点 / 模型 / Key、阅读开关      |
| `fetch_log`                             | 逐次抓取记录（每源保留 200 行）            |
| `hot_board`                             | 各平台热榜点时刻快照与失败标记             |
| `item_content`                          | 正文缓存（结构化块、容量、归档、失败原因） |

迁移逐条 `CREATE TABLE IF NOT EXISTS` + 旧库补列，重复执行幂等；不使用事务包装或 `user_version`。

## 权限

| 端   | 权限                      | 用途                          |
| ---- | ------------------------- | ----------------------------- |
| 桌面 | `network:http`            | 抓取源、热榜、正文与 AI 请求  |
| 桌面 | `network:browser`         | 原文快照（宿主无头浏览器）    |
| 桌面 | `storage`                 | `plugin.db` 与设置            |
| 桌面 | `timer:schedule`          | 15 分钟定时刷新               |
| 桌面 | `clipboard:write`         | 复制原文链接                  |
| 桌面 | `ui:sidebar`              | 侧边栏入口                    |
| 移动 | `network:http`、`storage` | 同上（无定时器 / 系统剪贴板） |
| 移动 | `network:browser`        | 共享产物声明；移动宿主返回 `browser.unsupported`，命令面不暴露 |
| 移动 | `system:open`             | 系统浏览器打开原文            |
| 移动 | `ui:back`、`ui:route`     | 返回键与设置二级页路由        |

移动端另声明 `preauthUrls`，覆盖全部内置源域名与 OpenAI 兼容端点，减少运行期逐次授权弹窗；首次访问未预授权的自定义域名仍会触发宿主授权询问。热榜仅桌面提供，不在移动预授权面内。

## 开发与构建

> 包管理器一律 pnpm；`test:run` 而非 `test`（后者是 watch，不退出）。桌面产物默认写本仓 `.build/plugins/<appId>/`，写平台宿主 resources 需显式 `--out`。

### 桌面（`apps/news/desktop/`）

| 命令                                                   | 说明                                                                                         |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `pnpm install`                                         | 安装依赖                                                                                     |
| `pnpm run dev`                                         | `build.js --watch`                                                                           |
| `pnpm run dev:host`                                    | 起真实桌面宿主（产物写 `.dev-host/plugins`，宿主 watcher 热重载）                            |
| `pnpm run build`                                       | vite → cargo（`wasm32-unknown-unknown`）→ componentize → `.build/plugins/com.wasmnest.news/` |
| `pnpm run build:frontend` / `build:rust`               | 分段构建                                                                                     |
| `pnpm run test:run`                                    | vitest 单测                                                                                  |
| `cargo test --manifest-path ../rust/core/Cargo.toml`   | 共享核 native 单测                                                                           |
| `cargo test --manifest-path ../rust/plugin/Cargo.toml` | 插件层 native 单测（不展开 `#[plugin_api]` 宏）                                              |

### 移动（`apps/news/mobile/`）

| 命令                | 说明                                                                     |
| ------------------- | ------------------------------------------------------------------------ |
| `pnpm install`      | 安装依赖                                                                 |
| `pnpm run dev`      | SDK dev-shell（命令走 mock，不跑 WASM）                                  |
| `pnpm run build`    | 直接调平台仓 `wasmnest-mobile/scripts/plugin-build.js`（需 R1 同场布局） |
| `pnpm run test:run` | vitest 单测                                                              |

### 端到端（应用仓根）

```bash
node scripts/e2e.mjs --app news --isolate          # 桌面单端；--isolate 让数据落临时目录
node scripts/e2e-mobile.mjs --app news             # 真机单端：真宿主 + 真 wasm
```

桌面 `--isolate` 会新建测试源 / 圈子 / 凭据，跑完即弃。真实网络抓取、跨源合并、授权源有效性与 AI 真实摘要不在自动化套件内，按 `docs/verification/news.md` 人工验证。

## 测试

- **桌面单测**（16 个文件）：挂载契约与预览面、信息流 / 详情两分支、设置与源 / 圈子弹窗、热榜、格式化、配额条、生命周期守卫与卸载后迟到结果、抓取加载遮罩。
- **移动单测**（10 个文件）：契约、信息流与详情、设置页、横滑仲裁、滚动与回到顶部、配额条、抓取加载遮罩、卸载后迟到结果。
- **共享核 / 插件层 native 单测**：URL 归一化、去重判据、热度分与窗口、补抓 / 防抖 / 退避、展示与入库配额、RSS / Atom / JSON / 榜单解析、正文抽取与容量淘汰、AI 请求与截断、命令预算、优雅关闭、双端命令清单与平台拒绝分支。
- **E2E**：`e2e/specs/news.spec.ts`（桌面 28 例）、`e2e/mobile/news-shell.spec.ts`（真机 7 例）。

## 排障

| 现象                   | 原因 / 处理                                                                                                      |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 首屏空、源全失败       | 首次访问域名时拒绝了宿主网络授权，或源地址不可达。到设置 → 日志看分类与 HTTP 状态，再在源列表点「立即重试」      |
| 刷新只处理了一部分源   | 单次命令 15 秒 / 6 源预算，剩余源显性延后；再触发一次或等下一轮                                                  |
| 授权源一直失败         | X / Instagram 为实验性源，接口或凭据字段会变；确认 cookie / bearer / csrf 完整，过期后重新录入，不降级为匿名抓取 |
| 桌面能读正文、移动不能 | 预期：正文阅读与热榜仅桌面提供，移动端归一关闭阅读且不声明相关命令                                               |
| AI 摘要按钮不可用      | AI 默认关闭；先在设置 → AI 打开开关并保存端点 / 模型 / Key                                                       |
| 热榜显示「可能已过期」 | 本次刷新失败，界面保留上一份成功快照；看错误分类并重试或补凭据                                                   |
| 升级后多出中文源       | 种子版本增量迁移（v2 / v3）只补新增项；用户删掉的旧默认源不会复活                                                |
| 条目一直不消失         | 非收藏条目保留 30 天；收藏永不清，需手动取消收藏或导出后处理                                                     |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构与单产物说明：`docs/CODE-MAP.md`
- 双端前端形态：`docs/FRONTEND.md`；后端规范：`docs/BACKEND.md`；E2E：`docs/E2E.md`
- 抓取只经宿主出网：`docs/adr/0010-news-egress-only-via-host-http.md`
- 助手代抓保持不可用：`docs/adr/0011-news-assistant-fetch-stays-unimplemented.md`
- 功能验收模板：`docs/verification/news.md`；领域词表：`GLOSSARY.md`
