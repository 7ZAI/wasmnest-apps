<script setup lang="ts">
/**
 * Agent 配置一键备份弹窗
 *
 * 展示 guest 派生的备份范围（按 agent 汇总设置 / 供应商 / MCP / Skills / 插件），
 * 允许改选保存目录；确认后由父层执行同步备份命令。备份包含明文 API Key，
 * 弹窗常驻安全提示，不提供「静默一键」路径。
 */
import { computed, inject, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { BackupItemKind, BackupPlan } from '../types'
import { useModalFocus } from '../composables/useModalFocus'

const props = defineProps<{
  open: boolean
  plan: BackupPlan | null
  loading?: boolean
  running?: boolean
  /** 命令失败文案（业务码已解析；原文只进日志） */
  error?: string | null
}>()

const emit = defineEmits<{
  close: []
  pick: []
  run: [dir: string]
}>()

const panelRef = ref<HTMLElement | null>(null)
useModalFocus(
  () => props.open,
  panelRef,
  () => emit('close'),
)

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

/** 保存目录（plan 到达后回填默认值；用户改选覆盖） */
const dir = ref('')
watch(
  () => props.open,
  (open) => {
    if (open) dir.value = props.plan?.defaultDir ?? dir.value
  },
  { immediate: true },
)
watch(
  () => props.plan?.defaultDir,
  (value) => {
    if (props.open && value) dir.value = value
  },
  { immediate: true },
)

/** 只展示本机确有配置的 agent；空态给出可操作说明 */
const agents = computed(() => (props.plan?.agents ?? []).filter((a) => a.available))
const itemCount = computed(() => {
  const agentPaths = agents.value.reduce((n, a) => n + a.paths.length, 0)
  return agentPaths + (props.plan?.shared?.available ? props.plan.shared.paths.length : 0)
})
const presetCount = computed(() => props.plan?.presetCount ?? 0)
const last = computed(() => props.plan?.last ?? null)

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

function submit() {
  if (!dir.value || props.running || props.loading) return
  emit('run', dir.value)
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="ah-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="backup-title"
      data-testid="backup-dialog"
      @click.self="emit('close')"
    >
      <div ref="panelRef" class="ah-modal-panel ah-card" tabindex="-1">
        <div class="ah-modal-head">
          <h2 id="backup-title" class="ah-modal-title">{{ t('hub.backup.title') }}</h2>
          <button
            type="button"
            class="ah-modal-close"
            :aria-label="t('hub.backup.close')"
            :title="t('hub.backup.close')"
            data-testid="backup-close"
            @click="emit('close')"
          >
            ✕
          </button>
        </div>

        <div class="ah-modal-body">
          <p class="ah-inst-hint" data-testid="backup-intro">{{ t('hub.backup.intro') }}</p>

          <div v-if="loading" class="ah-inst-hint" data-testid="backup-loading">
            {{ t('hub.backup.loading') }}
          </div>
          <div v-else-if="itemCount === 0" class="ah-cli-error" data-testid="backup-empty">
            {{ t('hub.backup.empty') }}
          </div>
          <template v-else>
            <div class="ah-section-title ah-backup-section">{{ t('hub.backup.scope') }}</div>
            <div class="ah-backup-list" data-testid="backup-scope">
              <div
                v-for="agent in agents"
                :key="agent.id"
                class="ah-backup-row"
                :data-testid="`backup-agent-${agent.id}`"
              >
                <span class="ah-backup-name">{{ agent.displayName }}</span>
                <span class="ah-backup-kinds">
                  <span v-for="kind in agent.kinds" :key="kind" class="ah-backup-kind">
                    {{ kindLabel(kind) }}
                  </span>
                </span>
              </div>
              <div v-if="plan?.shared?.available" class="ah-backup-row" data-testid="backup-shared">
                <span class="ah-backup-name">{{ t('hub.backup.sharedSkills') }}</span>
                <span class="ah-backup-kinds">
                  <span v-for="kind in plan.shared.kinds" :key="kind" class="ah-backup-kind">
                    {{ kindLabel(kind) }}
                  </span>
                </span>
              </div>
            </div>

            <div v-if="presetCount > 0" class="ah-inst-hint" data-testid="backup-presets">
              {{ t('hub.backup.presets', { n: presetCount }) }}
            </div>

            <div class="ah-backup-field">
              <span class="ah-backup-label">{{ t('hub.backup.location') }}</span>
              <div class="ah-backup-location">
                <input
                  class="ah-input ah-mono"
                  :value="dir"
                  readonly
                  :aria-label="t('hub.backup.location')"
                  data-testid="backup-dir"
                />
                <button
                  type="button"
                  class="ah-btn ah-btn-ghost ah-btn-sm"
                  :disabled="running"
                  data-testid="backup-pick"
                  @click="emit('pick')"
                >
                  {{ t('hub.backup.pick') }}
                </button>
              </div>
            </div>

            <div class="ah-banner ah-backup-warning" data-testid="backup-warning">
              <span class="ah-banner-ic">⚠</span>
              <span class="ah-banner-text">{{ t('hub.backup.warning') }}</span>
            </div>

            <div v-if="last" class="ah-backup-last" data-testid="backup-last">
              <span class="ah-backup-last-title">{{ t('hub.backup.last') }}</span>
              <template v-if="last.ok">
                <span class="ah-backup-last-line">
                  {{ t('hub.backup.lastMeta', {
                    size: formatBytes(last.bytes),
                    time: formatTime(last.finishedAt),
                  }) }}
                </span>
                <span class="ah-backup-last-path ah-mono">{{ last.path }}</span>
              </template>
              <template v-else>
                <span class="ah-backup-last-error">
                  {{ t('hub.backup.lastFailed') }}
                </span>
                <span v-if="last.error" class="ah-backup-last-error">{{ last.error }}</span>
              </template>
            </div>
          </template>

          <div v-if="error" class="ah-cli-error" data-testid="backup-error">{{ error }}</div>
        </div>

        <div class="ah-modal-foot">
          <button type="button" class="ah-btn ah-btn-ghost" data-testid="backup-cancel" @click="emit('close')">
            {{ t('hub.backup.close') }}
          </button>
          <button
            type="button"
            class="ah-btn ah-btn-primary"
            :disabled="running || loading || !dir || itemCount === 0"
            data-testid="backup-start"
            @click="submit"
          >
            {{ running ? t('hub.backup.running') : t('hub.backup.start') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>