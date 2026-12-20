/**
 * News 前端领域类型（与 Rust `wasmnest-news-core::domain` 的 wire 形状一致）
 *
 * 时间字段统一为 Unix 毫秒；`read` / `favorite` 是信息条的用户态，`originCount`
 * 是跨源去重后的来源数（>= 1）。
 */

export type FeedView = 'today' | 'saved'

/** 桌面端主视图：今日信息流（可筛选圈子）+ 收藏 + 平台热榜。 */
export type AppView = FeedView | 'hot'

/** 热榜平台（后端只给能力位，显示名按 id 取 i18n）。 */
export interface HotProvider {
  id: string
  requiresAuth: boolean
  /** 需要登录态时，本机是否已有对应 kind 的凭据。 */
  available: boolean
}

/** 热榜中的一条。 */
export interface HotEntry {
  rank: number
  title: string
  url: string
  summary?: string
  metric?: string
}

export type HotBoardState = 'ready' | 'failed'

/** 一次热榜读取的结果（缓存 / stale / 失败分类都在这里）。 */
export interface HotBoard {
  provider: string
  state: HotBoardState
  entries: HotEntry[]
  fetchedAt: number
  stale: boolean
  errorKind?: string
  errorDetail?: string
}

export interface NewsOrigin {
  sourceId: string
  sourceName: string
  rawUrl: string
  sourceTitle?: string
  publishedAt?: number
}

/** 详情页要展示的条目：信息流条目与热榜条目共用同一个二级页外壳。 */
export type DetailEntry =
  | { kind: 'item'; item: NewsItem; origins: NewsOrigin[] }
  | { kind: 'hot'; entry: HotEntry; providerName: string }

/** 详情内容形态：摘要与正文在同一二级页内切换。 */
export type DetailMode = 'summary' | 'reader'

/** 详情返回后要聚焦 / 恢复的落点。 */
export type DetailReturnFocus =
  | { kind: 'item'; itemId: string }
  | { kind: 'hot'; rank: number }
  | null

/** 详情的会话内状态（不写入条目库，也不跨挂载持久化）。 */
export interface DetailRouteState {
  entry: DetailEntry | null
  /** 摘要 / 阅读；阅读态不得脱离 entry 独立存在。 */
  mode: DetailMode
  /** 进入来源，决定返回列表后的焦点落点。 */
  returnFocus: DetailReturnFocus
  /** 进入前列表容器的 scrollTop；仅本次会话。 */
  savedScrollTop: number
  /** 进入时间（Unix ms），仅用于会话内状态判断。 */
  openedAt: number
}

export interface NewsItem {
  id: string
  title: string
  url: string
  summary?: string
  publishedAt: number
  firstSeenAt: number
  lang?: string
  author?: string
  sourceId: string
  sourceName: string
  circleId?: string
  circleName: string
  read: boolean
  favorite: boolean
  favoritedAt?: number
  originCount: number
  score: number
  origins?: NewsOrigin[]
  /** 详情命令补充：主来源种类（`rss` 等）；列表项不带。 */
  sourceKind?: string
}

export interface NewsCircle {
  id: string
  name: string
  weight: number
  sortOrder: number
  createdAt: number
  sourceCount: number
}

export interface NewsSourceState {
  lastFetchAt?: number
  lastOkAt?: number
  nextRetryAt?: number
  failCount: number
  lastErrorKind?: string
  lastErrorDetail?: string
  etag?: string
  lastModified?: string
}

export interface NewsSource {
  id: string
  name: string
  kind: string
  url: string
  circleId?: string
  weight: number
  enabled: boolean
  authId?: string
  experimental: boolean
  hasCredential: boolean
  state: NewsSourceState
}

export interface NewsFeed {
  items: NewsItem[]
  windowHours: number | null
  generatedAt: number
  quota?: QuotaReport
}

export interface QuotaLimitsView {
  total: number | null
  perCircle: number | null
  perSource: number | null
}

export interface QuotaReport {
  limits: QuotaLimitsView
  candidates: number
  shown: number
  hiddenTotal: number
  hiddenBySource: number
  hiddenByCircle: number
  hiddenByGlobal: number
  candidatesCapped: boolean
}

export interface QuotaStatus {
  newToday: number
  ingestLimit: number
  droppedToday: number
  windowHours: number
}

/** 用户可配置的配额上限（与 Rust `QuotaSettings` 的 wire 形状一致）。 */
export interface QuotaSettings {
  ingestDailyLimit: number
  todayTotalLimit: number
  perCircleLimit: number
  perSourceLimit: number
}

/** 与后端默认值一致；旧后端缺字段或读取失败时按这份兜底展示。 */
export const DEFAULT_QUOTA_SETTINGS: QuotaSettings = {
  ingestDailyLimit: 200,
  todayTotalLimit: 100,
  perCircleLimit: 40,
  perSourceLimit: 15,
}

/** 表单可接受的配额范围；与 Rust `quota` 模块的校验常量一致。 */
export const QUOTA_FIELD_RANGES = {
  ingestDailyLimit: { min: 10, max: 2000 },
  todayTotalLimit: { min: 10, max: 500 },
  perCircleLimit: { min: 5, max: 500 },
  perSourceLimit: { min: 1, max: 100 },
} as const

export type QuotaField = keyof typeof QUOTA_FIELD_RANGES

export interface NewsSettings {
  aiEnabled: boolean
  aiBaseUrl: string
  aiModel: string
  aiApiKeyTail: string
  aiApiKeyLen: number
  readerEnabled: boolean
  /** 自动抓取间隔（分钟）：打开 / 回前台 / 定时器到点时按此判断源是否过期。 */
  refreshIntervalMinutes: number
  /** 配额上限；旧后端缺字段时前端按默认值展示。 */
  quota?: QuotaSettings
}

/** 自动抓取间隔可选档位（分钟）；后端允许 5–1440，这里只暴露常用档。 */
export const REFRESH_INTERVAL_OPTIONS = [15, 30, 60, 120, 360] as const

/** 新装 / 设置读取失败时的兜底间隔（与后端默认一致）。 */
export const DEFAULT_REFRESH_INTERVAL_MINUTES = 15

export type ReaderBlockKind = 'heading' | 'paragraph' | 'listItem' | 'quote' | 'code'

export interface ReaderBlock {
  kind: ReaderBlockKind
  level?: number
  text: string
}

export interface ReaderView {
  itemId: string
  state: 'ready' | 'failed'
  blocks: ReaderBlock[]
  textLength: number
  truncated: boolean
  stale: boolean
  archived: boolean
  fetchedAt: number
  lastAttemptAt: number
  errorKind?: string | null
  errorDetail?: string | null
}

export interface ReaderStats {
  cachedCount: number
  cachedBytes: number
  archivedCount: number
  archivedBytes: number
}

/** 宿主浏览器返回的原文快照；图片是 data URL，不落本机库。 */
export interface PageSnapshotView {
  itemId: string
  state: 'ready' | 'failed'
  image?: string | null
  width: number
  height: number
  truncated: boolean
  finalUrl: string
  capturedAt: number
  errorKind?: string | null
  errorDetail?: string | null
}

export interface ClearedStats {
  removed: number
  bytes: number
}

export type ClearMode = 'unarchived' | 'all'

export interface SourceFetchResult {
  sourceId: string
  sourceName: string
  ok: boolean
  newItems: number
  parsedItems: number
  httpStatus?: number
  errorKind?: string
  errorDetail?: string
  nextRetryAt?: number
  durationMs: number
  skipped?: string
  quotaDropped?: number
}

export interface RefreshOutcome {
  results: SourceFetchResult[]
  failed: number
  newItems: number
  skipped: number
  blocked?: string
  quotaDropped?: number
  /** 单次批量刷新预算内未处理、留待稍后继续的源数（后端按需返回）。 */
  deferred?: number
}

export interface FetchLogEntry {
  id: number
  sourceId: string
  sourceName: string
  startedAt: number
  durationMs: number
  ok: boolean
  httpStatus?: number
  errorKind?: string
  itemCount?: number
  quotaDropped?: number
}

export interface CredentialSummary {
  id: string
  kind: string
  label: string
  tail: string
  len: number
  createdAt: number
  updatedAt: number
}

export interface AiSummaryResult {
  itemId: string
  ok: boolean
  summary?: string
  errorKind?: string
  errorDetail?: string
}

export interface AiBatchSummaryResult {
  results: AiSummaryResult[]
  okCount: number
  failedCount: number
}

export interface FeedQuery {
  view: FeedView
  circleId?: string | null
}

/** 「未分组」伪圈子 id（与 Rust `UNGROUPED_CIRCLE_ID` 同值）。 */
export const UNGROUPED_CIRCLE_ID = '__ungrouped__'

/** 表单可选的源种类（`html-list` 只服务内置源，不出现在表单里）。 */
export const SELECTABLE_KINDS = [
  'rss',
  'hn',
  'reddit',
  'youtube-rss',
  'x-graphql',
  'ig-graphql',
] as const

/** 实验性种类（私有接口，随时可能失效）。 */
export const EXPERIMENTAL_KINDS = ['x-graphql', 'ig-graphql'] as const
/** 默认展示限额（后端设置缺失时的兜底）；判定真源在后端 `quota` / `quota-status`。 */
export const QUOTA_LIMITS_DISPLAY = {
  total: 100,
  perCircle: 40,
  perSource: 15,
} as const
