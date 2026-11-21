<template>
  <p
    v-if="text"
    class="news-mobile-quota-truncated"
    role="status"
    data-mobile-news-quota-truncated
    data-testid="mobile-news-quota-truncated"
  >
    {{ text }}
  </p>
</template>

<script setup lang="ts">
/**
 * 配额截断提示（移动）：候选触到取数上限时的独立可见提示。
 *
 * 与折叠提示解耦——收藏视图不渲染配额条，`hiddenTotal === 0` 时也没有折叠提示，
 * 但两种情况都必须让用户知道「只看到了最近一部分」。
 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import type { FeedView, QuotaReport } from '../types'

const props = defineProps<{
  view: FeedView
  quota: QuotaReport | null
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string) => context.i18n.t(key)

const text = computed(() => {
  if (!props.quota?.candidatesCapped) return ''
  if (props.view === 'saved') return t('news.quota.savedCapped')
  if (props.quota.hiddenTotal > 0) return ''
  return t('news.quota.truncated')
})
</script>

<style scoped>
.news-mobile-quota-truncated {
  margin: 0 0 var(--news-space-2);
  color: var(--news-text-tertiary);
  font-size: 11.5px;
  text-align: center;
}
</style>
