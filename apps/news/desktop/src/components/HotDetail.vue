<template>
  <aside class="hot-detail" data-news-hot-detail data-testid="news-hot-detail">
    <header class="hot-detail-head">
      <span class="hot-detail-title">{{ t('news.hot.detail.title') }}</span>
      <button
        type="button"
        class="news-icon-btn"
        :aria-label="t('news.toolbar.close')"
        data-news-hot-detail-close
        data-testid="news-hot-detail-close"
        @click="emit('close')"
      >
        ✕
      </button>
    </header>
    <div class="hot-detail-body">
      <p class="hot-detail-kicker">
        <span>{{ providerName }}</span>
        <span aria-hidden="true">·</span>
        <span>{{ t('news.hot.detail.rank', { rank: item.rank }) }}</span>
        <template v-if="item.metric">
          <span aria-hidden="true">·</span>
          <span>{{ item.metric }}</span>
        </template>
      </p>
      <h2 class="hot-detail-heading">{{ item.title }}</h2>

      <p v-if="item.summary" class="hot-detail-summary">{{ item.summary }}</p>
      <p v-else class="hot-detail-placeholder">{{ t('news.hot.detail.noSummary') }}</p>

      <div class="hot-detail-actions">
        <button
          type="button"
          class="hot-detail-primary"
          data-news-hot-copy
          data-testid="news-hot-copy"
          @click="emit('copy', item.url)"
        >
          {{ t('news.hot.detail.copy') }}
        </button>
      </div>

      <p class="hot-detail-hint">{{ t('news.hot.detail.openHint') }}</p>
      <p class="hot-detail-link" data-news-hot-url data-testid="news-hot-url">{{ item.url }}</p>
    </div>
  </aside>
</template>

<script setup lang="ts">
/** 热榜条目详情：只展示榜单给出的标题 / 简介 / 排名，不伪造正文。 */
import { inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HotEntry } from '../types'

defineProps<{ item: HotEntry; providerName: string }>()
const emit = defineEmits<{ copy: [url: string]; close: [] }>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
</script>

<style scoped>
.hot-detail {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.hot-detail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--border);
}
.hot-detail-title {
  font-size: var(--font-size-label, 12px);
  color: var(--text-secondary);
}
.hot-detail-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
}
.hot-detail-kicker {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0 0 8px;
  font-size: var(--font-size-label, 12px);
  color: var(--text-secondary);
}
.hot-detail-heading {
  margin: 0 0 14px;
  font-size: var(--font-size-xl, 16px);
  line-height: 1.45;
  color: var(--text-primary);
  text-wrap: balance;
}
.hot-detail-summary {
  margin: 0 0 16px;
  font-size: var(--font-size-lg, 14px);
  line-height: 1.7;
  color: var(--text-primary);
  text-wrap: pretty;
}
.hot-detail-placeholder {
  margin: 0 0 16px;
  font-size: var(--font-size-body, 13px);
  color: var(--text-tertiary);
}
.hot-detail-actions {
  display: flex;
  gap: 8px;
}
.hot-detail-primary {
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: var(--color-primary);
  color: var(--bg-page);
  font-size: var(--font-size-body, 13px);
  font-weight: 600;
  cursor: pointer;
}
.hot-detail-hint {
  margin: 14px 0 6px;
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
}
.hot-detail-link {
  margin: 0;
  font-size: var(--font-size-label, 12px);
  line-height: 1.6;
  color: var(--text-tertiary);
  overflow-wrap: anywhere;
}
</style>
