<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GateView } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'

const props = defineProps<{ gate: GateView; busy?: boolean }>()
const emit = defineEmits<{ answer: [option: string, text: string] }>()
const t = useAppI18n()
const text = ref('')

interface Option {
  value: string
  label: string
}

const options = computed<Option[]>(() => {
  const raw = props.gate.questions
  if (!Array.isArray(raw)) return []
  const collected: Option[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const entries = (item as Record<string, unknown>).options
    if (!Array.isArray(entries)) continue
    for (const [index, entry] of entries.entries()) {
      if (typeof entry === 'string') {
        collected.push({ value: entry, label: entry })
        continue
      }
      if (!entry || typeof entry !== 'object') continue
      const record = entry as Record<string, unknown>
      const value = String(record.value ?? record.id ?? record.label ?? index)
      const label = String(record.label ?? record.title ?? value)
      collected.push({ value, label })
    }
  }
  return collected
})

const statusTone = computed(() => {
  if (props.gate.status === 'expired') return 'text-[var(--color-danger-ink)]'
  if (props.gate.replyState === 'failed') return 'text-[var(--color-danger-ink)]'
  if (props.gate.replyState === 'unconfirmed') return 'text-[var(--color-warn-ink)]'
  return 'text-[var(--text-tertiary)]'
})

function answer(option: string): void {
  if (props.busy) return
  emit('answer', option, text.value.trim())
}
</script>

<template>
  <section
    class="rounded-card border border-[var(--border)] bg-[var(--bg-card)] p-3"
    data-testid="orchestration-gate-card"
    :data-gate-id="gate.gateId"
  >
    <header class="flex flex-wrap items-center gap-2">
      <span
        class="wb-mono rounded-tag border border-[var(--border)] bg-[var(--bg-page)] px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
        >{{ gate.nodeKey }} · {{ gate.attempt }}</span
      >
      <span class="text-[calc(11px*var(--ui-scale))] font-medium text-[var(--text-primary)]">
        {{ t(`orchestration.gate.kind.${gate.kind}`) }}
      </span>
      <span
        class="wb-mono ml-auto text-[calc(10px*var(--ui-scale))]"
        :class="statusTone"
        >{{ t(`orchestration.gate.status.${gate.status}`) }}</span
      >
    </header>

    <p
      v-if="gate.questionsSummary"
      class="mt-1.5 text-[calc(11px*var(--ui-scale))] leading-relaxed text-[var(--text-secondary)]"
      :title="gate.questionsSummary"
    >
      {{ gate.questionsSummary }}
    </p>
    <p
      v-if="gate.replyState === 'unconfirmed' || gate.replyState === 'failed'"
      class="mt-1 text-[calc(10px*var(--ui-scale))]"
      :class="statusTone"
    >
      {{ t(`orchestration.gate.reply.${gate.replyState}`) }}
    </p>

    <div v-if="options.length" class="mt-2 flex flex-wrap items-center gap-2">
      <button
        v-for="(option, index) in options"
        :key="option.value"
        type="button"
        class="wb-btn-ghost"
        :disabled="busy"
        :data-testid="`orchestration-gate-option-${index}`"
        @click="answer(option.value)"
      >
        {{ option.label }}
      </button>
    </div>

    <div class="mt-2 flex items-center gap-2">
      <input
        v-model="text"
        type="text"
        class="min-w-0 flex-1 rounded-btn border border-[var(--border)] bg-[var(--bg-page)] px-2 py-1 text-[calc(11px*var(--ui-scale))] text-[var(--text-primary)] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        :aria-label="t('orchestration.gate.customAnswer')"
        :placeholder="t('orchestration.gate.customAnswer')"
        :disabled="busy"
      />
      <button
        type="button"
        class="wb-btn-ghost"
        :disabled="busy || !text.trim()"
        data-testid="orchestration-gate-answer"
        @click="answer(text.trim())"
      >
        {{ t('orchestration.gate.submit') }}
      </button>
    </div>
  </section>
</template>