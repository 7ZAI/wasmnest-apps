<template>
  <div class="news-detail" data-news-detail-content>
    <template v-if="mode === 'reader'">
      <div class="news-reader-toolbar">
        <button
          type="button"
          class="news-btn"
          data-news-reader-back
          data-testid="news-reader-back"
          @click="backToSummary"
        >
          {{ t('news.detail.back') }}
        </button>

        <div class="news-reader-modes" role="group" :aria-label="t('news.reader.snapshot.modeLabel')">
          <button
            type="button"
            class="news-reader-mode-btn"
            :class="{ on: readerTab === 'text' }"
            :aria-pressed="readerTab === 'text'"
            data-testid="news-reader-mode-text"
            @click="showText"
          >
            {{ t('news.reader.snapshot.modeText') }}
          </button>
          <button
            type="button"
            class="news-reader-mode-btn"
            :class="{ on: readerTab === 'original' }"
            :aria-pressed="readerTab === 'original'"
            data-testid="news-reader-mode-original"
            @click="showOriginal"
          >
            {{ t('news.reader.snapshot.modeOriginal') }}
          </button>
        </div>
        <button
          type="button"
          class="news-btn"
          data-news-reader-copy
          data-testid="news-reader-detail-copy"
          @click="emit('copy', item.url)"
        >
          {{ t('news.detail.copy') }}
        </button>
        <button
          type="button"
          class="news-btn"
          data-news-reader-open-browser
          data-testid="news-reader-open-browser"
          @click="emit('open-external', item.url)"
        >
          {{ t('news.detail.openBrowser') }}
        </button>
        <button
          type="button"
          class="news-btn"
          :class="{ on: item.favorite }"
          :aria-pressed="item.favorite"
          data-testid="news-reader-favorite"
          @click="emit('toggle-favorite')"
        >
          {{ item.favorite ? t('news.detail.unfavorite') : t('news.detail.favorite') }}
        </button>
        <button
          type="button"
          class="news-btn"
          :aria-pressed="item.read"
          data-testid="news-reader-toggle-read"
          @click="emit('toggle-read')"
        >
          {{ item.read ? t('news.detail.markUnread') : t('news.detail.markRead') }}
        </button>
        <button
          v-if="readerTab === 'text' && view?.state === 'ready' && !view.archived"
          type="button"
          class="news-btn"
          data-news-reader-archive
          data-testid="news-reader-archive"
          @click="archiveContent"
        >
          {{ t('news.detail.archive') }}
        </button>
        <span
          v-if="readerTab === 'text' && view?.archived"
          class="news-reader-badge"
          data-testid="news-reader-archived"
        >
          {{ t('news.detail.archived') }}
        </span>
      </div>
      <NewsReader
        v-if="readerTab === 'text'"
        ref="readerRef"
        :view="view"
        :loading="status === 'loading'"
        :error="readerError"
        :item-url="item.url"
        @retry="retryReader"
        @copy="emit('copy', item.url)"
        @open-external="emit('open-external', item.url)"
        @open-settings="emit('open-settings')"
      />
      <NewsPageSnapshot
        v-else
        ref="snapshotRef"
        :view="snapshotView"
        :status="snapshotStatus"
        :error="snapshotError"
        :item-title="item.title"
        :item-url="item.url"
        @retry="retrySnapshot"
        @open-external="(url) => emit('open-external', url)"
        @open-settings="emit('open-settings')"
      />
    </template>

    <template v-else>
      <p v-if="item.summary" class="news-detail-summary" data-news-detail-summary>
        {{ item.summary }}
      </p>
      <p v-else class="news-detail-placeholder" data-news-detail-placeholder>
        {{ t('news.detail.noSummary') }}
      </p>

      <div class="news-detail-actions">
        <button
          v-if="readerEnabled"
          ref="readButton"
          type="button"
          class="news-detail-primary"
          data-news-reader-open
          data-testid="news-reader-open"
          @click="openReader"
        >
          {{ t('news.detail.read') }}
        </button>
        <button
          type="button"
          :class="readerEnabled ? 'news-btn' : 'news-detail-primary'"
          data-news-copy
          data-testid="news-copy"
          @click="emit('copy', item.url)"
        >
          {{ t('news.detail.copy') }}
        </button>
        <button
          type="button"
          class="news-btn"
          data-news-open-browser
          data-testid="news-open-browser"
          @click="emit('open-external', item.url)"
        >
          {{ t('news.detail.openBrowser') }}
        </button>
        <button
          type="button"
          class="news-btn"
          :class="{ on: item.favorite }"
          :aria-pressed="item.favorite"
          data-news-favorite
          data-testid="news-favorite"
          @click="emit('toggle-favorite')"
        >
          {{ item.favorite ? t('news.detail.unfavorite') : t('news.detail.favorite') }}
        </button>
        <button
          type="button"
          class="news-btn"
          :aria-pressed="item.read"
          data-news-toggle-read
          data-testid="news-toggle-read"
          @click="emit('toggle-read')"
        >
          {{ item.read ? t('news.detail.markUnread') : t('news.detail.markRead') }}
        </button>
        <button
          type="button"
          class="news-btn"
          data-news-assistant-fetch
          data-testid="news-assistant-fetch"
          :title="t('news.detail.assistantUnavailable')"
          @click="emit('assistant-fetch')"
        >
          {{ t('news.detail.assistantFetch') }}
        </button>
      </div>

      <p class="news-detail-hint">
        {{ readerEnabled ? t('news.detail.readerHint') : t('news.detail.openHint') }}
      </p>
      <p class="news-detail-link" data-news-detail-url data-testid="news-detail-url">
        {{ item.url }}
      </p>

      <details
        v-if="origins.length"
        class="news-detail-origins"
        data-news-origins
        data-testid="news-origins"
      >
        <summary>{{ t('news.detail.origins', { count: origins.length }) }}</summary>
        <ul>
          <li v-for="origin in origins" :key="origin.sourceId + origin.rawUrl">
            <span class="news-detail-origin-source">{{ origin.sourceName }}</span>
            <span class="news-detail-origin-title">{{ origin.sourceTitle ?? origin.rawUrl }}</span>
            <span class="news-detail-origin-url">{{ origin.rawUrl }}</span>
          </li>
        </ul>
      </details>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * 条目详情内容体：摘要态与正文阅读态在同一二级页内切换。
 *
 * 外壳（返回 / 标题 / 滚动）在 DetailPage；本组件只持有阅读数据，mode 由父组件
 * 控制，切换通过事件回写，避免返回键与 Esc 分层时父组件看不到阅读态。
 */
import { inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { DetailMode, NewsItem, NewsOrigin } from '../types'
import { usePageSnapshot } from '../composables/usePageSnapshot'
import { useReader } from '../composables/useReader'
import NewsPageSnapshot from './NewsPageSnapshot.vue'
import NewsReader from './NewsReader.vue'

const props = defineProps<{
  item: NewsItem
  origins: NewsOrigin[]
  mode: DetailMode

  readerEnabled: boolean
}>()
const emit = defineEmits<{
  'enter-reader': []
  'back-summary': []
  copy: [url: string]
  'open-external': [url: string]
  'toggle-favorite': []
  'toggle-read': []
  'assistant-fetch': []
  'open-settings': []
  toast: [text: string]
}>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const readButton = ref<HTMLButtonElement | null>(null)
const readerRef = ref<{ focus: () => void } | null>(null)
const snapshotRef = ref<{ focus: () => void } | null>(null)
const readerTab = ref<'text' | 'original'>('text')
const reader = useReader(context)
const pageSnapshot = usePageSnapshot(context)
const {
  status,
  view,
  error: readerError,
  open: openReaderContent,
  archive: archiveReaderContent,
  retry: retryReaderContent,
  reset: resetReader,
} = reader
const {
  status: snapshotStatus,
  view: snapshotView,
  error: snapshotError,
  load: loadSnapshot,
  retry: retrySnapshotContent,
  reset: resetSnapshot,
} = pageSnapshot

async function openReader(): Promise<void> {
  emit('enter-reader')
  readerTab.value = 'text'
  resetSnapshot()
  await nextTick()
  await openReaderContent(props.item.id)
  await nextTick()
  readerRef.value?.focus()
}

async function showText(): Promise<void> {
  if (readerTab.value === 'text') return
  readerTab.value = 'text'
  await nextTick()
  readerRef.value?.focus()
}

async function showOriginal(): Promise<void> {
  readerTab.value = 'original'
  await loadSnapshot(props.item.id)
  await nextTick()
  snapshotRef.value?.focus()
}

async function retrySnapshot(): Promise<void> {
  await retrySnapshotContent(props.item.id)
  await nextTick()
  snapshotRef.value?.focus()
}

function backToSummary(): void {
  readerTab.value = 'text'
  resetSnapshot()
  emit('back-summary')
}

async function archiveContent(): Promise<void> {
  await archiveReaderContent(props.item.id)
  if (view.value?.archived) emit('toast', t('news.toast.readerArchived'))
}

async function retryReader(): Promise<void> {
  await retryReaderContent(props.item.id)
  await nextTick()
  readerRef.value?.focus()
}

/**
 * RSS 条目打开即读正文：订阅流自带正文时命中缓存，没有则按需抓原文。
 *
 * 只对 `rss` 生效；HN / Reddit / 榜单等条目仍保持摘要优先。每条只自动打开
 * 一次——用户返回摘要后不会被再弹回阅读态。
 */
let lastItemId = ''
let autoOpened = false

watch(
  () => [props.item.id, props.item.sourceKind, props.readerEnabled] as const,
  async ([id, sourceKind, readerEnabled]) => {
    if (id !== lastItemId) {
      lastItemId = id
      autoOpened = false
      resetReader()
      resetSnapshot()
      readerTab.value = 'text'
    }
    if (autoOpened || !readerEnabled || sourceKind !== 'rss') return
    autoOpened = true
    await openReader()
  },
  { immediate: true },
)

watch(
  () => props.readerEnabled,
  (enabled) => {
    if (!enabled && props.mode === 'reader') {
      readerTab.value = 'text'
      resetSnapshot()
      emit('back-summary')
    }
  },
)

watch(
  () => props.mode,
  async (next, previous) => {
    if (previous === 'reader' && next === 'summary') {
      resetReader()
      resetSnapshot()
      readerTab.value = 'text'
      await nextTick()
      readButton.value?.focus()
    }
  },
)
</script>

<style scoped>
.news-detail {
  display: block;
  min-height: 0;
}
.news-detail-summary {
  margin: 0 0 20px;
  max-width: 62ch;
  font-size: calc(15px * var(--ui-scale, 1));
  line-height: 1.75;
  color: var(--text-primary);
  text-wrap: pretty;
}
.news-detail-placeholder {
  margin: 0 0 20px;
  font-size: var(--font-size-body, 13px);
  line-height: 1.7;
  color: var(--text-tertiary);
}
.news-detail-actions {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
/* 主动作（阅读全文 / 复制链接）实心，其余动作保持次级：详情页只留一个主操作 */
.news-detail-primary {
  height: 34px;
  padding: 0 16px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: var(--color-primary);
  color: var(--bg-page);
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  cursor: pointer;
}
.news-detail-primary:hover {
  background: var(--color-primary-hover);
}
.news-btn {
  min-height: 32px;
  height: auto;
  padding: 4px 0 2px;
  border: 0;
  border-bottom: 1px solid var(--border-strong);
  border-radius: 0;
  background: none;
  color: var(--text-secondary);
  font-size: var(--font-size-body, 13px);
  cursor: pointer;
}
.news-btn:hover {
  border-bottom-color: var(--text-primary);
  color: var(--text-primary);
}
.news-btn.on {
  color: var(--color-info);
  border-bottom-color: var(--color-info);
}
.news-btn:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}
.news-reader-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 18px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border);
}
.news-reader-badge {
  font-size: var(--font-size-label, 12px);
  color: var(--color-info);
}
.news-detail-hint {
  margin: 0 0 6px;
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
}
.news-detail-link {
  margin: 0 0 20px;
  padding: 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.5;
  color: var(--text-secondary);
  word-break: break-all;
  overflow-wrap: anywhere;
  user-select: all;
}
.news-detail-origins {
  padding-top: 12px;
  border-top: 1px solid var(--border);
}
.news-detail-origins summary {
  cursor: pointer;
  font-size: var(--font-size-label, 12px);
  font-weight: 600;
  color: var(--text-secondary);
}
.news-detail-origins summary::marker {
  color: var(--text-tertiary);
}
.news-detail-origins[open] summary {
  margin-bottom: 8px;
}
.news-detail-origins ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.news-detail-origins li {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.news-detail-origin-source {
  font-size: var(--font-size-label, 12px);
  font-weight: 600;
  color: var(--text-secondary);
}
.news-detail-origin-title {
  font-size: var(--font-size-body, 13px);
  color: var(--text-primary);
}
.news-detail-origin-url {
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
  word-break: break-all;
  overflow-wrap: anywhere;
  user-select: all;
}
</style>