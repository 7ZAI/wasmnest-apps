<template>
  <section
    class="news-quota"
    data-news-quota
    data-testid="news-quota-bar"
    aria-live="polite"
  >
    <div class="news-quota-row">
      <span class="news-quota-title">{{ t('news.quota.title') }}</span>
      <span
        v-if="statusError"
        class="news-quota-unavailable"
        data-news-quota-unavailable
        data-testid="news-quota-unavailable"
      >
        {{ t('news.quota.unavailable') }}
      </span>
      <template v-else-if="status">
        <span class="news-quota-metric" data-news-quota-new data-testid="news-quota-new">
          {{ t('news.quota.newToday', { count: status.newToday, limit: status.ingestLimit }) }}
        </span>
        <span
          class="news-quota-metric"
          data-news-quota-dropped
          data-testid="news-quota-dropped"
          :title="t('news.quota.droppedNote')"
        >
          {{ t('news.quota.dropped', { count: status.droppedToday }) }}
        </span>
      </template>
      <span class="news-quota-limits">{{ limitsLabel }}</span>
    </div>
    <p
      v-if="folded > 0"
      class="news-quota-folded"
      data-news-quota-folded
      data-testid="news-quota-folded"
    >
      {{ t('news.quota.folded', { count: folded }) }}
      <span v-if="quota?.candidatesCapped">{{ t('news.quota.foldedCapped') }}</span>
    </p>
  </section>
</template>

<script setup lang="ts">
/**
 * 配额状态条：只读展示今日新增 / 丢弃 / 当前视图折叠数。
 *
 * 计数来自后端派生查询；前端不做二次截断，也不把统计失败写成 0。
 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { QUOTA_LIMITS_DISPLAY, type QuotaReport, type QuotaStatus } from '../types'

const props = defineProps<{
  quota: QuotaReport | null
  status: QuotaStatus | null
  statusError: string | null
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const folded = computed(() => props.quota?.hiddenTotal ?? 0)
const limitsLabel = computed(() => {
  const limits = props.quota?.limits ?? QUOTA_LIMITS_DISPLAY
  return t('news.quota.limits', {
    today: limits.total ?? '—',
    circle: limits.perCircle ?? '—',
    source: limits.perSource ?? '—',
  })
})
</script>

<style scoped>
.news-quota {
  flex: none;
  padding: 4px 0 10px;
  color: var(--text-tertiary);
  font-size: var(--font-size-caption, 12px);
}
.news-quota-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.news-quota-title {
  color: var(--text-secondary);
  font-weight: 600;
}
.news-quota-metric {
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}
.news-quota-limits {
  color: var(--text-tertiary);
}
.news-quota-unavailable {
  color: var(--text-tertiary);
}
.news-quota-folded {
  margin: 4px 0 0;
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}
</style>