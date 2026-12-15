<script setup lang="ts">
/**
 * structured run（ACP）的主面：只读事实 + 诊断日志，不挂终端。
 *
 * P1 不提供对话面板或审批面板，也不把 sidecar 日志当状态源。日志收在
 * `<details>` 里，默认不抢占主内容；刷新只重取诊断摘要，不轮询、不写状态。
 */
import { inject, onMounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { RunView } from '@/composables/useProjects'
import { useAcp, type AcpDiagnostics } from '@/composables/useAcp'
import { resolvePluginErrorText } from '@/utils/pluginError'

const props = defineProps<{ run: RunView }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
const api = useAcp(context)

const diagnostics = ref<AcpDiagnostics | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)
let requestSeq = 0

async function load(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = null
  try {
    const result = await api.diagnostics(props.run.id)
    if (seq === requestSeq) diagnostics.value = result
  } catch (error) {
    if (seq !== requestSeq) return
    console.error('[structured-run] diagnostics failed', error)
    loadError.value = resolvePluginErrorText(
      context,
      error,
      'project.structured.diagnosticsFailed',
    )
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

onMounted(load)
watch(
  () => props.run.id,
  () => {
    diagnostics.value = null
    void load()
  },
)
</script>

<template>
  <section
    class="flex-1 min-h-0 overflow-auto px-5 py-4"
    data-testid="structured-run-panel"
  >
    <div class="max-w-3xl">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
            {{ t('project.structured.eyebrow') }}
          </p>
          <h2
            class="mt-1 truncate text-[calc(15px*var(--ui-scale))] font-medium text-[var(--text-primary)]"
            :title="run.title || run.name"
            data-testid="structured-run-title"
          >
            {{ run.title || run.name }}
          </h2>
        </div>
        <button
          type="button"
          class="wb-btn-ghost shrink-0"
          :disabled="loading"
          data-testid="structured-run-refresh"
          @click="load"
        >
          {{ loading ? t('project.structured.refreshing') : t('project.structured.refresh') }}
        </button>
      </div>

      <dl class="mt-4 grid gap-x-6 gap-y-3 sm:grid-cols-2">
        <div>
          <dt class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
            {{ t('project.structured.adapter') }}
          </dt>
          <dd class="mt-0.5 wb-mono text-[calc(12px*var(--ui-scale))] text-[var(--text-primary)]">
            {{ run.adapterName || t('project.structured.unknown') }}
          </dd>
        </div>
        <div>
          <dt class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
            {{ t('project.structured.adapterVersion') }}
          </dt>
          <dd class="mt-0.5 wb-mono text-[calc(12px*var(--ui-scale))] text-[var(--text-primary)]">
            {{ run.adapterVersion || t('project.structured.unknown') }}
          </dd>
        </div>
        <div>
          <dt class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
            {{ t('project.structured.agentSession') }}
          </dt>
          <dd
            class="mt-0.5 wb-mono text-[calc(12px*var(--ui-scale))] text-[var(--text-secondary)] break-all"
          >
            {{ run.agentSessionId || t('project.structured.notEstablished') }}
          </dd>
        </div>
        <div>
          <dt class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
            {{ t('project.structured.sidecar') }}
          </dt>
          <dd
            class="mt-0.5 wb-mono text-[calc(12px*var(--ui-scale))] text-[var(--text-secondary)] break-all"
          >
            {{ diagnostics?.sidecarRunId || t('project.structured.released') }}
          </dd>
        </div>
      </dl>

      <div
        v-if="run.failureCode || run.failureSummary"
        class="mt-4 rounded-[8px] border border-[color-mix(in_srgb,var(--color-danger)_35%,transparent)] px-3 py-2"
        data-testid="structured-run-failure"
      >
        <p class="text-[calc(12px*var(--ui-scale))] font-medium text-[var(--color-danger)]">
          {{ t('project.structured.failureTitle') }}
        </p>
        <p class="mt-1 wb-mono text-[calc(11px*var(--ui-scale))] text-[var(--text-secondary)] break-all">
          {{ run.failureCode || t('project.structured.unknown') }}
        </p>
        <p
          v-if="run.failureSummary"
          class="mt-1 text-[calc(11px*var(--ui-scale))] text-[var(--text-secondary)] leading-relaxed"
        >
          {{ run.failureSummary }}
        </p>
      </div>

      <p
        v-if="loadError"
        class="mt-4 text-[calc(11px*var(--ui-scale))] text-[var(--color-danger)]"
        role="alert"
        data-testid="structured-run-error"
      >
        {{ loadError }}
      </p>

      <details
        class="mt-5 rounded-[8px] border border-[var(--border)] bg-[var(--bg-card)]"
        data-testid="structured-run-diagnostics"
      >
        <summary
          class="cursor-pointer px-3 py-2 text-[calc(12px*var(--ui-scale))] text-[var(--text-primary)]"
        >
          {{ t('project.structured.diagnostics') }}
        </summary>
        <div class="border-t border-[var(--border)] px-3 py-2">
          <p
            v-if="diagnostics?.logPath"
            class="wb-mono text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)] break-all"
            data-testid="structured-run-log-path"
          >
            {{ diagnostics.logPath }}
          </p>
          <pre
            class="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-[6px] bg-[var(--bg-page)] p-2 wb-mono text-[calc(10px*var(--ui-scale))] text-[var(--text-secondary)]"
            data-testid="structured-run-log"
          >{{ diagnostics?.logTail || t('project.structured.emptyLog') }}</pre>
        </div>
      </details>

      <p class="mt-4 text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)] leading-relaxed">
        {{ t('project.structured.constraintNote') }}
      </p>
    </div>
  </section>
</template>