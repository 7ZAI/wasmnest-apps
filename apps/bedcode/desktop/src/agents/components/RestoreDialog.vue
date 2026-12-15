<script setup lang="ts">
/**
 * Agent 配置一键还原弹窗
 *
 * 展示归档信息、按当前安装判定分组的还原范围与显式跳过原因；用户选择归档后
 * 才出现执行动作。归档含明文 API Key，还原会覆盖现有配置，弹窗常驻安全提示，
 * 不提供「静默一键」路径。
 */
import { computed, inject, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type {
  BackupItemKind,
  RestoreAgentPlan,
  RestoreLastResult,
  RestorePlan,
} from '../types'
import { useModalFocus } from '../composables/useModalFocus'

const props = defineProps<{
  open: boolean
  plan: RestorePlan | null
  last: RestoreLastResult | null
  loading?: boolean
  running?: boolean
  /** 命令失败文案（业务码已解析；原文只进日志） */
  error?: string | null
}>()

const emit = defineEmits<{
  close: []
  pick: []
  run: [archive: string]
}>()

const panelRef = ref<HTMLElement | null>(null)
useModalFocus(
  () => props.open,
  panelRef,
  () => emit('close'),
)

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const agents = computed(() => props.plan?.agents ?? [])
const restorable = computed(() => agents.value.filter((agent) => agent.restorable))
const skipped = computed(() => agents.value.filter((agent) => !agent.restorable))
const unknownAgents = computed(() => props.plan?.unknownAgents ?? [])
const presetCount = computed(() => props.plan?.presetCount ?? 0)
const canRun = computed(
  () => !!props.plan && restorable.value.length > 0 && !props.running && !props.loading,
)


const KIND_LABELS: Record<BackupItemKind, string> = {
  settings: 'hub.backup.kind.settings',
  providers: 'hub.backup.kind.providers',
  mcp: 'hub.backup.kind.mcp',
  skills: 'hub.backup.kind.skills',
  plugins: 'hub.backup.kind.plugins',
}
function kindLabel(kind: BackupItemKind): string {
  return t(KIND_LABELS[kind] ?? kind)
}

const SKIP_LABELS: Record<string, string> = {
  'not-installed': 'hub.restore.skip.notInstalled',
  'unknown-install': 'hub.restore.skip.unknownInstall',
  'missing-files': 'hub.restore.skip.missingFiles',
  'unknown-agent': 'hub.restore.skip.unknownAgent',
}
function skipLabel(reason: string): string {
  return t(SKIP_LABELS[reason] ?? 'hub.restore.skip.unknownInstall')
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatTime(ms: number | null | undefined): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString()
}

function agentMeta(agent: RestoreAgentPlan): string {
  const kinds = agent.kinds.map(kindLabel).join(' / ')
  return t('hub.restore.agentMeta', { kinds, n: agent.fileCount - agent.missingCount })
}

function submit() {
  if (!props.plan || !canRun.value) return
  emit('run', props.plan.archive)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="ah-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="restore-title"
      data-testid="restore-dialog"
      @click.self="emit('close')"
    >
      <div ref="panelRef" class="ah-modal-panel ah-card" tabindex="-1">
        <div class="ah-modal-head">
          <h2 id="restore-title" class="ah-modal-title">{{ t('hub.restore.title') }}</h2>
          <button
            type="button"
            class="ah-modal-close"
            :aria-label="t('hub.restore.close')"
            :title="t('hub.restore.close')"
            data-testid="restore-close"
            @click="emit('close')"
          >
            ✕
          </button>
        </div>

        <div class="ah-modal-body">
          <p class="ah-inst-hint" data-testid="restore-intro">{{ t('hub.restore.intro') }}</p>

          <div v-if="loading" class="ah-inst-hint" data-testid="restore-loading">
            {{ t('hub.restore.loading') }}
          </div>
          <template v-else-if="!plan">
            <div class="ah-inst-hint" data-testid="restore-empty">{{ t('hub.restore.empty') }}</div>
            <div class="ah-backup-location">
              <button
                type="button"
                class="ah-btn ah-btn-primary"
                :disabled="running"
                data-testid="restore-pick"
                @click="emit('pick')"
              >
                {{ t('hub.restore.pick') }}
              </button>
            </div>
          </template>
          <template v-else>
            <div class="ah-backup-field">
              <span class="ah-backup-label">{{ t('hub.restore.file') }}</span>
              <span class="ah-backup-last-path ah-mono" data-testid="restore-archive">
                {{ plan.archive }}
              </span>
              <span class="ah-inst-hint" data-testid="restore-file-meta">
                {{ t('hub.restore.fileMeta', {
                  size: formatBytes(plan.bytes),
                  time: formatTime(plan.createdAt),
                }) }}
              </span>
            </div>

            <div
              v-if="plan.crossPlatform"
              class="ah-banner ah-banner-info"
              data-testid="restore-cross-platform"
            >
              <span class="ah-banner-ic">⚠</span>
              <span class="ah-banner-text">
                {{ t('hub.restore.crossPlatform', { platform: plan.sourcePlatform }) }}
              </span>
            </div>

            <div class="ah-section-title ah-backup-section">{{ t('hub.restore.scope') }}</div>
            <div v-if="restorable.length === 0" class="ah-cli-error" data-testid="restore-none">
              {{ t('hub.restore.noneInstalled') }}
            </div>
            <div v-else class="ah-backup-list" data-testid="restore-scope">
              <div
                v-for="agent in restorable"
                :key="agent.id"
                class="ah-backup-row"
                :data-testid="`restore-agent-${agent.id}`"
              >
                <span class="ah-backup-name">{{ agent.displayName }}</span>
                <span class="ah-backup-kinds">
                  <span class="ah-backup-kind">{{ agentMeta(agent) }}</span>
                </span>
              </div>
            </div>

            <div v-if="skipped.length > 0" class="ah-backup-list" data-testid="restore-skipped">
              <div
                v-for="agent in skipped"
                :key="agent.id"
                class="ah-backup-row"
                :data-testid="`restore-skip-${agent.id}`"
              >
                <span class="ah-backup-name">{{ agent.displayName }}</span>
                <span class="ah-restore-skip">{{ skipLabel(agent.skipReason ?? 'unknown-install') }}</span>
              </div>
            </div>

            <div v-if="unknownAgents.length > 0" class="ah-inst-hint" data-testid="restore-unknown">
              {{ t('hub.restore.unknownAgents', { ids: unknownAgents.join(', ') }) }}
            </div>

            <div v-if="plan.shared.available" class="ah-inst-hint" data-testid="restore-shared">
              {{ t('hub.restore.sharedSkills') }}
            </div>
            <div v-if="presetCount > 0" class="ah-inst-hint" data-testid="restore-presets">
              {{ t('hub.restore.presets', { n: presetCount }) }}
            </div>

            <div class="ah-banner ah-backup-warning" data-testid="restore-warning">
              <span class="ah-banner-ic">⚠</span>
              <span class="ah-banner-text">{{ t('hub.restore.warning') }}</span>
            </div>
          </template>

          <div v-if="last" class="ah-backup-last" data-testid="restore-last">
            <span class="ah-backup-last-title">{{ t('hub.restore.last') }}</span>
            <template v-if="last.ok">
              <span class="ah-backup-last-line">
                {{ t('hub.restore.lastMeta', {
                  agents: last.restoredAgents.length,
                  n: last.itemCount,
                  time: formatTime(last.finishedAt),
                }) }}
              </span>
              <span class="ah-backup-last-path ah-mono">{{ last.archive }}</span>
            </template>
            <template v-else>
              <span class="ah-backup-last-error">
                {{ t('hub.restore.lastFailed') }}
              </span>
              <span v-if="last.error" class="ah-backup-last-error">{{ last.error }}</span>
            </template>
          </div>

          <div v-if="error" class="ah-cli-error" data-testid="restore-error">{{ error }}</div>
        </div>

        <div class="ah-modal-foot">
          <button type="button" class="ah-btn ah-btn-ghost" data-testid="restore-cancel" @click="emit('close')">
            {{ t('hub.restore.close') }}
          </button>
          <button
            v-if="plan"
            type="button"
            class="ah-btn ah-btn-ghost"
            :disabled="running || loading"
            data-testid="restore-repick"
            @click="emit('pick')"
          >
            {{ t('hub.restore.repick') }}
          </button>
          <button
            type="button"
            class="ah-btn ah-btn-primary"
            :disabled="!canRun"
            data-testid="restore-start"
            @click="submit"
          >
            {{ running ? t('hub.restore.running') : t('hub.restore.start') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>