/**
 * 简体中文文案（域消息表；key 由 index.ts 补 `com.wasmnest.news.` 前缀）
 *
 * 这里是文案真源：`messages.ts` 的类型与 `en.ts` 的完整性都以本表为准，
 * 新增 key 时英文表缺项会直接编译失败。
 */
const zhCN = {
  // ==================== 视图 ====================
  'news.view.today': '今日',

  'news.view.saved': '收藏',
  'news.view.hot': '热榜',
  'news.view.ungrouped': '未分组',
  'news.view.allCircles': '全部',

  // ==================== 工具栏 ====================
  'news.toolbar.refresh': '刷新',
  'news.toolbar.refreshing': '正在刷新',
  'news.toolbar.settings': '设置',
  'news.toolbar.close': '关闭',

  'news.toolbar.back': '返回',
  'news.toolbar.search': '搜索',
  'news.toolbar.backToTop': '回到顶部',

  'news.crawling.title': '正在爬取数据网站',
  'news.crawling.hint': '请稍候，抓取完成后会自动更新',

  // ==================== 列表头 ====================
  'news.feed.todayHint': '过去 24 小时，按热度排序',
  'news.feed.circlesHint': '按圈子过滤，组内按热度排序',

  'news.feed.savedHint': '收藏的条目，永不被清理',
  'news.feed.cutoff': '数据截止 {time}',
  'news.feed.count': '{count} 条',

  // ==================== 配额 ====================
  'news.quota.title': '今日配额',
  'news.quota.newToday': '今日新增 {count}/{limit}',
  'news.quota.dropped': '已丢弃 {count}',
  'news.quota.droppedNote': '按轮次累计：同一链接每轮重试各计一次',
  'news.quota.folded': '还有 {count} 条',
  'news.quota.foldedCapped': '（按最近候选统计）',
  'news.quota.truncated': '候选已达取数上限，仅统计最近候选',
  'news.quota.savedCapped': '收藏超过显示上限，仅显示最近条目',
  'news.quota.unavailable': '配额统计不可用',

  'news.quota.limits': '今日 {today} · 每圈 {circle} · 每源 {source}',

  // ==================== 空态 ====================
  'news.feed.emptyToday.title': '过去 24 小时还没有内容',
  'news.feed.emptyToday.body': '添加一个源，或点刷新抓取最新内容。',
  'news.feed.emptyCircles.title': '这个圈子还没有内容',
  'news.feed.emptyCircles.body': '把源挂进这个圈子，或换一个圈子看看。',

  'news.feed.emptySaved.title': '还没有收藏',
  'news.feed.emptySaved.body': '打开条目详情，点收藏把它留在这里。',
  'news.feed.foldedEmptyTitle': '可呈现的条目都已被配额折叠',
  'news.feed.foldedEmptyBody': '换一个圈子，或等待下一轮抓取。',
  'news.feed.addSource': '添加源',
  'news.feed.emptySourcesTitle': '已添加的源',
  'news.feed.emptySourcesBody': '这些源暂时没有内容。点刷新重抓，或到设置里检查地址与授权。',

  // ==================== 热榜 ====================
  'news.hot.title': '平台热榜',
  'news.hot.hint': '公开榜单，按平台查看；成功快照缓存 10 分钟',
  'news.hot.providers': '热榜平台',
  'news.hot.provider.zhihu': '知乎热榜',
  'news.hot.provider.bilibili': '哔哩哔哩',
  'news.hot.provider.baidu': '百度热搜',
  'news.hot.provider.toutiao': '今日头条',
  'news.hot.provider.v2ex': 'V2EX',
  'news.hot.provider.juejin': '掘金',
  'news.hot.provider.thepaper': '澎湃热闻',
  'news.hot.provider.sspai': '少数派',
  'news.hot.provider.weibo': '微博热搜',
  'news.hot.provider.douyin': '抖音热搜',
  'news.hot.provider.xiaohongshu': '小红书',
  'news.hot.provider.x': 'X 趋势',
  'news.hot.provider.instagram': 'Instagram',
  'news.hot.provider.youtube': 'YouTube 热门',
  'news.hot.count': '{count} 条',
  'news.hot.refresh': '刷新热榜',
  'news.hot.refreshing': '正在刷新热榜',
  'news.hot.updated': '更新于 {time}',
  'news.hot.stale': '更新失败，显示上次抓取的数据',
  'news.hot.errorTitle': '热榜读取失败',
  'news.hot.empty': '这个榜单暂时没有数据',
  'news.hot.emptyBody': '稍后重试，或换一个平台。',
  'news.hot.retry': '重试',
  'news.hot.openSettings': '去设置',
  'news.hot.sourceNote': '数据来自各平台公开榜单，版权归原平台所有。',
  'news.hot.authMissing': '需要登录凭据',
  'news.hot.authReady': '凭据已配置',
  'news.hot.authHint':
    '在「设置 → 源 → 凭据」添加该平台的浏览器 Cookie 后再刷新；凭据只保存在本机。',
  'news.hot.detail.title': '热榜条目',
  'news.hot.detail.backToList': '返回热榜',
  'news.hot.detail.rank': '第 {rank} 位',
  'news.hot.detail.noSummary': '这个平台没有提供简介，可在系统浏览器中打开原文。',
  'news.hot.detail.copy': '复制链接',
  'news.hot.detail.openHint': '应用内不展示原文，可在系统浏览器中打开。',

  // ==================== 卡片 ====================
  'news.card.sources': '{count} 个来源',
  'news.card.unread': '未读',

  // ==================== 详情 ====================
  'news.detail.title': '条目详情',
  'news.detail.backToList': '返回列表',
  'news.detail.summary': '摘要',
  'news.detail.noSummary': '这条内容没有摘要，可在系统浏览器中打开原文。',
  'news.detail.origins': '来源（{count}）',
  'news.detail.copy': '复制链接',
  'news.detail.openBrowser': '浏览器打开',
  'news.detail.favorite': '收藏',
  'news.detail.unfavorite': '取消收藏',
  'news.detail.markRead': '标记已读',
  'news.detail.markUnread': '标记未读',
  'news.detail.openHint': '应用内不展示正文，可在系统浏览器中打开原文。',
  'news.detail.assistantFetch': '用助手抓取',
  'news.detail.assistantUnavailable': '当前宿主助手未提供该能力',
  'news.detail.copyFallbackTitle': '无法自动复制，请手动选择下面的链接',
  'news.detail.copyFallbackClose': '知道了',
  'news.detail.read': '阅读全文',
  'news.detail.back': '返回摘要',
  'news.detail.archive': '保存到本机',
  'news.detail.archived': '已归档',
  'news.detail.readerHint': '正文只存本机；原文快照按需生成、不落盘，图片不缓存；站点可能要求登录或付费。',

  // ==================== 阅读态 ====================
  'news.reader.loading': '正在抓取并解析正文，请稍候…',
  'news.reader.retry': '重试',
  'news.reader.copy': '复制链接',
  'news.reader.source': '原文链接',
  'news.reader.stale': '更新失败，显示上次抓取的正文',
  'news.reader.truncated': '正文过长，已截断显示',
  'news.reader.settingsLoadFailed': '读取阅读设置失败，已按上次状态或默认开启显示。',
  'news.reader.openSettings': '去设置',
  'news.reader.snapshot.modeLabel': '阅读方式',
  'news.reader.snapshot.modeText': '文字',
  'news.reader.snapshot.modeOriginal': '原文',
  'news.reader.snapshot.loading': '正在生成原文快照，请稍候…',
  'news.reader.snapshot.retry': '重试',
  'news.reader.snapshot.truncated': '原文过长，快照已截断；可到系统浏览器查看完整页面',
  'news.reader.snapshot.hint':
    '快照由宿主浏览器渲染，保留原文图片与排版；文字不可选中，互动内容请到系统浏览器查看。',

  // ==================== 设置 ====================
  'news.settings.title': '新闻设置',
  'news.settings.tab.sources': '源',
  'news.settings.tab.circles': '圈子',
  'news.settings.tab.ai': 'AI 摘要',
  'news.settings.tab.log': '抓取记录',
  'news.settings.tab.data': '数据',
  'news.settings.tab.about': '关于',

  // ==================== 源 ====================
  'news.settings.sources.add': '添加源',
  'news.settings.sources.edit': '编辑',
  'news.settings.sources.empty': '还没有源。添加一个 RSS 地址开始。',
  'news.settings.sources.delete': '删除源',
  'news.settings.sources.deleteConfirm': '删除「{name}」？它抓到的条目若没有其它来源会从列表消失。',
  'news.settings.sources.enabled': '启用',
  'news.settings.sources.disabled': '已停用',
  'news.settings.sources.weight': '权重',
  'news.settings.sources.circle': '圈子',
  'news.settings.sources.neverFetched': '未抓取',
  'news.settings.sources.lastOk': '上次成功 {time}',
  'news.settings.sources.nextRetry': '下次重试 {time}',
  'news.settings.sources.failing': '连续失败 {count} 次',
  'news.settings.sources.experimental': '实验性',
  'news.settings.sources.credentialMissing': '缺少凭据',
  'news.settings.sources.retry': '立即重试',
  'news.settings.sources.netAuthHint':
    '自定义域名在移动端首次访问会触发宿主授权询问；拒绝后在此点「立即重试」，不要当成空源。',
  'news.settings.sources.kind.rss': 'RSS / Atom',
  'news.settings.sources.kind.hn': 'Hacker News',
  'news.settings.sources.kind.reddit': 'Reddit 榜单',
  'news.settings.sources.kind.github-trending': 'GitHub Trending',
  'news.settings.sources.kind.youtube-rss': 'YouTube 频道',
  'news.settings.sources.kind.x-graphql': 'X（实验性）',
  'news.settings.sources.kind.ig-graphql': 'Instagram（实验性）',
  'news.settings.sources.kind.html-list': '网页列表（内置）',
  'news.settings.sources.kind.weibo': '微博',
  'news.settings.sources.kind.douyin': '抖音',
  'news.settings.sources.kind.xiaohongshu': '小红书',
  'news.settings.sources.kind.youtube': 'YouTube',

  // ==================== 源表单 ====================
  'news.settings.sourceForm.titleNew': '新增源',
  'news.settings.sourceForm.titleEdit': '编辑源',
  'news.settings.sourceForm.name': '名称',
  'news.settings.sourceForm.url': '地址',
  'news.settings.sourceForm.kind': '种类',
  'news.settings.sourceForm.weight': '权重（0.5 – 2.0）',
  'news.settings.sourceForm.circle': '所属圈子',
  'news.settings.sourceForm.credential': '凭据',
  'news.settings.sourceForm.save': '保存',
  'news.settings.sourceForm.cancel': '取消',
  'news.settings.sourceForm.nameRequired': '请填写名称',
  'news.settings.sourceForm.urlRequired': '请填写地址',
  'news.settings.sourceForm.invalidUrl': '地址必须是 http(s) 开头的完整链接',
  'news.settings.sourceForm.duplicateUrl': '这个地址已经添加过了',
  'news.settings.sourceForm.authRequired': '实验性源需要先添加并选择凭据',
  'news.settings.sourceForm.youtubeHint': '填频道页（/channel/UC…）或 feeds/videos.xml 地址',
  'news.settings.sourceForm.redditHint': '填 r/子版 或完整 .json 地址',
  'news.settings.weight.increase': '增加权重',
  'news.settings.weight.decrease': '减少权重',

  // ==================== 圈子 ====================
  'news.settings.circles.titleNew': '新建圈子',
  'news.settings.circles.titleEdit': '编辑圈子',
  'news.settings.circles.add': '新建圈子',
  'news.settings.circles.edit': '编辑圈子',
  'news.settings.circles.name': '名称',
  'news.settings.circles.weight': '权重（0.5 – 2.0）',
  'news.settings.circles.sources': '{count} 个源',
  'news.settings.circles.empty': '还没有圈子。圈子用来给不同兴趣分组，并影响排序。',
  'news.settings.circles.delete': '删除圈子',
  'news.settings.circles.deleteConfirm': '删除「{name}」？它下面的源会回到「未分组」，条目保留。',
  'news.settings.circles.nameRequired': '请填写圈子名称',
  'news.settings.circles.duplicate': '已有同名圈子',

  // ==================== 凭据 ====================
  'news.settings.credentials.title': '凭据（实验性源）',
  'news.settings.credentials.add': '添加凭据',
  'news.settings.credentials.edit': '编辑凭据',
  'news.settings.credentials.label': '标签',
  'news.settings.credentials.cookie': 'Cookie',
  'news.settings.credentials.bearer': 'Bearer token',
  'news.settings.credentials.csrf': 'CSRF token（可选）',
  'news.settings.credentials.secretRequired': '请至少填 Cookie 或 Bearer token',
  'news.settings.credentials.masked': '已保存：{mask}',
  'news.settings.credentials.plaintext':
    '凭据以明文保存在本机（宿主没有系统密钥环），不会写入日志、错误信息或导出文件。',
  'news.settings.credentials.hint':
    '微博 / 抖音 / 小红书 / YouTube 填 Cookie；X 需 Cookie + Bearer（CSRF 可留空，自动读取 ct0）；Instagram 填 sessionid Cookie。',
  'news.settings.credentials.cookieRequired': '该平台需要 Cookie；Bearer 不能代替登录态',
  'news.settings.credentials.delete': '删除凭据',
  'news.settings.credentials.deleteConfirm': '删除凭据「{label}」？引用它的源会变成「缺少凭据」。',

  // ==================== AI ====================
  'news.settings.ai.enabled': '启用 AI 摘要',
  'news.settings.ai.baseUrl': '端点（OpenAI 兼容）',
  'news.settings.ai.model': '模型',
  'news.settings.ai.apiKey': 'API Key',
  'news.settings.ai.keySaved': '已保存：{mask}',
  'news.settings.ai.keyHint': '留空表示不修改已保存的 Key',
  'news.settings.ai.plaintext':
    'API Key 以明文保存在本机（宿主没有系统密钥环），日志只记录长度，不记录内容。',
  'news.settings.ai.save': '保存设置',
  'news.settings.ai.saved': '已保存',
  'news.settings.ai.summarizeToday': '为今日前 20 条生成摘要',
  'news.settings.ai.summarizing': '正在生成 {done}/{total}',
  'news.settings.ai.disabled': 'AI 摘要在关闭状态不会发出任何请求',
  'news.settings.ai.configureFirst': '请先填写端点、模型与 Key',
  'news.settings.ai.result': '成功 {ok} 条，失败 {failed} 条',
  'news.settings.ai.itemResult': '{name}：{result}',

  // ==================== 抓取记录 ====================
  'news.settings.log.title': '最近 200 条抓取记录',
  'news.settings.log.empty': '还没有抓取记录。',
  'news.settings.log.source': '源',
  'news.settings.log.time': '时间',
  'news.settings.log.duration': '耗时',
  'news.settings.log.items': '条目',
  'news.settings.log.result': '结果',
  'news.settings.log.ok': '成功',
  'news.settings.log.failed': '失败',

  // ==================== 数据 ====================
  'news.settings.data.title': '数据',
  'news.settings.data.subtitle': '管理自动抓取、配额、阅读缓存与数据导出。',
  'news.settings.data.export': '导出 JSON',
  'news.settings.data.exportHint': '导出包含源、圈子、已读与收藏状态；明确排除凭据与 AI 密钥。',
  'news.settings.data.exported': '导出内容已生成，可直接下载或复制',
  'news.settings.data.download': '下载文件',
  'news.settings.data.copy': '复制 JSON',
  'news.settings.data.summary': '{sources} 个源 · {circles} 个圈子',

  // ==================== 配额 ====================
  'news.settings.quota.title': '配额',
  'news.settings.quota.hint': '配额决定新条目入库与各视图展示的条数上限；保存后从下一次查询起生效。',
  'news.settings.quota.ingestTitle': '入库配额',
  'news.settings.quota.displayTitle': '展示配额',
  'news.settings.quota.ingestDaily': '每日新增入库上限',
  'news.settings.quota.ingestHint': '滚动 24 小时内最多写入的新条目',
  'news.settings.quota.todayTotal': '今日视图最多显示',
  'news.settings.quota.perCircle': '每个圈子最多显示',
  'news.settings.quota.perSource': '每个来源最多显示',

  'news.settings.quota.range': '范围 {min}–{max}',
  'news.settings.quota.save': '保存配额',
  'news.settings.quota.reset': '恢复默认',
  'news.settings.quota.saved': '配额已保存',
  'news.settings.quota.invalid': '{field}应在 {min}–{max} 之间',

  // ==================== 自动抓取 ====================
  'news.settings.refresh.title': '自动抓取',
  'news.settings.refresh.hint':
    '打开应用、回到前台或定时器到点时，只抓「距上次成功已超过所选间隔」的源；手动刷新不受此限制。',
  'news.settings.refresh.minutes': '{count} 分钟',
  'news.settings.refresh.hours': '{hours} 小时',

  // ==================== 阅读 ====================
  'news.settings.reader.title': '阅读',
  'news.settings.reader.enabled': '在应用内阅读全文',
  'news.settings.reader.hint':
    '开启后可抓取原文正文并在应用内阅读。正文只存本机，图片不缓存；站点可能要求登录或付费。',
  'news.settings.reader.usage': '缓存 {cachedCount} 篇 · 归档 {archivedCount} 篇',
  'news.settings.reader.bytes': '占用 {bytes}',
  'news.settings.reader.clearCache': '清除阅读缓存',
  'news.settings.reader.clearAll': '清空全部正文',
  'news.settings.reader.clearCacheConfirm': '删除所有未归档正文？',
  'news.settings.reader.clearAllConfirm': '删除全部正文（含归档）？收藏状态不变，之后可重新抓取。',
  'news.settings.reader.cleared': '已清除 {count} 篇（{bytes}）',
  'news.settings.reader.confirm': '确定',
  'news.settings.reader.cancel': '取消',

  // ==================== 自启 ====================
  'news.settings.autostart.title': '自动启动',
  'news.settings.autostart.on': '开',
  'news.settings.autostart.off': '关',
  'news.settings.autostart.unknown': '由宿主管理',
  'news.settings.autostart.pathDesktop': '主屏 → 系统应用 → news → 自启',
  'news.settings.autostart.pathMobile': '应用详情 → 自启',
  'news.settings.autostart.note':
    '应用内只能查看，不能修改；请按上面的路径在宿主里开启。开启后重启宿主，定时抓取才会在未打开界面时继续。',

  // ==================== 关于 ====================
  'news.settings.about.name': 'News',
  'news.settings.about.tagline': '个人新闻聚合，按圈子组织你关心的世界。',
  'news.settings.about.version': '版本 {version}',
  'news.settings.about.featuresTitle': '能做什么',
  'news.settings.about.featureFeeds': '今日信息流与收藏，统一去重与权重排序',
  'news.settings.about.featureSources': 'RSS、网页列表、热榜与授权源，源与圈子自由配置',
  'news.settings.about.featureReader': '正文阅读与原文快照，收藏稍后读',
  'news.settings.about.featureAi': '可选 AI 摘要，也可完全关闭',
  'news.settings.about.platformsTitle': '双端差异',
  'news.settings.about.platformDesktopName': '桌面',
  'news.settings.about.platformDesktop':
    '按设置的间隔自动抓取；复制链接使用系统剪贴板；原文快照由宿主浏览器按需生成，不落本机。',
  'news.settings.about.platformMobileName': '移动',
  'news.settings.about.platformMobile':
    '打开应用、回到前台与下拉刷新时抓取；没有宿主定时器；复制走浏览器剪贴板。',
  'news.settings.about.dataTitle': '数据与隐私',
  'news.settings.about.dataBody': '所有数据保存在本机插件数据库，不上传；导出不包含凭据与 AI 密钥。',
  'news.settings.about.noNotifications': '本版不发送系统通知。',
  'news.settings.about.buildTitle': '应用信息',
  'news.settings.about.appId': '应用 ID',
  'news.settings.about.versionLabel': '版本',

  // ==================== 状态条与横幅 ====================

  'news.banner.failed': '{count} 个源抓取失败',
  'news.banner.openSettings': '查看源',
  'news.banner.blocked': '刷新太频繁，请稍后再试',
  'news.banner.deferred': '还有 {count} 个源稍后继续',

  // ==================== 错误分类文案 ====================
  'news.error.loadFeed': '读取列表失败：{detail}',
  'news.error.net.denied': '未授权访问该域名',
  'news.error.net.failed': '网络不可达',
  'news.error.http.status': '源返回 HTTP 错误',
  'news.error.auth.expired': '需要重新登录',
  'news.error.auth.required': '需要先配置该平台的登录凭据',
  'news.error.parse.no_feed': '这不是可识别的订阅流',
  'news.error.parse.unexpected_shape': '源结构可能已变更',
  'news.error.rate.limited': '请求被限流',
  'news.error.ai.auth': 'AI 端点鉴权失败',
  'news.error.ai.failed': 'AI 请求失败',
  'news.error.ai.disabled': 'AI 摘要未开启',
  'news.error.assistant.fetch-unavailable': '当前宿主助手未提供该能力',
  'news.error.invalid.argument': '参数不合法',
  'news.error.source.unavailable': '源不存在或已停用',
  'news.error.port.unsupported': '本端不支持该能力',
  'news.error.storage.failed': '本地存储访问失败',
  'news.error.clock.unavailable': '无法获取当前时间',
  'news.error.refresh.debounced': '刷新太频繁，请稍后再试',
  'news.error.reader.disabled': '阅读功能未开启',
  'news.error.extract.unsupported': '这不是可阅读的网页（可能是 PDF / 视频 / JSON）',
  'news.error.extract.no_content': '没能提取到正文（站点可能需要登录、付费，或结构不受支持）',
  'news.error.extract.encoding': '页面编码无法解析',
  'news.error.extract.too_large': '页面过大，无法完整读取',
  'news.error.extract.failed': '正文解析失败',
  'news.error.reader.storage_full': '本机正文存储已达上限，请清理',
  'news.error.reader.snapshot_failed': '原文快照生成失败',
  'news.error.reader.snapshot_unsupported': '原文快照仅桌面端可用',
  'news.error.reader.snapshot_too_large': '原文快照过大，请到系统浏览器查看',
  'news.error.unknown': '未知错误',

  // ==================== 提示 ====================
  'news.toast.copied': '链接已复制',
  'news.toast.copyFailed': '复制失败，请手动选择链接',
  'news.toast.openedBrowser': '已在系统浏览器中打开',
  'news.toast.openBrowserFailed': '无法打开系统浏览器，请复制链接手动打开',
  'news.toast.refreshed': '刷新完成：{newItems} 条新增',
  'news.toast.refreshedPartial': '已刷新：{newItems} 条新增，还有 {deferred} 个源稍后继续',

  'news.toast.saved': '已保存',
  'news.toast.deleted': '已删除',
  'news.toast.aiDone': '摘要完成：成功 {ok} 条',
  'news.toast.sourceDisabled': '源已停用',
  'news.toast.readerArchived': '正文已保存到本机',

  // ==================== 相对时间 ====================
  'news.relative.justNow': '刚刚',
  'news.relative.minutes': '{count} 分钟前',
  'news.relative.hours': '{count} 小时前',
  'news.relative.days': '{count} 天前',

  // ==================== 多任务卡片预览面 ====================
  'news.preview.title': '新闻',
  'news.preview.empty': '暂无内容',
}

export default zhCN
