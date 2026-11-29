<script setup lang="ts">
import { computed } from 'vue'
import type { BudgetView } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'

const props = defineProps<{ budget: BudgetView }>()
const t = useAppI18n()

interface DimensionRow {
  key: string
  label: string
  used: number
  limit: number
  percent: number
  unit: string
}

const rows = computed<DimensionRow[]>(() =>
  Object.entries(props.budget.dimensions ?? {}).map(([key, dimension]) => ({
    key,
    label: t(`orchestration.budget.dimension.${key}`),
    used: dimension.used,
    limit: dimension.limit,
    unit: t(`orchestration.budget.unit.${dimension.unit}`),
    percent:
      dimension.limit > 0
        ? Math.min(100, Math.round((dimension.used / dimension.limit) * 100))
        : 0,
  })),
)
</script>

<template>
  <section
    class="rounded-card border border-[var(--border)] bg-[var(--bg-card)] p-3"
    data-testid="orchestration-budget"
  >
    <h3 class="wb-section-title !mb-2">{{ t('orchestration.budget.title') }}</h3>
    <div class="grid gap-2 md:grid-cols-2">
      <div
        v-for="row in rows"
        :key="row.key"
        data-testid="orchestration-budget-dimension"
        :data-dimension="row.key"
      >
        <div class="flex items-center justify-between text-[calc(10px*var(--ui-scale))]">
          <span class="text-[var(--text-secondary)]">{{ row.label }}</span>
          <span class="wb-mono text-[var(--text-tertiary)]"
            >{{ row.used }} / {{ row.limit }} {{ row.unit }}</span
          >
        </div>
        <div
          class="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--bg-page)]"
          role="progressbar"
          :aria-label="row.label"
          :aria-valuenow="row.used"
          :aria-valuemin="0"
          :aria-valuemax="row.limit"
        >
          <span
            class="block h-full rounded-full"
            :class="row.percent >= 100 ? 'bg-[var(--color-danger)]' : 'bg-[var(--color-primary)]'"
            :style="{ width: `${row.percent}%` }"
          ></span>
        </div>
      </div>
    </div>
  </section>
</template>