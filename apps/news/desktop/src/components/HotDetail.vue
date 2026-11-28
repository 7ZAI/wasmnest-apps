<template>
  <div class="hot-detail" data-news-hot-detail-content>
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
      <button
        type="button"
        class="hot-detail-secondary"
        data-news-hot-open-browser
        data-testid="news-hot-open-browser"
        @click="emit('open-external', item.url)"
      >
        {{ t('news.detail.openBrowser') }}
      </button>
    </div>

    <p class="hot-detail-hint">{{ t('news.hot.detail.openHint') }}</p>
    <p class="hot-detail-link" data-news-hot-url data-testid="news-hot-url">{{ item.url }}</p>
  </div>
</template>

<script setup lang="ts">
/** 热榜条目详情内容体：只展示榜单给出的简介与链接，不伪造正文。 */
import { inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HotEntry } from '../types'

defineProps<{ item: HotEntry }>()
const emit = defineEmits<{ copy: [url: string]; 'open-external': [url: string] }>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
</script>

<style scoped>
.hot-detail {
  display: block;
  min-height: 0;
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
  align-items: center;
  flex-wrap: wrap;
}
.hot-detail-secondary {
  height: 32px;
  padding: 0 4px 2px;
  border: 0;
  border-bottom: 1px solid var(--border-strong);
  border-radius: 0;
  background: none;
  color: var(--text-secondary);
  font-size: var(--font-size-body, 13px);
  cursor: pointer;
}
.hot-detail-secondary:hover {
  color: var(--text-primary);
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
  user-select: all;
}
</style>