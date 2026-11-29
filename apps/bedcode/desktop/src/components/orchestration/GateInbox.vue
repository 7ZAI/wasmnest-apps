<script setup lang="ts">
import { computed } from 'vue'
import GateCard from './GateCard.vue'
import type { GateView } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'

const props = defineProps<{ gates: GateView[]; busy?: boolean }>()
const emit = defineEmits<{ answer: [gate: GateView, option: string, text: string] }>()
const t = useAppI18n()

const pending = computed(() =>
  props.gates.filter((gate) => gate.status === 'open' || gate.status === 'expired'),
)
</script>

<template>
  <section data-testid="orchestration-gate-inbox">
    <div class="mb-2 flex items-center gap-2">
      <h3 class="wb-section-title !mb-0">{{ t('orchestration.gate.inbox') }}</h3>
      <span
        class="wb-mono rounded-full border border-[var(--border)] bg-[var(--bg-page)] px-2 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
        data-testid="orchestration-gate-inbox-count"
        >{{ pending.length }}</span
      >
    </div>
    <p
      v-if="pending.length === 0"
      class="rounded-card border border-dashed border-[var(--border)] bg-[var(--bg-card)] p-4 text-center text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
    >
      {{ t('orchestration.gate.empty') }}
    </p>
    <div v-else class="space-y-2">
      <GateCard
        v-for="gate in pending"
        :key="gate.gateId"
        :gate="gate"
        :busy="busy"
        @answer="(option, text) => emit('answer', gate, option, text)"
      />
    </div>
  </section>
</template>