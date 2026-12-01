<template>
  <section
    ref="root"
    class="news-detail-page"
    :class="{ 'is-hot': isHot }"
    :data-news-detail="isHot ? undefined : ''"
    :data-news-hot-detail="isHot ? '' : undefined"
    :data-testid="isHot ? 'news-hot-detail' : 'news-detail'"
    role="region"
    :aria-labelledby="headingId"
    tabindex="-1"
  >
    <div class="news-detail-page-inner">
      <header class="news-detail-page-head">
        <button
          ref="backRef"
          type="button"
          class="news-detail-back"
          :data-testid="backTestId"
          @click="emit('back')"
        >
          <svg
            class="news-detail-back-ic"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="m15 18-6-6 6-6" />
          </svg>
          {{ t(backLabelKey) }}
        </button>
        <span class="news-detail-page-label">{{ t(labelKey) }}</span>
      </header>

      <p class="news-detail-kicker" data-news-detail-kicker>
        <template v-if="entry.kind === 'item'">
          <span>{{ entry.item.sourceName }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ entry.item.circleName }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ published }}</span>
          <template v-if="entry.item.author">
            <span aria-hidden="true">·</span>
            <span>{{ entry.item.author }}</span>
          </template>
        </template>
        <template v-else>
          <span>{{ entry.providerName }}</span>
          <span aria-hidden="true">·</span>
          <span>{{ t('news.hot.detail.rank', { rank: entry.entry.rank }) }}</span>
          <template v-if="entry.entry.metric">
            <span aria-hidden="true">·</span>
            <span>{{ entry.entry.metric }}</span>
          </template>
        </template>
      </p>

      <h2
        :id="headingId"
        ref="headingRef"
        class="news-detail-heading"
        :data-testid="headingTestId"
        tabindex="-1"
      >
        {{ title }}
      </h2>

      <NewsDetail
        v-if="entry.kind === 'item'"
        :item="entry.item"
        :origins="entry.origins"
        :mode="mode"
        :reader-enabled="readerEnabled"

        @enter-reader="emit('enter-reader')"
        @back-summary="emit('back-summary')"
        @copy="(url) => emit('copy', url)"
        @open-external="(url) => emit('open-external', url)"
        @toggle-favorite="emit('toggle-favorite')"
        @toggle-read="emit('toggle-read')"
        @assistant-fetch="emit('assistant-fetch')"
        @open-settings="emit('open-settings')"
        @toast="(text) => emit('toast', text)"
      />
      <HotDetail
        v-else
        :item="entry.entry"

        @copy="(url) => emit('copy', url)"
        @open-external="(url) => emit('open-external', url)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
/**
 * 桌面条目详情二级页外壳。
 *
 * 覆盖在列表区域之上（不新增宿主路由 / 窗口），只负责自己的标题、kicker、
 * 滚动容器与焦点落点；摘要 / 正文的切换由内容体发事件、父组件持有 mode。
 */
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { DetailEntry, DetailMode } from '../types'
import { relativeLabel } from '../utils/format'
import NewsDetail from './NewsDetail.vue'
import HotDetail from './HotDetail.vue'

const props = defineProps<{
  entry: DetailEntry
  mode: DetailMode
  readerEnabled: boolean
  now?: number
}>()
const emit = defineEmits<{
  back: []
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

const isHot = computed(() => props.entry.kind === 'hot')
const title = computed(() =>
  props.entry.kind === 'item' ? props.entry.item.title : props.entry.entry.title,
)
const labelKey = computed(() =>
  isHot.value ? 'news.hot.detail.title' : 'news.detail.title',
)
const backLabelKey = computed(() =>
  isHot.value ? 'news.hot.detail.backToList' : 'news.detail.backToList',
)
const backTestId = computed(() =>
  isHot.value ? 'news-hot-detail-back' : 'news-detail-back',
)
const headingTestId = computed(() =>
  isHot.value ? 'news-hot-detail-heading' : 'news-detail-heading',
)
const headingId = computed(() =>
  isHot.value ? 'news-hot-detail-heading' : 'news-detail-heading',
)

const published = computed(() => {
  if (props.entry.kind !== 'item') return ''
  const label = relativeLabel(props.entry.item.publishedAt, props.now ?? Date.now())
  return label.count == null ? t(label.key) : t(label.key, { count: label.count })
})

const root = ref<HTMLElement | null>(null)
const headingRef = ref<HTMLElement | null>(null)
const backRef = ref<HTMLButtonElement | null>(null)

defineExpose({ scrollEl: root })

/** 条目标识稳定，不用对象引用：详情数据补齐后不重复抢焦点。 */
const entryKey = computed(() =>
  props.entry.kind === 'item'
    ? `item:${props.entry.item.id}`
    : `hot:${props.entry.entry.rank}:${props.entry.entry.url}`,
)

async function focusHeading(): Promise<void> {
  await nextTick()
  ;(headingRef.value ?? backRef.value)?.focus()
}

onMounted(focusHeading)
watch(entryKey, focusHeading)
</script>

<style scoped>
.news-detail-page {
  position: absolute;
  inset-block-start: var(--news-top-height, 52px);
  inset-inline: 0;
  inset-block-end: 0;
  z-index: 6;
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--bg-page);
  outline: none;
}
.news-detail-page:focus-visible {
  outline: none;
}
.news-detail-page-inner {
  max-width: 760px;
  margin-inline: auto;
  padding: 18px 24px 48px;
}
.news-detail-page-head {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.news-detail-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 32px;
  padding: 0 8px 0 4px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: none;
  color: var(--text-secondary);
  font-size: var(--font-size-body, 13px);
  cursor: pointer;
}
.news-detail-back:hover {
  color: var(--text-primary);
}
.news-detail-back:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}
.news-detail-back-ic {
  width: 16px;
  height: 16px;
}
.news-detail-page-label {
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
}
.news-detail-kicker {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin: 0;
  font-size: var(--font-size-label, 12px);
  letter-spacing: 0.02em;
  color: var(--text-tertiary);
}
.news-detail-heading {
  margin: 10px 0 16px;
  font-size: calc(26px * var(--ui-scale, 1));
  line-height: 1.28;
  font-weight: 650;
  letter-spacing: -0.015em;
  text-wrap: balance;
  overflow-wrap: anywhere;
  outline: none;
}
.news-detail-heading:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 4px;
}
@media (max-width: 720px) {
  .news-detail-page-inner {
    max-width: none;
    padding: 14px 12px 40px;
  }
  .news-detail-heading {
    font-size: calc(22px * var(--ui-scale, 1));
  }
}
</style>