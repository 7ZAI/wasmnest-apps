<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { OrchestrationsApi } from '@/composables/orchestration/useOrchestrations'
import type { NodeView } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'

const props = defineProps<{ id: string; nodes: NodeView[]; api: OrchestrationsApi }>()
const t = useAppI18n()

interface CheckpointRow {
  nodeKey: string
  attempt: number
  ref: string
}

const rows = ref<CheckpointRow[]>([])
const error = ref<string | null>(null)
const busy = ref(false)
const diff = ref<{ nodeKey: string; stat: string; files: string[]; error?: string } | null>(null)
const pendingRollback = ref<CheckpointRow | null>(null)

const refs = () =>
  props.nodes.filter((node) => node.checkpointRef).map((node) => ({
    nodeKey: node.key,
    attempt: node.attempt,
    ref: node.checkpointRef as string,
  }))

async function load() {
  busy.value = true
  try {
    const loaded = await props.api.checkpointList(props.id)
    rows.value = loaded.checkpoints
    error.value = null
  } catch (cause) {
    // checkpoint 默认关：后端返回 checkpoint-disabled，前端如实展示。
    rows.value = refs()
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    busy.value = false
  }
}

async function showDiff(row: CheckpointRow) {
  try {
    const result = await props.api.checkpointDiff(props.id, row.nodeKey, row.attempt)
    diff.value = { nodeKey: row.nodeKey, ...result }
  } catch (cause) {
    diff.value = {
      nodeKey: row.nodeKey,
      stat: '',
      files: [],
      error: cause instanceof Error ? cause.message : String(cause),
    }
  }
}

function askRollback(row: CheckpointRow) {
  pendingRollback.value = row
}

async function confirmRollback() {
  const row = pendingRollback.value
  if (!row) return
  try {
    await props.api.checkpointRollback(props.id, row.nodeKey, row.attempt)
    pendingRollback.value = null
    await load()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
    pendingRollback.value = null
  }
}

onMounted(() => void load())
</script>

<template>
  <section
    class="rounded-card border border-[var(--border)] bg-[var(--bg-card)] p-3"
    data-testid="orchestration-checkpoint"
  >
    <div class="flex flex-wrap items-center gap-2">
      <h3 class="wb-section-title !mb-0">{{ t('orchestration.checkpoint.title') }}</h3>
      <span class="wb-mono ml-auto text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]">
        {{ rows.length }}
      </span>
    </div>
    <p
      v-if="error"
      class="mt-1.5 text-[calc(10.5px*var(--ui-scale))] text-[var(--color-warning-ink)]"
      data-testid="orchestration-checkpoint-error"
    >
      {{ error }}
    </p>
    <p
      v-if="!error && rows.length === 0"
      class="mt-1.5 text-[calc(10.5px*var(--ui-scale))] text-[var(--text-tertiary)]"
    >
      {{ t('orchestration.checkpoint.empty') }}
    </p>
    <ul v-else class="mt-2 space-y-1.5">
      <li
        v-for="row in rows"
        :key="`${row.nodeKey}:${row.attempt}`"
        class="flex flex-wrap items-center gap-2 text-[calc(10.5px*var(--ui-scale))]"
        :data-node-key="row.nodeKey"
      >
        <span class="wb-mono rounded-tag border border-[var(--border)] px-1.5 py-0.5">
          {{ row.nodeKey }} · {{ row.attempt }}
        </span>
        <span class="wb-mono min-w-0 flex-1 truncate text-[var(--text-tertiary)]" :title="row.ref">
          {{ row.ref }}
        </span>
        <button
          type="button"
          class="wb-btn-ghost"
          :disabled="busy"
          data-testid="orchestration-checkpoint-diff"
          @click="showDiff(row)"
        >
          {{ t('orchestration.checkpoint.diff') }}
        </button>
        <button
          type="button"
          class="wb-btn-ghost"
          :disabled="busy"
          data-testid="orchestration-checkpoint-rollback"
          @click="askRollback(row)"
        >
          {{ t('orchestration.checkpoint.rollback') }}
        </button>
      </li>
    </ul>

    <div
      v-if="diff"
      class="mt-2 rounded-btn border border-[var(--border)] bg-[var(--bg-page)] p-2.5 text-[calc(10px*var(--ui-scale))]"
    >
      <p class="text-[var(--text-secondary)]">{{ diff.nodeKey }}</p>
      <p v-if="diff.error" class="mt-1 text-[var(--color-warning-ink)]">{{ diff.error }}</p>
      <pre v-else class="wb-mono mt-1 overflow-x-auto whitespace-pre-wrap">{{
        diff.stat || diff.files.join('\n')
      }}</pre>
    </div>

    <div
      v-if="pendingRollback"
      class="mt-2 rounded-btn border border-[var(--border)] bg-[var(--bg-page)] p-2.5"
      data-testid="orchestration-checkpoint-rollback-confirm"
    >
      <p class="text-[calc(10.5px*var(--ui-scale))] text-[var(--text-secondary)]">
        {{
          t('orchestration.checkpoint.rollbackConfirm', {
            node: pendingRollback.nodeKey,
            attempt: pendingRollback.attempt,
          })
        }}
      </p>
      <div class="mt-2 flex gap-2">
        <button type="button" class="wb-btn-ghost" @click="confirmRollback">
          {{ t('orchestration.checkpoint.confirmYes') }}
        </button>
        <button type="button" class="wb-btn-ghost" @click="pendingRollback = null">
          {{ t('orchestration.checkpoint.confirmCancel') }}
        </button>
      </div>
    </div>
  </section>
</template>