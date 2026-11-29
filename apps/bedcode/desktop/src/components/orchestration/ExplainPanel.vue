<script setup lang="ts">
import { computed } from 'vue'
import type { ExplainView } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'

const props = defineProps<{ explain: ExplainView; nodeKey: string }>()
const t = useAppI18n()

const nextDue = computed(() =>
  props.explain.nextDueAt === null ? null : new Date(props.explain.nextDueAt).toLocaleString(),
)
const transition = computed(() => props.explain.lastTransition)
</script>

<template>
  <section
    class="rounded-card border border-[var(--border)] bg-[var(--bg-page)] p-2.5 text-[calc(10.5px*var(--ui-scale))]"
    data-testid="orchestration-explain"
    :data-node-key="nodeKey"
  >
    <dl class="grid gap-x-4 gap-y-1 md:grid-cols-2">
      <div class="flex min-w-0 gap-1.5">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.statusSource') }}
        </dt>
        <dd class="wb-mono min-w-0 truncate text-[var(--text-secondary)]">
          {{ explain.statusSource }}
        </dd>
      </div>
      <div class="flex min-w-0 gap-1.5">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.nextDue') }}
        </dt>
        <dd class="wb-mono min-w-0 truncate text-[var(--text-secondary)]">
          {{ nextDue ?? t('orchestration.explain.none') }}
        </dd>
      </div>
      <div class="flex min-w-0 gap-1.5">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.waitingOn') }}
        </dt>
        <dd class="min-w-0 truncate text-[var(--text-secondary)]">
          {{
            explain.waitingOn
              ? `${t(`orchestration.wait.${explain.waitingOn.kind}`)} · ${explain.waitingOn.detail}`
              : t('orchestration.explain.none')
          }}
        </dd>
      </div>
      <div class="flex min-w-0 gap-1.5">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.lastTransition') }}
        </dt>
        <dd class="min-w-0 truncate text-[var(--text-secondary)]">
          {{
            transition
              ? `${transition.kind}${transition.to ? ` → ${transition.to}` : ''}`
              : t('orchestration.explain.none')
          }}
        </dd>
      </div>
      <div class="flex min-w-0 gap-1.5 md:col-span-2">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.capabilities') }}
        </dt>
        <dd class="wb-mono min-w-0 truncate text-[var(--text-secondary)]">
          {{
            explain.capabilities.length
              ? explain.capabilities.join(', ')
              : t('orchestration.explain.none')
          }}
        </dd>
      </div>
      <div v-if="explain.decision" class="flex min-w-0 gap-1.5 md:col-span-2">
        <dt class="shrink-0 text-[var(--text-tertiary)]">
          {{ t('orchestration.explain.decision') }}
        </dt>
        <dd class="wb-mono min-w-0 truncate text-[var(--text-secondary)]">
          {{ explain.decision.action }} · {{ explain.decision.reason }} ·
          {{ explain.decision.at }}
        </dd>
      </div>
    </dl>
  </section>
</template>