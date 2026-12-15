<template>
  <div
    class="news-hd"
    data-mobile-news-hot-detail-content
    data-testid="mobile-news-hot-detail-content"
  >
    <p class="news-hd-kicker">
      <span>{{ providerName }}</span>
      <span aria-hidden="true">·</span>
      <span>{{ t('news.hot.detail.rank', { rank: item.rank }) }}</span>
      <template v-if="item.metric">
        <span aria-hidden="true">·</span>
        <span>{{ item.metric }}</span>
      </template>
    </p>
    <h2 class="news-hd-title">{{ item.title }}</h2>
    <p
      v-if="item.summary"
      class="news-hd-summary"
      data-mobile-news-hot-detail-summary
      data-testid="mobile-news-hot-detail-summary"
    >
      {{ item.summary }}
    </p>
    <p
      v-else
      class="news-hd-placeholder"
      data-mobile-news-hot-detail-placeholder
      data-testid="mobile-news-hot-detail-placeholder"
    >
      {{ t('news.hot.detail.noSummary') }}
    </p>

    <div class="news-hd-actions">
      <button
        type="button"
        class="news-hd-btn"
        data-mobile-news-hot-copy
        data-testid="mobile-news-hot-copy"
        @click="emit('copy', item.url)"
      >
        {{ t('news.hot.detail.copy') }}
      </button>
      <button
        type="button"
        class="news-hd-btn"
        data-mobile-news-hot-open-browser
        data-testid="mobile-news-hot-open-browser"
        @click="emit('open-external', item.url)"
      >
        {{ t('news.detail.openBrowser') }}
      </button>
    </div>

    <p class="news-hd-hint">{{ t('news.hot.detail.openHint') }}</p>
    <p class="news-hd-link" data-mobile-news-hot-url data-testid="mobile-news-hot-url">
      {{ item.url }}
    </p>
  </div>
</template>

<script setup lang="ts">
/** 热榜条目详情内容体：只展示榜单给出的简介与链接，不伪造正文。 */
import { inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import type { HotEntry } from '../types'

defineProps<{ item: HotEntry; providerName: string }>()
const emit = defineEmits<{ copy: [url: string]; 'open-external': [url: string] }>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
</script>

<style scoped>
.news-hd {
  display: block;
  min-height: 0;
  padding-top: var(--news-space-3);
}
.news-hd-kicker {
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
.news-hd-kicker::before {
  content: '';
  flex: none;
  width: 4px;
  height: 4px;
  border-radius: 1px;
  background: var(--news-accent);
}
.news-hd-title {
  margin: var(--news-space-3) 0;
  font-family: var(--news-font-display);
  font-size: clamp(19px, 5.4vw, 22px);
  line-height: 1.38;
  font-weight: 600;
  text-wrap: balance;
}
.news-hd-summary {
  margin: 0 0 20px;
  font-size: 14px;
  line-height: 1.8;
  color: var(--news-text-primary);
  text-wrap: pretty;
}
.news-hd-placeholder {
  margin: 0 0 20px;
  font-size: var(--news-text-body);
  line-height: 1.7;
  color: var(--news-text-tertiary);
}
.news-hd-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: var(--news-space-2);
  margin: var(--news-space-4) 0;
}
.news-hd-btn {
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
.news-hd-btn:active {
  background: var(--news-bg-hover);
}
.news-hd-hint {
  margin: 0 0 var(--news-space-2);
  font-size: 12px;
  color: var(--news-text-tertiary);
}
.news-hd-link {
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
</style>
