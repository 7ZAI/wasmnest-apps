<template>
  <section
    class="news-mobile-quota"
    data-mobile-news-quota
    data-testid="mobile-news-quota-bar"
    aria-live="polite"
  >
    <div class="news-mobile-quota-row">
      <span class="news-mobile-quota-title">{{ t('news.quota.title') }}</span>
      <span
        v-if="statusError"
        class="news-mobile-quota-unavailable"
        data-mobile-news-quota-unavailable
        data-testid="mobile-news-quota-unavailable"
      >
        {{ t('news.quota.unavailable') }}
      </span>
      <template v-else-if="status">
        <span
          class="news-mobile-quota-metric"
          data-mobile-news-quota-new
          data-testid="mobile-news-quota-new"
        >
          {{ t('news.quota.newToday', { count: status.newToday, limit: status.ingestLimit }) }}
        </span>
        <span
          class="news-mobile-quota-metric"
          data-mobile-news-quota-dropped
          data-testid="mobile-news-quota-dropped"
          :title="t('news.quota.droppedNote')"
        >
          {{ t('news.quota.dropped', { count: status.droppedToday }) }}
        </span>
      </template>
      <span class="news-mobile-quota-limits">{{ limitsLabel }}</span>
    </div>
    <p
      v-if="folded > 0"
      class="news-mobile-quota-folded"
      data-mobile-news-quota-folded
      data-testid="mobile-news-quota-folded"
    >
      {{ t('news.quota.folded', { count: folded }) }}
      <span v-if="quota?.candidatesCapped">{{ t('news.quota.foldedCapped') }}</span>
    </p>
  </section>
</template>

<script setup lang="ts">
/**
 * 配额状态条（移动）：只读展示今日新增 / 丢弃 / 当前视图折叠数。
 *
 * 折叠与丢弃由共享业务核判定；本组件不重新计算，也不把统计失败写成 0。
 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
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
/* 配额是辅助信息：整体居中成一条窄栏，主行放指标、次行放上限、末行放折叠数 */
.news-mobile-quota {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 4px 0 10px;
  color: var(--news-text-tertiary);
  font-size: 12px;
  text-align: center;
}
.news-mobile-quota-row {
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 4px 10px;
  flex-wrap: wrap;
}
.news-mobile-quota-title {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--news-bg-hover);
  color: var(--news-text-secondary);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  line-height: 1.5;
}
.news-mobile-quota-metric {
  color: var(--news-text-secondary);
  font-variant-numeric: tabular-nums;
}
/* 上限是次级事实，独占第二行，不与主指标抢宽度 */
.news-mobile-quota-limits,
.news-mobile-quota-unavailable {
  flex-basis: 100%;
  color: var(--news-text-tertiary);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.news-mobile-quota-unavailable {
  color: var(--news-warning);
}
.news-mobile-quota-folded {
  margin: 0;
  color: var(--news-text-tertiary);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
</style>
