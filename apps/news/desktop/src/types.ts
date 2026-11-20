/**
 * News 前端领域类型（与 Rust `wasmnest-news-core::domain` 的 wire 形状一致）
 *
 * 时间字段统一为 Unix 毫秒；`read` / `favorite` 是信息条的用户态，`originCount`
 * 是跨源去重后的来源数（>= 1）。
 */

export type FeedView = 'today' | 'circles' | 'realtime' | 'saved'

export interface NewsOrigin {
  sourceId: string
  sourceName: string
  rawUrl: string
  sourceTitle?: string
  publishedAt?: number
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

export interface NewsSettings {
  aiEnabled: boolean
  aiBaseUrl: string
  aiModel: string
  aiApiKeyTail: string
  aiApiKeyLen: number
  readerEnabled: boolean
}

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
/** 只读展示用的固定限额；判定真源在后端 `quota` / `quota-status`。 */
export const QUOTA_LIMITS_DISPLAY = {
  total: 100,
  perCircle: 40,
  perSource: 15,
} as const
