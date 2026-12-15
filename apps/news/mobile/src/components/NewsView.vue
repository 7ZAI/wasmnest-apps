<template>
  <div
    class="news-mobile-app"
    data-mobile-news-app
    data-testid="mobile-news-root"
    :inert="crawlOverlayShown || undefined"
    :aria-busy="crawlOverlayVisible || undefined"
    @touchstart="onTouchStart"
    @touchmove="onTouchMove"
    @touchend="onTouchEnd"
  >
    <nav class="news-mobile-tabbar" data-testid="mobile-news-tabbar">
      <button
        v-for="key in APP_VIEWS"
        :key="key"
        type="button"
        class="news-mobile-tab"
        :class="{ on: activeView === key && !selected && !selectedHot }"
        :aria-current="activeView === key && !selected && !selectedHot ? 'page' : undefined"
        :data-mobile-news-view="key"
        :data-testid="`mobile-news-tab-${key}`"
        @click="onSelectView(key)"
      >
        {{ t(`news.view.${key}`) }}
      </button>
    </nav>

    <div
      ref="scrollEl"
      class="news-mobile-body"
      data-mobile-news-feed
      data-testid="mobile-news-feed"
    >
      <HotBoardPanel
        v-if="activeView === 'hot'"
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

      <template v-else>
        <div
          class="news-mobile-pull"
          :class="{ on: pullActive }"
          :style="{ height: `${pullDistance}px` }"
          :data-news-pulling="pullActive"
          data-mobile-news-pull
          data-testid="mobile-news-pull"
        >
          <span>
            {{
              refreshing
                ? t('news.toolbar.refreshing')
                : pullDistance >= PULL_TRIGGER
                  ? t('news.pull.release')
                  : t('news.pull.down')
            }}
          </span>
        </div>

        <!-- 抓取情况只在下拉时展开：默认首屏直接呈现新闻，不被配额 / 状态说明占版面 -->
        <div v-if="pullActive" class="news-mobile-crawl" data-testid="mobile-news-crawl">
          <p class="news-mobile-note">
            <span>{{ t(hintKey) }}</span>
            <span
              v-if="generatedAt"
              class="news-mobile-cutoff"
              data-mobile-news-cutoff
              data-testid="mobile-news-cutoff"
            >
              {{ t('news.feed.cutoff', { time: clockLabel(generatedAt) }) }}
            </span>
          </p>
          <QuotaBar
            v-if="view !== 'saved'"
            :quota="quota"
            :status="quotaStatus"
            :status-error="quotaStatusError"
          />
          <QuotaTruncation :view="view" :quota="quota" />
          <p
            v-if="deferred > 0"
            class="news-mobile-note"
            role="status"
            data-mobile-news-deferred
            data-testid="mobile-news-deferred"
          >
            {{ t('news.banner.deferred', { count: deferred }) }}
          </p>
          <div
            v-if="failedSources.length"
            class="news-mobile-banner"
            role="status"
            data-mobile-news-banner
            data-testid="mobile-news-banner"
          >
            <span>{{ t('news.pull.failed', { count: failedSources.length }) }}</span>
            <button
              type="button"
              class="news-mobile-link-btn"
              data-mobile-news-banner-open
              data-testid="mobile-news-banner-open"
              @click="openSettings"
            >
              {{ t('news.banner.openSettings') }}
            </button>
          </div>
        </div>

        <div
          v-if="view === 'today'"
          class="news-mobile-chips"
          data-testid="mobile-news-circle-chips"
        >
          <button
            type="button"
            class="news-mobile-chip"
            :class="{ on: circleId === null }"
            data-mobile-news-circle="all"
            data-testid="mobile-news-circle-all"
            @click="selectCircle(null)"
          >
            {{ t('news.view.allCircles') }}
          </button>
          <button
            v-for="circle in circles"
            :key="circle.id"
            type="button"
            class="news-mobile-chip"
            :class="{ on: circleId === circle.id }"
            :data-mobile-news-circle="circle.id"
            :data-testid="`mobile-news-circle-${circle.id}`"
            @click="selectCircle(circle.id)"
          >
            {{ circle.name }}
          </button>
          <button
            type="button"
            class="news-mobile-chip"
            :class="{ on: circleId === UNGROUPED_CIRCLE_ID }"
            data-mobile-news-circle="ungrouped"
            data-testid="mobile-news-circle-ungrouped"
            @click="selectCircle(UNGROUPED_CIRCLE_ID)"
          >
            {{ t('news.view.ungrouped') }}
          </button>
        </div>

        <p
          v-if="error"
          class="news-mobile-error"
          role="alert"
          data-mobile-news-error
          data-testid="mobile-news-error"
        >
          {{ t('news.error.loadFeed', { detail: errorTextOf(t, error) }) }}
        </p>

        <template v-else>
          <div v-if="loading && !items.length" class="news-mobile-empty" aria-busy="true"></div>

          <div
            v-else-if="!items.length"
            class="news-mobile-empty"
            data-mobile-news-empty
            data-testid="mobile-news-empty"
          >
            <b>{{ t(allFolded ? 'news.feed.foldedEmptyTitle' : emptyKeys.title) }}</b>
            <span>{{ t(allFolded ? 'news.feed.foldedEmptyBody' : emptyKeys.body) }}</span>
            <button
              type="button"
              class="news-mobile-primary"
              data-mobile-news-empty-add
              data-testid="mobile-news-empty-add"
              @click="openSettings"
            >
              {{ t('news.feed.addSource') }}
            </button>
          </div>

          <div v-else data-mobile-news-cards data-testid="mobile-news-cards">
            <NewsCard
              v-for="item in items"
              :key="item.id"
              :item="item"
              :now="now"
              @open="openItem"
            />
          </div>
        </template>
      </template>
    </div>

    <div
      v-if="selectedHot"
      class="news-mobile-detail"
      data-mobile-news-hot-detail
      data-testid="mobile-news-hot-detail"
    >
      <div class="news-mobile-detail-head">
        <button
          type="button"
          class="news-mobile-icon-btn"
          :aria-label="t('news.toolbar.back')"
          data-mobile-news-hot-detail-back
          data-testid="mobile-news-hot-detail-back"
          @click="closeHotDetail"
        >
          ←
        </button>
        <b class="news-mobile-detail-title">{{ t('news.hot.detail.title') }}</b>
      </div>
      <div ref="hotDetailScrollEl" class="news-mobile-detail-body">
        <HotDetail
          :item="selectedHot"
          :provider-name="hotProviderName"
          @copy="copyLink"
          @open-external="openExternal"
        />
      </div>
      <BackToTopButton
        mode="detail"
        :target="hotDetailScrollEl"
        test-id="mobile-news-hot-detail-back-to-top"
      />
    </div>

    <div
      v-if="selected"
      class="news-mobile-detail"
      data-mobile-news-detail
      data-testid="mobile-news-detail"
    >
      <div class="news-mobile-detail-head">
        <button
          type="button"
          class="news-mobile-icon-btn"
          :aria-label="t('news.toolbar.back')"
          data-mobile-news-detail-back
          data-testid="mobile-news-detail-back"
          @click="closeItem"
        >
          ←
        </button>
        <b class="news-mobile-detail-title">{{ t('news.detail.title') }}</b>
      </div>
      <div ref="detailScrollEl" class="news-mobile-detail-body">
        <p class="news-d-kicker">
          <span>{{ selected.sourceName }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ selected.circleName }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ relativeOf(selected.publishedAt) }}</span>
        </p>
        <h2 class="news-d-title">{{ selected.title }}</h2>
        <p
          v-if="selected.summary"
          class="news-d-summary"
          data-mobile-news-detail-summary
          data-testid="mobile-news-detail-summary"
        >
          {{ selected.summary }}
        </p>
        <p
          v-else
          class="news-d-placeholder"
          data-mobile-news-detail-placeholder
          data-testid="mobile-news-detail-placeholder"
        >
          {{ t('news.detail.noSummary') }}
        </p>

        <div class="news-d-actions">
          <button
            type="button"
            class="news-d-btn"
            data-mobile-news-copy
            data-testid="mobile-news-copy"
            @click="copyLink(selected.url)"
          >
            {{ t('news.detail.copy') }}
          </button>
          <button
            type="button"
            class="news-d-btn"
            data-mobile-news-open-browser
            data-testid="mobile-news-open-browser"
            @click="openExternal(selected.url)"
          >
            {{ t('news.detail.openBrowser') }}
          </button>
          <button
            type="button"
            class="news-d-btn"
            :class="{ on: selected.favorite }"
            :aria-pressed="selected.favorite"
            data-mobile-news-favorite
            data-testid="mobile-news-favorite"
            @click="toggleFavorite"
          >
            {{ selected.favorite ? t('news.detail.unfavorite') : t('news.detail.favorite') }}
          </button>
          <button
            type="button"
            class="news-d-btn"
            data-mobile-news-toggle-read
            data-testid="mobile-news-toggle-read"
            @click="toggleRead"
          >
            {{ selected.read ? t('news.detail.markUnread') : t('news.detail.markRead') }}
          </button>
          <button
            type="button"
            class="news-d-btn"
            data-mobile-news-assistant-fetch
            data-testid="mobile-news-assistant-fetch"
            @click="onAssistantFetch"
          >
            {{ t('news.detail.assistantFetch') }}
          </button>
        </div>

        <p class="news-d-hint">{{ t('news.detail.openHint') }}</p>
        <p class="news-d-link" data-mobile-news-detail-url data-testid="mobile-news-detail-url">
          {{ selected.url }}
        </p>

        <section
          v-if="origins.length"
          class="news-d-origins"
          data-mobile-news-origins
          data-testid="mobile-news-origins"
        >
          <h3>{{ t('news.detail.origins', { count: origins.length }) }}</h3>
          <ul>
            <li v-for="origin in origins" :key="origin.sourceId + origin.rawUrl">
              <span class="news-d-origin-source">{{ origin.sourceName }}</span>
              <span class="news-d-origin-title">{{ origin.sourceTitle ?? origin.rawUrl }}</span>
            </li>
          </ul>
        </section>
      </div>
      <BackToTopButton
        mode="detail"
        :target="detailScrollEl"
        test-id="mobile-news-detail-back-to-top"
      />
    </div>

    <!-- 右下角圆球操作：顶栏只留分段，设置收进拇指区 -->
    <div
      v-if="!selected && !selectedHot"
      class="news-mobile-fabs"
      data-news-swipe-ignore
      data-mobile-news-fabs
      data-testid="mobile-news-fabs"
    >
      <BackToTopButton :target="scrollEl" test-id="mobile-news-back-to-top" />
      <button
        type="button"
        class="news-mobile-fab is-primary"
        :title="t('news.toolbar.settings')"
        :aria-label="t('news.toolbar.settings')"
        data-mobile-news-settings
        data-testid="mobile-news-settings"
        @click="openSettings"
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

    <div
      v-if="copyFallbackUrl"
      class="news-mobile-fallback"
      role="dialog"
      data-mobile-news-copy-fallback
      data-testid="mobile-news-copy-fallback"
    >
      <p>{{ t('news.detail.copyFallbackTitle') }}</p>
      <textarea
        readonly
        :value="copyFallbackUrl"
        data-mobile-news-copy-fallback-text
        data-testid="mobile-news-copy-fallback-text"
      ></textarea>
      <button
        type="button"
        class="news-mobile-primary"
        data-testid="mobile-news-copy-fallback-close"
        @click="copyFallbackUrl = ''"
      >
        {{ t('news.detail.copyFallbackClose') }}
      </button>
    </div>

    <div
      v-if="toastText"
      class="news-mobile-toast"
      role="status"
      data-mobile-news-toast
      data-testid="mobile-news-toast"
    >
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
 * News 移动运行面：全屏单页 + 顶部分段 + 下拉刷新 + 全屏详情浮层。
 *
 * 双端差异在这里显式呈现：没有宿主定时器 → 打开补抓、回到前台补抓、下拉刷新；
 * 复制走浏览器剪贴板，失败给可选中文本（不静默失败）。
 *
 * 返回键：详情浮层由 `onBackPressed` 消费；设置是宿主二级页，由宿主逐级返回。
 */
import { invoke } from '@tauri-apps/api/core'
import { computed, inject, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import NewsCard from './NewsCard.vue'
import BackToTopButton from './BackToTopButton.vue'
import CrawlLoadingOverlay from './CrawlLoadingOverlay.vue'
import HotBoardPanel from './HotBoardPanel.vue'
import HotDetail from './HotDetail.vue'
import QuotaBar from './QuotaBar.vue'
import QuotaTruncation from './QuotaTruncation.vue'
import { bootstrapNewsFeed, useNewsFeed } from '../composables/useNewsFeed'
import { useHotBoard } from '../composables/useHotBoard'
import { createLifecycleGuard } from '../composables/useLifecycle'
import { createSwipeTracker } from '../composables/useSwipe'
import { UNGROUPED_CIRCLE_ID, type AppView, type FeedView, type HotEntry } from '../types'
import { clockLabel, relativeLabel } from '../utils/format'
import { errorText as errorTextOf } from '../utils/errors'

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const guard = createLifecycleGuard()
const controller = useNewsFeed(context, guard)
const {
  view,
  circleId,
  circles,
  items,
  generatedAt,
  now,
  loading,
  refreshing,
  backgroundRefreshing,
  error,
  selected,
  origins,
  quota,
  quotaStatus,
  quotaStatusError,
  failedSources,
  setView,
  selectCircle,
  openItem,
  closeItem,
  refresh,
  refreshStale,
  toggleFavorite,
  toggleRead,
  copyLink: copyLinkCommand,
  tickNow,
  deferred,
} = controller

/** 移动端主视图顺序：今日信息流 + 平台热榜 + 收藏。 */
const APP_VIEWS: readonly AppView[] = ['today', 'hot', 'saved']
const activeView = ref<AppView>('today')
const isHot = computed(() => activeView.value === 'hot')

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

const selectedHot = ref<HotEntry | null>(null)
const hotDetailScrollEl = ref<HTMLElement | null>(null)
const hotProviderName = computed(() =>
  hotProvider.value ? t(`news.hot.provider.${hotProvider.value}`) : '',
)

// feed 视图是分段高亮的真源：圈子 chip 等路径只切 `view`，
// 这里单向同步，避免顶部分段高亮与实际内容漂移。
watch(view, (next) => {
  if (next !== activeView.value) activeView.value = next
})

const HINT_KEYS: Record<FeedView, string> = {
  today: 'news.feed.todayHint',
  saved: 'news.feed.savedHint',
}

const EMPTY_KEYS = {
  today: { title: 'news.feed.emptyToday.title', body: 'news.feed.emptyToday.body' },
  circles: { title: 'news.feed.emptyCircles.title', body: 'news.feed.emptyCircles.body' },
  saved: { title: 'news.feed.emptySaved.title', body: 'news.feed.emptySaved.body' },
} as const

const hintKey = computed(() =>
  view.value === 'today' && circleId.value ? 'news.feed.circlesHint' : HINT_KEYS[view.value],
)
const emptyKeys = computed(() =>
  view.value === 'today' && circleId.value ? EMPTY_KEYS.circles : EMPTY_KEYS[view.value],
)
const allFolded = computed(() => items.value.length === 0 && (quota.value?.hiddenTotal ?? 0) > 0)

const scrollEl = ref<HTMLElement | null>(null)
const detailScrollEl = ref<HTMLElement | null>(null)
const surfaceActive = inject<Ref<boolean>>(Symbol.for('wasmnest.shell.surface-active'), ref(true))
const pageVisible = ref(document.visibilityState === 'visible')
const crawlOverlayVisible = computed(
  () =>
    surfaceActive.value && pageVisible.value && (refreshing.value || backgroundRefreshing.value),
)
const crawlOverlayShown = ref(false)
const pullDistance = ref(0)
const pullActive = computed(() => pullDistance.value > 4 || refreshing.value)
const swipe = createSwipeTracker()
let pullStartY = 0
let pulling = false
const PULL_TRIGGER = 52

function relativeOf(at: number): string {
  const label = relativeLabel(at, now.value)
  return label.count == null ? t(label.key) : t(label.key, { count: label.count })
}

function onSelectView(next: AppView): void {
  if (next === 'hot') {
    activeView.value = 'hot'
    closeItem()
    closeHotDetail()
    void ensureHotLoaded()
    return
  }
  activeView.value = next
  closeHotDetail()
  void setView(next)
}

function openHotDetail(entry: HotEntry): void {
  selectedHot.value = entry
}

function closeHotDetail(): void {
  selectedHot.value = null
}

function openHotSettings(): void {
  closeHotDetail()
  openSettings()
}

function openSettings(): void {
  // 宿主二级页（header: true，带返回）；系统返回键由宿主逐级收
  context.ui.openPage('settings')
}

function isSwipeIgnored(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest('input, textarea, select, .news-mobile-chips, [data-news-swipe-ignore]')
  )
}

function onTouchStart(event: TouchEvent): void {
  swipe.reset()
  pulling = false
  pullDistance.value = 0
  if (selected.value || selectedHot.value || copyFallbackUrl.value || event.touches.length !== 1)
    return
  if (isSwipeIgnored(event.target)) return
  const point = event.touches[0]
  swipe.start(point.clientX, point.clientY)
  // 热榜只响应左右翻页，不启用下拉刷新；榜单刷新由面板内的按钮负责。
  if (isHot.value) return
  const el = scrollEl.value
  // 列表滚到顶才允许下拉；横向翻页与滚动位置无关。
  if (!el || el.scrollTop <= 0) {
    pullStartY = point.clientY
    pulling = true
  }
}

function onTouchMove(event: TouchEvent): void {
  if (event.touches.length !== 1) return
  const point = event.touches[0]
  const axis = swipe.move(point.clientX, point.clientY)
  if (axis === 'horizontal') {
    pulling = false
    pullDistance.value = 0
    return
  }
  if (!pulling || axis === 'none') return
  const delta = point.clientY - pullStartY
  // 阻尼：拉半程，避免长列表里手势与滚动打架
  pullDistance.value = delta > 0 ? Math.min(96, Math.round(delta * 0.5)) : 0
}

async function onTouchEnd(event: TouchEvent): Promise<void> {
  const point = event.changedTouches[0]
  const direction = point ? swipe.end(point.clientX, point.clientY) : null
  if (direction) {
    const index = APP_VIEWS.indexOf(activeView.value)
    const next = index + (direction === 'left' ? 1 : -1)
    if (next >= 0 && next < APP_VIEWS.length) onSelectView(APP_VIEWS[next])
    pulling = false
    pullDistance.value = 0
    return
  }
  if (!pulling) return
  pulling = false
  const shouldRefresh = pullDistance.value >= PULL_TRIGGER
  pullDistance.value = 0
  if (shouldRefresh) await onRefresh()
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
let clockTimer: ReturnType<typeof setInterval> | null = null
const toastText = ref('')
const copyFallbackUrl = ref('')

function showToast(text: string): void {
  toastText.value = text
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toastText.value = ''
    toastTimer = null
  }, 2200)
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

/**
 * 在系统浏览器中打开原文：宿主命令校验 `system:open` 权限与 http/https
 * scheme 白名单；失败显性提示，不静默。
 */
async function openExternal(url: string): Promise<void> {
  if (!guard.isActive()) return
  try {
    await invoke('plugin_open_url', { pluginId: context.id, url })
    if (!guard.isActive()) return
    showToast(t('news.toast.openedBrowser'))
  } catch {
    if (!guard.isActive()) return
    showToast(t('news.toast.openBrowserFailed'))
  }
}

async function onAssistantFetch(): Promise<void> {
  showToast(t('news.detail.assistantUnavailable'))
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

let backSub: { dispose(): void } | null = null

onMounted(() => {
  document.addEventListener('visibilitychange', onVisibility)
  clockTimer = setInterval(tickNow, 60_000)
  void bootstrapNewsFeed(controller)
  void refreshStale()
  backSub = context.ui.onBackPressed(() => {
    if (copyFallbackUrl.value) {
      copyFallbackUrl.value = ''
      return true
    }
    if (selectedHot.value) {
      closeHotDetail()
      return true
    }
    if (selected.value) {
      closeItem()
      return true
    }
    return false
  })
})

onBeforeUnmount(() => {
  backSub?.dispose()
  backSub = null
  document.removeEventListener('visibilitychange', onVisibility)
  if (toastTimer) clearTimeout(toastTimer)
  if (clockTimer) clearInterval(clockTimer)
  guard.deactivate('unmount')
})
</script>

<style scoped>
.news-mobile-pull {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: 0;
  overflow: hidden;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--news-text-tertiary);
  transition: height 0.12s ease-out;
}
/* 抓取详情只在下拉时展开，默认首屏从这里直接进入新闻卡片 */
.news-mobile-crawl {
  max-width: 560px;
  margin: 0 auto var(--news-space-2);
  padding-bottom: var(--news-space-2);
  border-bottom: 1px solid var(--news-border);
}
.news-mobile-fabs {
  position: absolute;
  right: calc(var(--news-inline-pad) + env(safe-area-inset-right, 0px));
  bottom: calc(var(--news-space-6) + env(safe-area-inset-bottom, 0px));
  z-index: 8;
  display: flex;
  flex-direction: column;
  gap: var(--news-space-3);
}
.news-mobile-fab {
  width: 52px;
  height: 52px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 1px solid var(--news-border-strong);
  border-radius: 50%;
  background: var(--news-bg-card);
  color: var(--news-text-secondary);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
  cursor: pointer;
  transition:
    transform 120ms ease-out,
    opacity 120ms ease-out;
}
.news-mobile-fab.is-primary {
  border-color: transparent;
  background: linear-gradient(135deg, var(--news-brand-start), var(--news-brand-end));
  color: var(--news-brand-ink);
}
.news-mobile-fab:active {
  transform: scale(0.94);
}
.news-mobile-fab:focus-visible {
  outline: 2px solid var(--news-brand-end);
  outline-offset: 2px;
}
.news-mobile-cutoff {
  margin-inline-start: 0;
  font-family: var(--news-font-mono);
  color: var(--news-text-tertiary);
}
.news-mobile-banner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--news-space-2);
  flex-wrap: wrap;
  max-width: 560px;
  margin: var(--news-space-2) auto var(--news-space-3);
  padding: 12px;
  border-inline-start: 2px solid var(--news-accent);
  border-radius: var(--news-radius-control);
  background: var(--news-accent-soft);
  color: var(--news-accent-ink);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}
.news-mobile-link-btn {
  min-height: 32px;
  border: 0;
  background: none;
  padding: 2px 0;
  color: var(--news-accent-ink);
  font-size: 12px;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.news-mobile-empty .news-mobile-primary {
  margin-top: var(--news-space-2);
}
.news-mobile-primary {
  min-height: 44px;
  padding: 0 var(--news-space-4);
  border: 0;
  border-radius: var(--news-radius-control);
  background: var(--news-accent);
  color: var(--news-on-accent);
  font-size: var(--news-text-body);
  font-weight: 600;
  cursor: pointer;
  transition:
    transform 100ms ease-out,
    opacity 100ms ease-out;
}
.news-mobile-primary:active {
  transform: scale(0.98);
}
.news-d-kicker {
  display: flex;
  align-items: center;
  gap: var(--news-space-2);
  flex-wrap: wrap;
  margin: 0;
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  font-variant-numeric: tabular-nums;
  color: var(--news-text-tertiary);
}
.news-d-kicker::before {
  content: '';
  flex: none;
  width: 4px;
  height: 4px;
  border-radius: 1px;
  background: var(--news-accent);
}
.news-d-title {
  margin: var(--news-space-3) 0;
  font-family: var(--news-font-display);
  font-size: clamp(19px, 5.4vw, 22px);
  line-height: 1.38;
  font-weight: 600;
  text-wrap: balance;
}
.news-d-summary {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.8;
  color: var(--news-text-primary);
  text-wrap: pretty;
}
.news-d-placeholder {
  margin: 0 0 20px;
  font-size: var(--news-text-body);
  line-height: 1.7;
  color: var(--news-text-tertiary);
}
.news-d-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--news-space-2);
  margin: var(--news-space-4) 0;
}
.news-d-btn {
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--news-border-strong);
  border-radius: var(--news-radius-control);
  background: none;
  color: var(--news-text-secondary);
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  cursor: pointer;
}
.news-d-btn:active {
  background: var(--news-bg-hover);
}
.news-d-btn.on {
  border-color: var(--news-accent);
  background: var(--news-accent-soft);
  color: var(--news-accent-ink);
}
.news-d-hint {
  margin: 0 0 var(--news-space-2);
  font-size: 12px;
  color: var(--news-text-tertiary);
}
.news-d-link {
  margin: 0 0 20px;
  padding: 12px;
  border: 1px solid var(--news-border);
  border-radius: var(--news-radius-control);
  background: var(--news-bg-card);
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  line-height: 1.6;
  color: var(--news-text-tertiary);
  word-break: break-all;
  user-select: all;
}
.news-d-origins {
  padding-top: var(--news-space-3);
  border-top: 1px solid var(--news-border);
}
.news-d-origins h3 {
  margin: 0 0 var(--news-space-2);
  font-family: var(--news-font-display);
  font-size: var(--news-text-body);
  font-weight: 600;
  color: var(--news-text-secondary);
}
.news-d-origins ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--news-space-2);
}
.news-d-origins li {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-1);
  padding: var(--news-space-2) 0;
  border-bottom: 1px solid var(--news-border);
}
.news-d-origins li:last-child {
  border-bottom: 0;
}
.news-d-origin-source {
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  font-weight: 500;
  color: var(--news-text-tertiary);
}
.news-d-origin-title {
  font-size: var(--news-text-body);
  color: var(--news-text-primary);
}
.news-mobile-fallback {
  position: absolute;
  left: 50%;
  bottom: calc(var(--news-space-6) + env(safe-area-inset-bottom, 0px));
  z-index: 20;
  width: min(calc(100% - 2 * var(--news-space-3)), 520px);
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  gap: var(--news-space-3);
  padding: var(--news-space-4);
  border: 1px solid var(--news-border);
  border-radius: var(--news-radius-card);
  background: var(--news-bg-card);
  box-shadow: 0 8px 24px rgb(0 0 0 / 0.18);
}
.news-mobile-fallback p {
  margin: 0;
  font-size: var(--news-text-body);
  color: var(--news-text-secondary);
}
.news-mobile-fallback textarea {
  width: 100%;
  min-height: 62px;
  padding: var(--news-space-2);
  border: 1px solid var(--news-border-strong);
  border-radius: var(--news-radius-control);
  background: var(--news-bg-input);
  color: var(--news-text-primary);
  font-size: 12px;
  user-select: all;
}
</style>
