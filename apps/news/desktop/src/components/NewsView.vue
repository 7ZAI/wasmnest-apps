<template>
  <div
    ref="rootEl"
    class="news-app"
    data-testid="news-view"
    :inert="crawlOverlayShown || undefined"
    :aria-busy="crawlOverlayVisible || undefined"
  >
    <header v-if="page !== 'settings'" class="news-top">
      <div class="news-seg" role="tablist" aria-label="news">
        <button
          v-for="key in APP_VIEWS"
          :key="key"
          type="button"
          role="tab"
          :class="{ on: activeView === key && !page && !detail.entry }"
          :aria-selected="activeView === key && !page && !detail.entry"
          :data-news-view="key"
          :data-testid="`news-view-${key}`"
          @click="onSelectView(key)"
        >
          {{ t(`news.view.${key}`) }}
        </button>
      </div>
      <div class="news-tools">
        <button
          type="button"
          class="news-icon-btn"
          :disabled="busyRefreshing"
          :title="busyRefreshing ? t('news.toolbar.refreshing') : t('news.toolbar.refresh')"
          :aria-label="t('news.toolbar.refresh')"
          data-news-refresh
          data-testid="news-refresh"
          @click="onRefresh"
        >
          <svg
            class="news-ic"
            :class="{ spinning: busyRefreshing }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.6-6.4" />
            <path d="M21 3v6h-6" />
          </svg>
        </button>
        <button
          v-if="!isHot"
          type="button"
          class="news-icon-btn"
          :title="t('news.toolbar.markAllRead')"
          :aria-label="t('news.toolbar.markAllRead')"
          data-news-mark-all-read
          data-testid="news-mark-all-read"
          :disabled="!canMarkAllRead"
          @click="onMarkAllRead"
        >
          <svg
            class="news-ic"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m3 12 5 5L21 4" />
          </svg>
        </button>
        <button
          type="button"
          class="news-icon-btn"
          :title="t('news.toolbar.settings')"
          :aria-label="t('news.toolbar.settings')"
          data-news-open-settings
          data-testid="news-open-settings"
          @click="openSettingsPage"
        >
          <svg
            class="news-ic"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="3" />
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"
            />
          </svg>
        </button>
      </div>
    </header>

    <main
      v-if="page === 'settings'"
      class="news-page"
      data-news-page="settings"
      data-testid="news-page-settings"
      :inert="detail.entry ? true : undefined"
      :aria-hidden="detail.entry ? 'true' : undefined"
    >
      <SettingsPanel
        ref="settingsPanelRef"
        :version="props.version"
        :reader-enabled="readerEnabled"
        :reader-settings-warning="readerSettingsWarning?.code ?? null"
        :quota-status="quotaStatus"
        :quota-status-error="quotaStatusError"
        :invoke-host="props.env?.invoke"
        @close="closeSettingsPage"
        @changed="onSettingsChanged"
        @toast="showToast"
      />
    </main>

    <main
      v-else-if="isHot"
      ref="hotEl"
      class="news-page news-hot-page"
      data-news-hot
      data-testid="news-hot"
      tabindex="-1"
      :inert="detail.entry ? true : undefined"
      :aria-hidden="detail.entry ? 'true' : undefined"
    >
      <HotBoardPanel
        :providers="hotProviders"
        :provider="hotProvider"
        :board="hotBoard"
        :loading="hotLoading"
        :error="hotError"
        @select="selectHotProvider"
        @refresh="refreshHot"
        @open="openHotDetail"
        @open-settings="openHotSettings"
      />
    </main>

    <main
      v-else
      ref="feedEl"
      class="news-feed"
      data-news-feed
      data-testid="news-feed"
      tabindex="-1"
      :inert="detail.entry ? true : undefined"
      :aria-hidden="detail.entry ? 'true' : undefined"
    >
      <div class="news-feed-inner">
        <div class="news-feed-note">
          <b>{{ currentTitle }}</b>
          <span>{{ t(hintKey) }}</span>
          <span
            v-if="generatedAt"
            class="news-feed-cutoff"
            data-news-cutoff
            data-testid="news-cutoff"
          >
            {{ t('news.feed.cutoff', { time: clockLabel(generatedAt) }) }}
          </span>
          <span v-if="items.length" class="news-feed-count">
            {{ t('news.feed.count', { count: items.length }) }}
          </span>
        </div>

        <QuotaBar
          v-if="view !== 'saved'"
          :quota="quota"
          :status="quotaStatus"
          :status-error="quotaStatusError"
        />

        <QuotaTruncation :view="view" :quota="quota" />

        <div v-if="view === 'circles'" class="news-chips" role="tablist">
          <button
            type="button"
            role="tab"
            class="news-chip"
            :class="{ on: circleId === null }"
            :aria-selected="circleId === null"
            data-news-circle-filter="all"
            data-testid="news-chip-all"
            @click="selectCircle(null)"
          >
            {{ t('news.view.allCircles') }}
          </button>
          <button
            v-for="circle in circles"
            :key="circle.id"
            type="button"
            role="tab"
            class="news-chip"
            :class="{ on: circleId === circle.id }"
            :aria-selected="circleId === circle.id"
            :data-news-circle="circle.id"
            :data-testid="`news-chip-${circle.id}`"
            @click="selectCircle(circle.id)"
          >
            {{ circle.name }}
          </button>
          <button
            type="button"
            role="tab"
            class="news-chip"
            :class="{ on: circleId === UNGROUPED_CIRCLE_ID }"
            :aria-selected="circleId === UNGROUPED_CIRCLE_ID"
            data-news-circle="ungrouped"
            data-testid="news-chip-ungrouped"
            @click="selectCircle(UNGROUPED_CIRCLE_ID)"
          >
            {{ t('news.view.ungrouped') }}
          </button>
        </div>

        <p
          v-if="deferred > 0"
          class="news-note"
          role="status"
          data-news-deferred
          data-testid="news-deferred"
        >
          {{ t('news.banner.deferred', { count: deferred }) }}
        </p>

        <div
          v-if="failedSources.length"
          class="news-banner"
          role="alert"
          data-news-banner
          data-testid="news-banner"
        >
          <span>{{ t('news.banner.failed', { count: failedSources.length }) }}</span>
          <button
            type="button"
            class="news-link-btn"
            data-news-banner-open
            data-testid="news-banner-open"
            @click="openSettingsPage"
          >
            {{ t('news.banner.openSettings') }}
          </button>
          <button
            type="button"
            class="news-link-btn"
            data-news-banner-dismiss
            data-testid="news-banner-dismiss"
            @click="dismissBanner"
          >
            {{ t('news.toolbar.close') }}
          </button>
        </div>

        <p v-if="error" class="news-error" role="alert" data-news-error data-testid="news-error">
          {{ t('news.error.loadFeed', { detail: errorTextOf(t, error) }) }}
        </p>

        <template v-else>
          <p
            v-if="readerSettingsWarning"
            class="news-note"
            role="status"
            data-news-reader-settings-warning
            data-testid="news-reader-settings-warning"
          >
            {{ t('news.reader.settingsLoadFailed') }}
          </p>

          <StatusBar v-if="view === 'realtime'" :sources="sources" :now="now" />

          <div v-if="loading && !items.length" class="news-loading" aria-busy="true">
            <span v-for="n in 3" :key="n" class="news-skeleton"></span>
          </div>

          <div
            v-else-if="!items.length"
            class="news-empty"
            data-news-empty
            data-testid="news-empty"
          >
            <b>{{ t(allFolded ? 'news.feed.foldedEmptyTitle' : emptyKeys.title) }}</b>
            <span>{{ t(allFolded ? 'news.feed.foldedEmptyBody' : emptyKeys.body) }}</span>
            <div class="news-empty-actions">
              <button
                type="button"
                class="news-primary"
                data-news-empty-add
                data-testid="news-empty-add"
                @click="openSettingsPage"
              >
                {{ t('news.feed.addSource') }}
              </button>
              <button
                type="button"
                class="news-link-btn"
                data-news-empty-refresh
                data-testid="news-empty-refresh"
                @click="onRefresh"
              >
                {{ t('news.toolbar.refresh') }}
              </button>
            </div>
            <div v-if="sources.length" class="news-empty-sources">
              <h4>{{ t('news.feed.emptySourcesTitle') }}</h4>
              <p>{{ t('news.feed.emptySourcesBody') }}</p>
              <ul>
                <li v-for="source in sources.slice(0, 3)" :key="source.id">
                  <span class="news-empty-source-name">{{ source.name }}</span>
                  <span class="news-empty-source-url">{{ source.url }}</span>
                </li>
              </ul>
            </div>
            <div class="news-empty-kinds">
              <span v-for="kind in EMPTY_KINDS" :key="kind" class="news-empty-kind">
                {{ t(`news.settings.sources.kind.${kind}`) }}
              </span>
            </div>
          </div>

          <div v-else class="news-cards" data-news-cards data-testid="news-cards">
            <NewsCard
              v-for="item in items"
              :key="item.id"
              :item="item"
              :now="now"
              @open="openItemDetail"
            />
          </div>
        </template>
      </div>
    </main>

    <DetailPage
      v-if="detail.entry"
      ref="detailPageRef"
      :entry="detail.entry"
      :mode="detail.mode"
      :reader-enabled="readerEntryEnabled"
      :now="now"
      @back="closeDetailAndRestore"
      @enter-reader="enterReader"
      @back-summary="backToSummary"
      @copy="copyLink"
      @open-external="openExternal"
      @toggle-favorite="toggleFavorite"
      @toggle-read="toggleRead"
      @assistant-fetch="onAssistantFetch"
      @open-settings="openReaderSettings"
      @toast="showToast"
    />

    <BackToTop
      :target="backToTopTarget"
      :label="t('news.toolbar.backToTop')"
      test-id="news-back-to-top"
    />

    <div
      v-if="copyFallbackUrl"
      class="news-fallback"
      role="dialog"
      data-news-copy-fallback
      data-testid="news-copy-fallback"
    >
      <p>{{ t('news.detail.copyFallbackTitle') }}</p>
      <textarea readonly :value="copyFallbackUrl" data-news-copy-fallback-text></textarea>
      <button
        type="button"
        class="news-primary"
        data-testid="news-copy-fallback-close"
        @click="copyFallbackUrl = ''"
      >
        {{ t('news.detail.copyFallbackClose') }}
      </button>
    </div>

    <div v-if="toastText" class="news-toast" role="status" data-news-toast data-testid="news-toast">
      {{ toastText }}
    </div>

    <CrawlLoadingOverlay
      v-if="crawlOverlayVisible"
      :label="t('news.crawling.title')"
      :hint="t('news.crawling.hint')"
      @shown="crawlOverlayShown = $event"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * News 桌面主界面：今日 / 圈子 / 实时 / 收藏 / 热榜五段 + 条目详情二级页 + 设置页。
 *
 * 详情是覆盖在一级视图之上的不透明层。一级视图（信息流 / 热榜 / 设置）仍按当前视图
 * 条件渲染，但**详情是否打开不参与这个条件**——所以详情打开时一级视图保持挂载，
 * 返回时列表 DOM 与条目集合没有重建，滚动位置与焦点落点才对得上具体条目，
 * 也才不会闪白。详情打开期间一级视图只加 `inert` 与 `aria-hidden`，不改成 display:none：
 * 隐藏会重置滚动容器的 scrollTop，而保持挂载本身已足以满足「不穿透」。
 *
 * 数据经 `useNewsFeed` 走插件命令面；空态给「去添加源」，失败给 banner 与源状态，
 * 复制失败给可选中文本——三条都是「不静默」的落点。
 */
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onScopeDispose,
  ref,
  watch,
  type Ref,
} from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import BackToTop from '@binblink/wasmnest-plugin-sdk-desktop/ui/back-to-top'
import NewsCard from './NewsCard.vue'
import CrawlLoadingOverlay from './CrawlLoadingOverlay.vue'
import DetailPage from './DetailPage.vue'
import HotBoardPanel from './HotBoardPanel.vue'
import SettingsPanel from './SettingsPanel.vue'
import StatusBar from './StatusBar.vue'
import QuotaBar from './QuotaBar.vue'
import QuotaTruncation from './QuotaTruncation.vue'
import { bootstrapNewsFeed, useNewsFeed } from '../composables/useNewsFeed'
import { useHotBoard } from '../composables/useHotBoard'
import { createLifecycleGuard } from '../composables/useLifecycle'
import { registerAppBack } from '../backRequest'
import {
  UNGROUPED_CIRCLE_ID,
  type AppView,
  type FeedView,
  type HotEntry,
  type NewsItem,
} from '../types'
import { clockLabel } from '../utils/format'
import { errorText as errorTextOf } from '../utils/errors'

const props = defineProps<{
  version: string
  env?: {
    invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>
  }
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const guard = createLifecycleGuard()
const controller = useNewsFeed(context, guard)
const {
  view,
  circleId,
  circles,
  sources,
  items,
  generatedAt,
  now,
  loading,
  refreshing,
  error,
  page,
  detail,
  quota,
  quotaStatus,
  quotaStatusError,
  failedSources,
  canMarkAllRead,
  load,
  loadCircles,
  loadSources,
  loadSettings,
  readerEnabled,
  readerSettingsReady,
  readerSettingsWarning,
  setView,
  selectCircle,
  openSettings,
  closeSettings,
  openDetail,
  closeDetail,
  enterReader,
  backToSummary,
  refresh,
  refreshStale,
  markAllRead,
  toggleFavorite,
  toggleRead,
  copyLink: copyLinkCommand,
  dismissBanner,
  tickNow,
  deferred,
} = controller

/** 桌面主视图顺序：四段信息流 + 平台热榜。 */
const APP_VIEWS: readonly AppView[] = ['today', 'circles', 'realtime', 'saved', 'hot']
const activeView = ref<AppView>('today')
const isHot = computed(() => activeView.value === 'hot')

// feed 视图是分段高亮的真源：圈子 chip 等路径只切 `view`，
// 这里单向同步，避免顶部分段高亮与实际内容漂移。
watch(view, (next) => {
  if (next !== activeView.value) activeView.value = next
})

const {
  providers: hotProviders,
  provider: hotProvider,
  board: hotBoard,
  loading: hotLoading,
  error: hotError,
  ensureLoaded: ensureHotLoaded,
  selectProvider: selectHotProvider,
  refresh: refreshHot,
} = useHotBoard(context, guard)

const hotProviderName = computed(() => {
  if (!hotProvider.value) return ''
  return t(`news.hot.provider.${hotProvider.value}`)
})
const busyRefreshing = computed(() => refreshing.value || (isHot.value && hotLoading.value))

const surfaceActive = inject<Ref<boolean>>(Symbol.for('wasmnest.shell.surface-active'), ref(true))
const pageVisible = ref(document.visibilityState === 'visible')
const appVisible = computed(() => surfaceActive.value && pageVisible.value)
const crawlOverlayVisible = computed(() => appVisible.value && busyRefreshing.value)
const crawlOverlayShown = ref(false)

const readerEntryEnabled = computed(() => readerSettingsReady.value && readerEnabled.value)

const HINT_KEYS: Record<FeedView, string> = {
  today: 'news.feed.todayHint',
  circles: 'news.feed.circlesHint',
  realtime: 'news.feed.realtimeHint',
  saved: 'news.feed.savedHint',
}

/** 空态里点明可添加的源类型（真实支持的能力，取自设置页同一份 kind 文案） */
const EMPTY_KINDS = ['rss', 'youtube-rss', 'hn', 'reddit'] as const

const EMPTY_KEYS: Record<FeedView, { title: string; body: string }> = {
  today: { title: 'news.feed.emptyToday.title', body: 'news.feed.emptyToday.body' },
  circles: { title: 'news.feed.emptyCircles.title', body: 'news.feed.emptyCircles.body' },
  realtime: { title: 'news.feed.emptyRealtime.title', body: 'news.feed.emptyRealtime.body' },
  saved: { title: 'news.feed.emptySaved.title', body: 'news.feed.emptySaved.body' },
}

const hintKey = computed(() => HINT_KEYS[view.value])
const emptyKeys = computed(() => EMPTY_KEYS[view.value])
const allFolded = computed(() => items.value.length === 0 && (quota.value?.hiddenTotal ?? 0) > 0)
const currentTitle = computed(() => {
  if (view.value !== 'circles') return t(`news.view.${view.value}`)
  if (!circleId.value) return t('news.view.circles')
  if (circleId.value === UNGROUPED_CIRCLE_ID) return t('news.view.ungrouped')
  return (
    circles.value.find((circle) => circle.id === circleId.value)?.name ?? t('news.view.circles')
  )
})

const copyFallbackUrl = ref('')
let toastTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null
const toastText = ref('')

const rootEl = ref<HTMLElement | null>(null)
const feedEl = ref<HTMLElement | null>(null)
const hotEl = ref<HTMLElement | null>(null)
const settingsPanelRef = ref<InstanceType<typeof SettingsPanel> | null>(null)
const detailPageRef = ref<InstanceType<typeof DetailPage> | null>(null)

/** 回到顶部跟随当前展示的滚动页：详情 / 设置 / 热榜 / 信息流。 */
const backToTopTarget = computed<HTMLElement | null>(() => {
  if (detail.value.entry) return detailPageRef.value?.scrollEl ?? null
  if (page.value === 'settings') return settingsPanelRef.value?.scrollEl ?? null
  if (isHot.value) return hotEl.value
  return feedEl.value
})

async function openSettingsPage(): Promise<void> {
  openSettings()
  await nextTick()
  settingsPanelRef.value?.focusBack()
}

async function closeSettingsPage(): Promise<void> {
  closeSettings()
  await nextTick()
  rootEl.value?.querySelector<HTMLButtonElement>('[data-news-open-settings]')?.focus()
}

/** 唯一的返回分层：复制失败浮层 → 阅读态 → 摘要 → 列表 → 设置页。
 *
 * Esc 与平台返回键共用同一个函数；信息流主界面返回 false，交平台回进入前的面。
 */
function popLayer(): boolean {
  if (copyFallbackUrl.value) {
    copyFallbackUrl.value = ''
    return true
  }
  if (detail.value.entry) {
    if (detail.value.mode === 'reader') {
      backToSummary()
      return true
    }
    void closeDetailAndRestore()
    return true
  }
  if (page.value === 'settings') {
    void closeSettingsPage()
    return true
  }
  return false
}

onScopeDispose(registerAppBack(popLayer))

function showToast(text: string): void {
  toastText.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastText.value = ''
    toastTimer = null
  }, 2600)
}

async function onSelectView(next: AppView): Promise<void> {
  if (next === 'hot') {
    activeView.value = 'hot'
    page.value = null
    closeDetail()
    await ensureHotLoaded()
    return
  }
  activeView.value = next
  closeDetail()
  await setView(next)
}

async function openItemDetail(item: NewsItem): Promise<void> {
  await openDetail(
    { kind: 'item', item, origins: item.origins ?? [] },
    {
      savedScrollTop: feedEl.value?.scrollTop ?? 0,
      returnFocus: { kind: 'item', itemId: item.id },
    },
  )
}

function openHotDetail(entry: HotEntry): void {
  void openDetail(
    { kind: 'hot', entry, providerName: hotProviderName.value },
    {
      savedScrollTop: hotEl.value?.scrollTop ?? 0,
      returnFocus: { kind: 'hot', rank: entry.rank },
    },
  )
}

/**
 * 收详情并恢复列表：滚动位置按进入前的容器还原，焦点回到触发卡片 / 榜单行。
 * 找不到触发元素（条目被清理）时焦点落到列表容器，不掉到 body。
 */
async function closeDetailAndRestore(): Promise<void> {
  const state = detail.value
  if (!state.entry) return
  const container = state.entry.kind === 'hot' ? hotEl.value : feedEl.value
  const returnFocus = state.returnFocus
  closeDetail()
  await nextTick()
  if (container) container.scrollTop = state.savedScrollTop
  let target: HTMLElement | null = null
  if (returnFocus?.kind === 'item') {
    target =
      rootEl.value?.querySelector<HTMLElement>(`[data-news-item="${returnFocus.itemId}"]`) ?? null
  } else if (returnFocus?.kind === 'hot') {
    target =
      rootEl.value?.querySelector<HTMLElement>(`[data-news-hot-rank="${returnFocus.rank}"]`) ?? null
  }
  ;(target ?? container)?.focus()
}

async function onRefresh(): Promise<void> {
  if (!guard.isActive()) return
  if (isHot.value) {
    await refreshHot()
    return
  }
  const outcome = await refresh()
  if (!outcome || !guard.isActive()) return
  if (outcome.blocked) {
    showToast(t('news.banner.blocked'))
    return
  }
  if ((outcome.deferred ?? 0) > 0) {
    showToast(
      t('news.toast.refreshedPartial', {
        newItems: outcome.newItems,
        deferred: outcome.deferred,
      }),
    )
    return
  }
  showToast(t('news.toast.refreshed', { newItems: outcome.newItems }))
}

async function onMarkAllRead(): Promise<void> {
  try {
    const count = await markAllRead()
    if (!guard.isActive()) return
    showToast(t('news.toast.markedAllRead', { count }))
  } catch (e) {
    if (!guard.isActive()) return
    const detail = errorTextOf(t, e)
    showToast(detail)
  }
}

async function copyLink(url: string): Promise<void> {
  const result = await copyLinkCommand(url)
  if (!guard.isActive()) return
  if (result === 'copied') {
    showToast(t('news.toast.copied'))
  } else {
    copyFallbackUrl.value = url
    showToast(t('news.toast.copyFailed'))
  }
}

/** 交宿主命令在系统浏览器中打开原文；URL 的 scheme 白名单校验在 Rust 侧。 */
async function openExternal(url: string): Promise<void> {
  const invoke = props.env?.invoke
  if (!invoke) {
    showToast(t('news.toast.openBrowserFailed'))
    return
  }
  try {
    await invoke('open_external_url', { url })
    if (!guard.isActive()) return
    showToast(t('news.toast.openedBrowser'))
  } catch {
    if (!guard.isActive()) return
    showToast(t('news.toast.openBrowserFailed'))
  }
}

async function onAssistantFetch(): Promise<void> {
  // 反向代抓：宿主未提供该能力，入口固定显性提示，不发请求
  showToast(t('news.detail.assistantUnavailable'))
}

function openReaderSettings(): void {
  closeDetail()
  void openSettingsPage()
}

function openHotSettings(): void {
  closeDetail()
  void openSettingsPage()
}

async function onSettingsChanged(): Promise<void> {
  await Promise.all([loadCircles(), loadSources(), load(), loadSettings()])
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  popLayer()
}

function onVisibility(): void {
  pageVisible.value = document.visibilityState === 'visible'
  if (!pageVisible.value) {
    // 切后台只停本地时钟与补抓，不置失活：回到前台仍可继续使用同一实例。
    if (clockTimer) {
      clearInterval(clockTimer)
      clockTimer = null
    }
    return
  }
  if (!guard.isActive()) return
  if (!clockTimer) clockTimer = setInterval(tickNow, 60_000)
  tickNow()
  void refreshStale()
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('visibilitychange', onVisibility)
  clockTimer = setInterval(tickNow, 60_000)
  await bootstrapNewsFeed(controller)
  if (guard.isActive()) void refreshStale()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('visibilitychange', onVisibility)
  if (toastTimer) clearTimeout(toastTimer)
  if (clockTimer) clearInterval(clockTimer)
  guard.deactivate('unmount')
})
</script>

<style scoped>
.news-primary {
  height: 34px;
  margin-top: 12px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: var(--color-primary);
  color: var(--bg-page);
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  cursor: pointer;
}
.news-link-btn {
  border: 0;
  background: none;
  padding: 0;
  color: var(--text-tertiary);
  font-size: var(--font-size-label, 12px);
  cursor: pointer;
}
.news-link-btn:hover {
  color: var(--text-primary);
}
/* 抓取失败横幅：安静的提示行，不抢版面焦点。
   失败明细在「设置 → 源」逐源列出，红色留给那里真正需要用户处理的地方。 */
.news-banner {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin: 8px 0 12px;
  padding: 9px 12px;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-label, 12px);
}
.news-feed-cutoff,
.news-feed-count {
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
}
.news-feed-count {
  margin-inline-start: auto;
  font-variant-numeric: tabular-nums;
}
.spinning {
  animation: news-spin 0.9s linear infinite;
}
@keyframes news-spin {
  to {
    transform: rotate(360deg);
  }
}
.news-fallback {
  position: absolute;
  inset-inline: 24px;
  bottom: 24px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 520px;
  margin-inline: auto;
  padding: 14px 16px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  box-shadow: 0 10px 30px rgb(0 0 0 / 0.18);
}
.news-fallback p {
  margin: 0;
  font-size: var(--font-size-body, 13px);
  color: var(--text-secondary);
}
.news-fallback textarea {
  width: 100%;
  min-height: 58px;
  padding: 8px;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-button, 8px);
  background: var(--bg-page);
  color: var(--text-primary);
  font-size: var(--font-size-label, 12px);
  resize: vertical;
  user-select: all;
}
.news-fallback .news-primary {
  margin-top: 0;
  align-self: flex-end;
}
</style>
