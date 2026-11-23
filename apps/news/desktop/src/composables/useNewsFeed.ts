/**
 * News 卡片流的取数与视图状态（组合式，纯 UI 编排）
 *
 * 所有数据经插件命令面取回；不直接碰网络 / 文件。错误保留分类码交给界面展示
 * （fail-visible），不静默吞成空列表。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type {
  DetailEntry,
  DetailReturnFocus,
  DetailRouteState,
  FeedQuery,
  FeedView,
  NewsCircle,
  NewsFeed,
  NewsItem,
  NewsOrigin,
  NewsSettings,
  NewsSource,
  QuotaReport,
  QuotaStatus,
  RefreshOutcome,
  SourceFetchResult,
} from '../types'
import { parseError, type NewsError } from '../utils/errors'
import { createLifecycleGuard, isDeactivatedRejection, type LifecycleGuard } from './useLifecycle'

export type CopyResult = 'copied' | 'fallback'

/** 打开详情时由界面提供的会话内元数据（滚动位置与返回焦点）。 */
export interface DetailOpenOptions {
  savedScrollTop: number
  returnFocus: DetailReturnFocus
}

function emptyDetail(): DetailRouteState {
  return {
    entry: null,
    mode: 'summary',
    returnFocus: null,
    savedScrollTop: 0,
    openedAt: 0,
  }
}

export interface NewsFeedController {
  view: Ref<FeedView>
  circleId: Ref<string | null>
  circles: Ref<NewsCircle[]>
  sources: Ref<NewsSource[]>
  items: Ref<NewsItem[]>
  windowHours: Ref<number | null>
  generatedAt: Ref<number>
  now: Ref<number>
  readerEnabled: Ref<boolean>
  readerSettingsReady: Ref<boolean>
  lastKnownReaderEnabled: Ref<boolean | null>
  readerSettingsWarning: Ref<NewsError | null>
  loading: Ref<boolean>
  refreshing: Ref<boolean>
  error: Ref<string | null>
  page: Ref<'settings' | null>
  detail: Ref<DetailRouteState>
  detailLoading: Ref<boolean>
  lastOutcome: Ref<RefreshOutcome | null>
  quota: Ref<QuotaReport | null>
  quotaStatus: Ref<QuotaStatus | null>
  quotaStatusError: Ref<string | null>
  deferred: Ref<number>
  failedSources: ComputedRef<SourceFetchResult[]>
  canMarkAllRead: ComputedRef<boolean>
  load: () => Promise<void>
  loadCircles: () => Promise<void>
  loadSources: () => Promise<void>
  loadSettings: () => Promise<void>
  loadQuotaStatus: () => Promise<void>
  setView: (next: FeedView) => Promise<void>
  selectCircle: (id: string | null) => Promise<void>
  openSettings: () => void
  closeSettings: () => void
  openDetail: (entry: DetailEntry, options: DetailOpenOptions) => Promise<void>
  openItem: (item: NewsItem) => Promise<void>
  closeDetail: () => void
  closeItem: () => void
  enterReader: () => void
  backToSummary: () => void
  refresh: () => Promise<RefreshOutcome | null>
  refreshStale: () => Promise<void>
  markAllRead: () => Promise<number>
  toggleFavorite: () => Promise<void>
  toggleRead: () => Promise<void>
  copyLink: (url: string) => Promise<CopyResult>
  dismissBanner: () => void
  tickNow: () => void
  deactivate: () => void
}

function nowMs(): number {
  return Date.now()
}

/**
 * 创建卡片流控制器。
 *
 * 首次 `load()` 由界面在挂载时调用（组合式本身不启动副作用，便于组件级测试）。
 */
export function useNewsFeed(
  context: PluginContext,
  guard: LifecycleGuard = createLifecycleGuard(),
): NewsFeedController {
  const view = ref<FeedView>('today')
  const circleId = ref<string | null>(null)
  const circles = ref<NewsCircle[]>([])
  const sources = ref<NewsSource[]>([])
  const items = ref<NewsItem[]>([])
  const windowHours = ref<number | null>(24)
  const generatedAt = ref(0)
  const now = ref(nowMs())
  const readerEnabled = ref(true)
  const readerSettingsReady = ref(false)
  const lastKnownReaderEnabled = ref<boolean | null>(null)
  const readerSettingsWarning = ref<NewsError | null>(null)
  const loading = ref(false)
  const refreshing = ref(false)
  const error = ref<string | null>(null)
  const page = ref<'settings' | null>(null)
  const detail = ref<DetailRouteState>(emptyDetail())
  const detailLoading = ref(false)
  /** 详情异步补齐的序号：关闭或切换条目后，过期响应不得写回。 */
  let detailSeq = 0
  const lastOutcome = ref<RefreshOutcome | null>(null)
  const quota = ref<QuotaReport | null>(null)
  const quotaStatus = ref<QuotaStatus | null>(null)
  const quotaStatusError = ref<string | null>(null)
  const deferred = ref(0)

  const failedSources = computed<SourceFetchResult[]>(() =>
    (lastOutcome.value?.results ?? []).filter(
      (result) => !result.ok && !result.skipped && !!result.errorKind,
    ),
  )
  const canMarkAllRead = computed(() => items.value.some((item) => !item.read))

  /** true = 已按失活处理（调用方直接 return），false = 常规错误继续展示。 */
  function handleCommandError(e: unknown): boolean {
    if (!guard.assertActive()) return true
    if (isDeactivatedRejection(e)) {
      guard.deactivate('command-rejected')
      return true
    }
    return false
  }

  function query(): FeedQuery {
    return { view: view.value, circleId: circleId.value }
  }

  async function load(): Promise<void> {
    if (!guard.isActive()) return
    loading.value = true
    error.value = null
    try {
      const feed = (await context.commands.execute('news.list-feed', {
        ...query(),
        nowMs: nowMs(),
      })) as NewsFeed
      if (!guard.assertActive()) return
      items.value = feed.items ?? []
      windowHours.value = feed.windowHours
      generatedAt.value = feed.generatedAt
      quota.value = feed.quota ?? null
      now.value = nowMs()
    } catch (e) {
      if (handleCommandError(e)) return
      items.value = []
      const parsed = parseError(e)
      error.value = parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code
    } finally {
      if (guard.isActive()) loading.value = false
    }
  }

  async function loadCircles(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const result = (await context.commands.execute('news.list-circles')) as {
        circles: NewsCircle[]
      }
      if (!guard.assertActive()) return
      circles.value = result.circles ?? []
    } catch {
      // 圈子列表取不到不影响主列表；切换圈子入口保持空
      if (!guard.isActive()) return
      circles.value = []
    }
  }

  async function loadSources(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const result = (await context.commands.execute('news.list-sources')) as {
        sources: NewsSource[]
      }
      if (!guard.assertActive()) return
      sources.value = result.sources ?? []
    } catch {
      if (!guard.isActive()) return
      sources.value = []
    }
  }

  async function loadSettings(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const settings = (await context.commands.execute('news.get-settings')) as NewsSettings
      if (!guard.assertActive()) return
      const enabled = !!settings.readerEnabled
      readerEnabled.value = enabled
      lastKnownReaderEnabled.value = enabled
      readerSettingsWarning.value = null
    } catch (e) {
      if (handleCommandError(e)) return
      readerEnabled.value = lastKnownReaderEnabled.value ?? true
      readerSettingsWarning.value = parseError(e)
    } finally {
      if (guard.isActive()) readerSettingsReady.value = true
    }
  }

  async function loadQuotaStatus(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const status = (await context.commands.execute('news.quota-status', {
        nowMs: nowMs(),
      })) as QuotaStatus
      if (!guard.assertActive()) return
      quotaStatus.value = status
      quotaStatusError.value = null
    } catch (e) {
      if (handleCommandError(e)) return
      quotaStatus.value = null
      const parsed = parseError(e)
      quotaStatusError.value = parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code
    }
  }

  async function setView(next: FeedView): Promise<void> {
    view.value = next
    page.value = null
    closeDetail()
    if (next !== 'circles') circleId.value = null
    await load()
  }

  async function selectCircle(id: string | null): Promise<void> {
    circleId.value = id
    view.value = 'circles'
    page.value = null
    closeDetail()
    await load()
  }

  function openSettings(): void {
    page.value = 'settings'
    closeDetail()
  }

  function closeSettings(): void {
    page.value = null
  }

  async function openDetail(entry: DetailEntry, options: DetailOpenOptions): Promise<void> {
    const current = detail.value.entry
    // 快速连续点击同一条目时复用已打开的详情，不叠加第二层。
    if (entry.kind === 'item' && current?.kind === 'item' && current.item.id === entry.item.id) {
      return
    }
    const seq = ++detailSeq
    detail.value = {
      entry,
      mode: 'summary',
      returnFocus: options.returnFocus,
      savedScrollTop: options.savedScrollTop,
      openedAt: Date.now(),
    }
    if (entry.kind !== 'item') return

    const item = entry.item
    if (!item.read) {
      // 打开即已读：先本地置位（列表立即反馈），失败时回滚由后端状态覆盖
      item.read = true
      try {
        await context.commands.execute('news.mark-read', {
          itemId: item.id,
          read: true,
          nowMs: nowMs(),
        })
        if (!guard.assertActive()) return
      } catch (e) {
        if (handleCommandError(e)) return
        await load()
      }
    }
    detailLoading.value = true
    try {
      const detailPayload = (await context.commands.execute('news.get-item', {
        itemId: item.id,
        nowMs: nowMs(),
      })) as {
        item: NewsItem
        origins: NewsOrigin[]
        sourceKind?: string
      } | null
      if (
        !guard.assertActive() ||
        seq !== detailSeq ||
        detail.value.entry?.kind !== 'item' ||
        detail.value.entry.item.id !== item.id
      ) {
        return
      }
      if (detailPayload?.item) {
        detail.value = {
          ...detail.value,
          entry: {
            kind: 'item',
            item: { ...detailPayload.item, sourceKind: detailPayload.sourceKind },
            origins: detailPayload.origins ?? [],
          },
        }
      }
    } catch (e) {
      handleCommandError(e)
      // 详情取不到仍可展示列表里已有的字段（标题 / 来源 / 链接）
    } finally {
      if (guard.isActive() && seq === detailSeq) detailLoading.value = false
    }
  }

  function openItem(item: NewsItem): Promise<void> {
    return openDetail(
      { kind: 'item', item, origins: item.origins ?? [] },
      { savedScrollTop: 0, returnFocus: { kind: 'item', itemId: item.id } },
    )
  }

  function closeDetail(): void {
    detailSeq += 1
    detailLoading.value = false
    if (!detail.value.entry) return
    // 只收详情状态：不触发列表查询，返回后的视图 / 筛选 / 集合保持原样。
    detail.value = { ...detail.value, entry: null, mode: 'summary' }
  }

  function closeItem(): void {
    closeDetail()
  }

  function enterReader(): void {
    if (!detail.value.entry) return
    detail.value = { ...detail.value, mode: 'reader' }
  }

  function backToSummary(): void {
    if (!detail.value.entry) return
    detail.value = { ...detail.value, mode: 'summary' }
  }

  function applyOutcome(outcome: RefreshOutcome): void {
    if (!guard.isActive()) return
    lastOutcome.value = outcome
    deferred.value = outcome.deferred ?? 0
  }

  async function refresh(): Promise<RefreshOutcome | null> {
    if (!guard.isActive()) return null
    refreshing.value = true
    try {
      const outcome = (await context.commands.execute('news.refresh-all', {
        nowMs: nowMs(),
      })) as RefreshOutcome
      if (!guard.assertActive()) return null
      applyOutcome(outcome)
      await Promise.all([load(), loadSources(), loadCircles(), loadQuotaStatus()])
      return outcome
    } catch (e) {
      if (handleCommandError(e)) return null
      const parsed = parseError(e)
      error.value = parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code
      return null
    } finally {
      if (guard.isActive()) refreshing.value = false
    }
  }

  /** 回前台 / 首次挂载的补抓：只抓陈旧的源，退避中的不动。 */
  async function refreshStale(): Promise<void> {
    if (!guard.isActive()) return
    try {
      const outcome = (await context.commands.execute('news.refresh-stale', {
        nowMs: nowMs(),
      })) as RefreshOutcome
      if (!guard.assertActive()) return
      if (outcome.newItems > 0 || outcome.failed > 0 || (outcome.quotaDropped ?? 0) > 0) {
        applyOutcome(outcome)
        await load()
      }
      await Promise.all([loadSources(), loadQuotaStatus()])
    } catch (e) {
      handleCommandError(e)
      // 补抓失败不影响首屏；错误经源状态与抓取记录暴露
    }
  }

  async function markAllRead(): Promise<number> {
    if (!guard.isActive()) return 0
    const result = (await context.commands.execute('news.mark-all-read', {
      ...query(),
      nowMs: nowMs(),
    })) as { count: number }
    if (!guard.assertActive()) return 0
    items.value = items.value.map((item) => ({ ...item, read: true }))
    return result.count
  }

  async function toggleFavorite(): Promise<void> {
    const item = detail.value.entry?.kind === 'item' ? detail.value.entry.item : null
    if (!item || !guard.isActive()) return
    const next = !item.favorite
    await context.commands.execute('news.set-favorite', {
      itemId: item.id,
      favorite: next,
      nowMs: nowMs(),
    })
    if (!guard.assertActive()) return
    item.favorite = next
    const listItem = items.value.find((entry) => entry.id === item.id)
    if (listItem) listItem.favorite = next
    if (view.value === 'saved' && !next) {
      items.value = items.value.filter((entry) => entry.id !== item.id)
    }
  }

  async function toggleRead(): Promise<void> {
    const item = detail.value.entry?.kind === 'item' ? detail.value.entry.item : null
    if (!item || !guard.isActive()) return
    const next = !item.read
    await context.commands.execute('news.mark-read', {
      itemId: item.id,
      read: next,
      nowMs: nowMs(),
    })
    if (!guard.assertActive()) return
    item.read = next
    const listItem = items.value.find((entry) => entry.id === item.id)
    if (listItem) listItem.read = next
  }

  /**
   * 复制链接：先走后端系统剪贴板（桌面），本端不支持时回退浏览器剪贴板。
   * 两条路都失败 = 返回 `fallback`，界面给出可选中的链接文本。
   */
  async function copyLink(url: string): Promise<CopyResult> {
    if (!guard.isActive()) return 'fallback'
    try {
      await context.commands.execute('news.copy-link', { url })
      return 'copied'
    } catch (e) {
      if (parseError(e).code !== 'port.unsupported') {
        // 桌面剪贴板后端真的失败了，再试一次浏览器通道
      }
    }
    try {
      if (!navigator.clipboard?.writeText) return 'fallback'
      await navigator.clipboard.writeText(url)
      return 'copied'
    } catch {
      return 'fallback'
    }
  }

  function dismissBanner(): void {
    lastOutcome.value = null
    deferred.value = 0
  }

  function tickNow(): void {
    now.value = nowMs()
  }

  return {
    view,
    circleId,
    circles,
    sources,
    items,
    windowHours,
    generatedAt,
    now,
    readerEnabled,
    readerSettingsReady,
    lastKnownReaderEnabled,
    readerSettingsWarning,
    loading,
    refreshing,
    error,
    page,
    detail,
    detailLoading,
    lastOutcome,
    quota,
    quotaStatus,
    quotaStatusError,
    deferred,
    failedSources,
    canMarkAllRead,
    load,
    loadCircles,
    loadSources,
    loadSettings,
    loadQuotaStatus,
    setView,
    selectCircle,
    openSettings,
    closeSettings,
    openDetail,
    openItem,
    closeDetail,
    closeItem,
    enterReader,
    backToSummary,
    refresh,
    refreshStale,
    markAllRead,
    toggleFavorite,
    toggleRead,
    copyLink,
    dismissBanner,
    tickNow,
    deactivate: () => guard.deactivate('unmount'),
  }
}

/** 供界面挂载时并行拉取首屏数据。 */
export async function bootstrapNewsFeed(controller: NewsFeedController): Promise<void> {
  await Promise.all([
    controller.load(),
    controller.loadCircles(),
    controller.loadSources(),
    controller.loadSettings(),
    controller.loadQuotaStatus(),
  ])
}

/** 供源 / 圈子变更后刷新全部派生数据。 */
export async function reloadAll(controller: NewsFeedController): Promise<void> {
  await Promise.all([
    controller.loadCircles(),
    controller.loadSources(),
    controller.load(),
    controller.loadSettings(),
    controller.loadQuotaStatus(),
  ])
}
