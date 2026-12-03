<script setup lang="ts">
/**
 * 列表分页器：上一页 / 页码 / 下一页 + 范围摘要。
 * 页码越界时钳回有效区间（条目减少后不依赖调用方复位）。
 */
import { computed } from 'vue'
const props = defineProps<{
  page: number
  pageCount: number
  summary: string
  labelPrev: string
  labelNext: string
  label: string
  testId?: string
}>()

const emit = defineEmits<{ (e: 'change', page: number): void }>()

/** 页码钳制在 1..pageCount */
const safePage = computed(() =>
  Math.min(Math.max(1, props.page), Math.max(1, props.pageCount)),
)

function go(delta: number) {
  const next = safePage.value + delta
  if (next < 1 || next > props.pageCount) return
  emit('change', next)
}
</script>

<template>
  <div class="ah-pager" :data-testid="testId">
    <button
      type="button"
      class="ah-pager-btn"
      :disabled="safePage <= 1"
      :data-testid="`${testId}-prev`"
      :title="labelPrev"
      @click="go(-1)"
    >
      {{ labelPrev }}
    </button>
    <span class="ah-pager-page" :data-testid="`${testId}-page`">
      {{ safePage }} / {{ pageCount }}
    </span>
    <button
      type="button"
      class="ah-pager-btn"
      :disabled="safePage >= pageCount"
      :data-testid="`${testId}-next`"
      :title="labelNext"
      @click="go(1)"
    >
      {{ labelNext }}
    </button>
    <span class="ah-pager-summary">{{ summary }}</span>
  </div>
</template>

<style scoped>
.ah-pager {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ah-pager-btn {
  border: 1px solid var(--border-input, #d1d5db);
  border-radius: var(--radius-btn, 8px);
  background: var(--bg-input, #fff);
  color: inherit;
  padding: 2px 10px;
  font-size: 12px;
  cursor: pointer;
}
.ah-pager-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ah-pager-page {
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  white-space: nowrap;
}
.ah-pager-summary {
  font-size: 12px;
  opacity: 0.7;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
