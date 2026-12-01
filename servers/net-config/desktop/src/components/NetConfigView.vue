<script setup lang="ts">
/**
 * 网络配置中心主界面（桌面服务型 wasm）
 *
 * 承载原 BedCode「中转服务器」卡片的全部内容（部署文本、地址导入、指纹展示、
 * 连通性出路），并新增业务 WAN 注册表。所有写操作只走本插件命令面
 * （`net-config.relay.*` / `net-config.wan-policy.*`）——本页是配置的唯一写入口。
 *
 * 边界：本页不拨号、不代任何业务 `expose` / `connect`；业务仍按自己的权限与时机
 * 调宿主隧道原语。
 *
 * 失败语义（fail-visible）：
 * - 中心命令失败 / 存储损坏 → 显性错误横幅，**不**降级成「未配置」；
 * - 导入非法 / 保存失败 → 明确原因，不显示「已保存」假象；
 * - 连通性探测在宿主未装配时按钮禁用 + 服务器侧自检出路，不伪造可用。
 */
import { computed, inject, nextTick, onBeforeUnmount, onMounted, onScopeDispose, ref, watch } from 'vue'
import type { NetConfigContext } from '@/appContext'
import { useRelayConfig } from '@/composables/useRelayConfig'
import { useRelayProbe } from '@/composables/useRelayProbe'
import { effectiveAllowWan, useWanPolicy } from '@/composables/useWanPolicy'
import {
  RELAY_DEFAULT_PORT,
  RELAY_DEFAULT_VERSION,
  buildRelayDeployText,
  type RelayDeployMode,
} from '@/relay/relayDeploy'
import { parseRelayImport, type RelayImportErrorKey } from '@/relay/relayImport'
import { registerAppBack } from '@/backRequest'
import WanPolicyCard from './WanPolicyCard.vue'

const context = inject<NetConfigContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>): string => context.i18n.t(key, params)

const relay = useRelayConfig(context)
const wan = useWanPolicy(context)
const probe = useRelayProbe(context)

/** 探测失败且原因是「宿主没装这个原语」时才提示出路（其余失败有各自的文案） */
const probeUnsupported = computed(() => probe.failure.value?.code === 'tunnel-unavailable')

const probeRtt = computed(() => {
  const report = probe.report.value
  if (!report) return ''
  return report.rttMs === null ? t('relay.probe.resultRttUnknown') : `${report.rttMs} ms`
})

async function runProbe(): Promise<void> {
  await probe.run()
}

const wanError = ref<string | null>(null)
const wanCard = ref<{ focusClearButton: () => void } | null>(null)
const orphanClearedCount = ref(0)
const clearOrphansOpen = ref(false)
const clearOrphansCancelBtn = ref<HTMLButtonElement | null>(null)

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// ==================== 部署文本 ====================

const advertise = ref('')
const port = ref<number | null>(RELAY_DEFAULT_PORT)
const version = ref(RELAY_DEFAULT_VERSION)
const mode = ref<RelayDeployMode>('compose')
const copyState = ref<'idle' | 'ok' | 'failed'>('idle')
const downloadFailed = ref(false)

const deployModes: Array<{ value: RelayDeployMode; labelKey: string }> = [
  { value: 'compose', labelKey: 'relay.deploy.mode.compose' },
  { value: 'docker', labelKey: 'relay.deploy.mode.docker' },
  { value: 'systemd', labelKey: 'relay.deploy.mode.systemd' },
]

/** 没填对外域名时不出文本也不报错（先给空态提示） */
const deployResult = computed(() => {
  if (!advertise.value.trim()) return null
  return buildRelayDeployText(mode.value, {
    advertise: advertise.value,
    port: port.value ?? 0,
    version: version.value,
  })
})

const deployText = computed(() => (deployResult.value?.ok ? deployResult.value.text : ''))
const deployError = computed(() =>
  deployResult.value && !deployResult.value.ok ? deployResult.value.errorKey : null,
)

/** 服务器侧自检命令（探测能力未装配时的可操作出路） */
const doctorCommand = ['wasmnest-relay doctor --config /data/config.toml', 'wasmnest-relay print-addrs --config /data/config.toml --json'].join(
  '\n',
)

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 继续走失败提示（不静默说「已复制」）
  }
  return false
}

async function copyDeploy(): Promise<void> {
  if (!deployText.value) return
  copyState.value = (await copyText(deployText.value)) ? 'ok' : 'failed'
}

function downloadCompose(): void {
  downloadFailed.value = false
  if (!deployText.value) return
  if (typeof URL.createObjectURL !== 'function') {
    downloadFailed.value = true
    return
  }
  const blob = new Blob([deployText.value], { type: 'application/yaml' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'docker-compose.yml'
  anchor.click()
  URL.revokeObjectURL(url)
}

// ==================== 导入 / 移除 ====================

const importText = ref('')
const importError = ref<{
  key: RelayImportErrorKey | 'relay.import.saveFailed' | 'relay.import.clearFailed'
  detail?: string
} | null>(null)
const importOk = ref(false)
const clearOk = ref(false)

async function submitImport(): Promise<void> {
  if (relay.busy.value) return
  importError.value = null
  importOk.value = false
  clearOk.value = false
  const result = await parseRelayImport(importText.value)
  if (!result.ok) {
    importError.value = { key: result.errorKey, detail: result.detail }
    return
  }
  try {
    await relay.save(result.value)
  } catch {
    importError.value = { key: 'relay.import.saveFailed' }
    return
  }
  importText.value = ''
  importOk.value = true
  // 地址变了：上一轮探测结论不再指代当前配置
  probe.reset()
}

async function removeConfig(): Promise<void> {
  if (relay.busy.value) return
  importOk.value = false
  clearOk.value = false
  importError.value = null
  try {
    await relay.clear()
    clearOk.value = true
    probe.reset()
  } catch {
    importError.value = { key: 'relay.import.clearFailed' }
  }
}

/** 移除是不可逆写操作：先二次确认，取消或 Escape 一律不调用清除命令 */
const confirmRemoveOpen = ref(false)
const removeTrigger = ref<HTMLButtonElement | null>(null)
const removeCancelBtn = ref<HTMLButtonElement | null>(null)
const removeDialogEl = ref<HTMLElement | null>(null)
const clearOrphansDialogEl = ref<HTMLElement | null>(null)

function openRemoveConfirm(): void {
  if (relay.busy.value) return
  confirmRemoveOpen.value = true
  // 破坏性确认的初始焦点落在安全动作上，避免误触回车直接删除
  void nextTick(() => removeCancelBtn.value?.focus())
}

function closeRemoveConfirm(): void {
  confirmRemoveOpen.value = false
  void nextTick(() => removeTrigger.value?.focus())
}

async function confirmRemove(): Promise<void> {
  closeRemoveConfirm()
  await removeConfig()
}

/** 面板内可聚焦控件（禁用项跳过） */
function dialogFocusables(panel: HTMLElement | null): HTMLElement[] {
  if (!panel) return []
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  )
}

/** Tab / Shift+Tab 在面板首尾之间循环，焦点不逃到遮罩后的页面 */
function trapDialogTab(panel: HTMLElement | null, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return
  const items = dialogFocusables(panel)
  if (items.length === 0) return
  const first = items[0]
  const last = items[items.length - 1]
  const active = document.activeElement
  if (!event.shiftKey && active === last) {
    event.preventDefault()
    first.focus()
  } else if (event.shiftKey && active === first) {
    event.preventDefault()
    last.focus()
  }
}

function onRemoveDialogKeydown(event: KeyboardEvent): void {
  trapDialogTab(removeDialogEl.value, event)
}

/**
 * 焦点一旦逃出面板，面板上的 @keydown 收不到事件、Esc 随之失效。
 * 确认框打开期间挂 document 级监听兜底（捕获阶段，先于面板内处理器）。
 */
function onConfirmDialogEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return
  if (clearOrphansOpen.value) {
    event.stopPropagation()
    closeClearOrphans()
    return
  }
  if (confirmRemoveOpen.value) {
    event.stopPropagation()
    closeRemoveConfirm()
  }
}

watch([confirmRemoveOpen, clearOrphansOpen], ([removeOpen, orphansOpen]) => {
  if (removeOpen || orphansOpen) {
    document.addEventListener('keydown', onConfirmDialogEscape, true)
  } else {
    document.removeEventListener('keydown', onConfirmDialogEscape, true)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onConfirmDialogEscape, true)
})

// 平台返回键：不可逆移除确认框先关（与 Escape 同一动作）；配置主界面交平台回主屏
onScopeDispose(
  registerAppBack(() => {
    if (clearOrphansOpen.value) {
      closeClearOrphans()
      return true
    }
    if (!confirmRemoveOpen.value) return false
    closeRemoveConfirm()
    return true
  }),
)

// ==================== 业务注册表 ====================

async function loadWan(): Promise<void> {
  orphanClearedCount.value = 0
  await wan.load()
  wanError.value = wan.loadError.value
}

async function toggleWan(pluginId: string, allowWan: boolean): Promise<void> {
  try {
    await wan.set(pluginId, allowWan)
    wanError.value = null
  } catch (error) {
    wanError.value = messageOf(error)
  }
}

function openClearOrphans(): void {
  if (wan.busy.value || wan.orphanRows.value.length === 0) return
  clearOrphansOpen.value = true
  void nextTick(() => clearOrphansCancelBtn.value?.focus())
}

function closeClearOrphans(): void {
  clearOrphansOpen.value = false
  void nextTick(() => wanCard.value?.focusClearButton())
}

async function confirmClearOrphans(): Promise<void> {
  closeClearOrphans()
  try {
    orphanClearedCount.value = await wan.pruneOrphans()
    wanError.value = null
  } catch (error) {
    wanError.value = messageOf(error)
  }
}

function onClearOrphansDialogKeydown(event: KeyboardEvent): void {
  trapDialogTab(clearOrphansDialogEl.value, event)
}

const allowedWanCount = computed(
  () => wan.rows.value.filter((row) => effectiveAllowWan(row.entry)).length,
)
/** 已配置地址但所有业务都关着外网：状态必须区分「未配置」与「配置了但关闭」 */
const configuredButWanOff = computed(
  () => relay.config.value !== null && allowedWanCount.value === 0,
)

/** 概览条的连通性摘要：探测结果优先，其次是失败原因，最后诚实显示未检测 */
const overviewProbe = computed(() => {
  if (probe.report.value) return probeRtt.value
  if (probe.failure.value) return t(probe.failure.value.key)
  return t('overview.notTested')
})

// ==================== 展示派生 ====================

const accessLabel = computed(() => {
  switch (relay.config.value?.accessMode) {
    case 'open':
      return t('relay.current.accessOpen')
    case 'allowlist':
      return t('relay.current.accessAllowlist')
    default:
      return t('relay.current.accessUnknown')
  }
})

const quotaLabel = computed(() => {
  const quota = relay.config.value?.quota
  if (!quota) return t('relay.current.quotaUnknown')
  return t('relay.current.quotaValue', {
    bytes: quota.maxCircuitBytes.toLocaleString(),
    secs: quota.maxCircuitDurationSecs.toLocaleString(),
  })
})

const sourceLabel = computed(() =>
  relay.config.value?.source === 'text'
    ? t('relay.current.sourceText')
    : t('relay.current.sourceJson'),
)

onMounted(async () => {
  await Promise.all([relay.load(), loadWan()])
})
</script>

<template>
  <div class="nc-page" data-testid="net-config-page">
    <header class="nc-topbar">
      <div class="nc-wrap nc-topbar-inner">
        <span class="nc-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="2.2" />
            <circle cx="5" cy="5.5" r="1.8" />
            <circle cx="19" cy="5.5" r="1.8" />
            <circle cx="5" cy="18.5" r="1.8" />
            <circle cx="19" cy="18.5" r="1.8" />
            <path d="M6.4 6.8 10.3 10.3M17.6 6.8 13.7 10.3M6.4 17.2l3.9-3.5M17.6 17.2l-3.9-3.5" />
          </svg>
        </span>
        <div class="nc-heading">
          <h1 class="nc-title">{{ t('title') }}</h1>
        </div>
        <button
          class="nc-btn nc-refresh"
          :disabled="relay.busy.value"
          :aria-busy="relay.busy.value"
          data-testid="net-config-refresh"
          @click="relay.load(); loadWan()"
        >
          {{ t('refresh') }}
        </button>
      </div>
    </header>

    <main class="nc-wrap nc-main">
      <!-- 概览：一屏看清中继 / 外网业务 / 连通性 -->
      <section class="nc-overview" :aria-label="t('title')" data-testid="net-config-overview">
        <div class="nc-stat">
          <span class="nc-stat-label">{{ t('overview.relay') }}</span>
          <span class="nc-stat-value" :class="relay.config.value ? 'is-ok' : 'is-muted'">
            {{
              relay.config.value
                ? t('relay.state.configured', { count: relay.config.value.relayAddrs.length })
                : t('relay.state.empty')
            }}
          </span>
        </div>
        <div class="nc-stat">
          <span class="nc-stat-label">{{ t('overview.wan') }}</span>
          <span class="nc-stat-value nc-stat-num">
            {{ allowedWanCount }} / {{ wan.rows.value.length }}
          </span>
        </div>
        <div class="nc-stat">
          <span class="nc-stat-label">{{ t('overview.probe') }}</span>
          <span class="nc-stat-value" :class="probe.failure.value ? 'is-bad' : ''">
            {{ overviewProbe }}
          </span>
        </div>
      </section>

      <div class="nc-columns">
        <div class="nc-column">
      <!-- 当前配置 -->
      <section class="nc-card" data-testid="net-config-current-card">
        <div class="nc-card-head">
          <div class="nc-card-title">
            <h2 class="nc-h2">{{ t('relay.current.title') }}</h2>
          </div>
          <span
            v-if="relay.config.value"
            data-testid="net-config-state-configured"
            class="nc-state is-ok"
          >
            {{ t('relay.state.configured', { count: relay.config.value.relayAddrs.length }) }}
          </span>
          <span
            v-else-if="relay.loaded.value && !relay.loadError.value"
            data-testid="net-config-state-empty"
            class="nc-state is-muted"
          >
            {{ t('relay.state.empty') }}
          </span>
          <span v-if="clearOk" class="nc-ok" role="status" data-testid="net-config-relay-cleared">
            {{ t('relay.import.cleared') }}
          </span>
        </div>

        <p v-if="relay.loadError.value" class="nc-error" role="alert" data-testid="net-config-load-error">
          {{ t('relay.import.loadFailed') }}
          <code class="nc-mono nc-break">{{ relay.loadError.value }}</code>
        </p>

        <div
          v-if="relay.loaded.value && !relay.config.value && !relay.loadError.value"
          class="nc-empty"
          data-testid="net-config-current-empty"
        >
          <span class="nc-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3m0 14v3M2 12h3m14 0h3M4.9 4.9l2.1 2.1m10 10 2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1" />
            </svg>
          </span>
          <p class="nc-empty-title">{{ t('relay.state.empty') }}</p>
          <p class="nc-empty-hint">{{ t('overview.emptyHint') }}</p>
        </div>

        <div v-if="relay.config.value" class="nc-meta" data-testid="net-config-current">
          <div>
            <span class="nc-dt">{{ t('relay.current.peerId') }}</span>
            <span class="nc-dd nc-mono nc-break" data-testid="net-config-current-peer-id">
              {{ relay.config.value.peerId }}
            </span>
          </div>
          <div>
            <span class="nc-dt">{{ t('relay.current.fingerprint') }}</span>
            <span class="nc-dd">
              <span class="nc-mono nc-break" data-testid="net-config-current-fingerprint">
                {{ relay.config.value.peerIdSha256 }}
              </span>
              <span class="nc-verified" data-testid="net-config-current-verified">
                {{ t('relay.current.verified') }}
              </span>
            </span>
          </div>
          <div>
            <span class="nc-dt">{{ t('relay.current.access') }}</span>
            <span class="nc-dd" data-testid="net-config-current-access">{{ accessLabel }}</span>
          </div>
          <div>
            <span class="nc-dt">{{ t('relay.current.quota') }}</span>
            <span class="nc-dd" data-testid="net-config-current-quota">{{ quotaLabel }}</span>
          </div>
          <div v-if="relay.config.value.relayVersion">
            <span class="nc-dt">{{ t('relay.current.version') }}</span>
            <span class="nc-dd nc-mono">{{ relay.config.value.relayVersion }}</span>
          </div>
          <div>
            <span class="nc-dt">{{ t('relay.current.importedAt') }}</span>
            <span class="nc-dd nc-mono" data-testid="net-config-current-imported-at">
              {{ relay.config.value.importedAt }}
            </span>
          </div>
          <div>
            <span class="nc-dt">{{ t('relay.current.source') }}</span>
            <span class="nc-dd" data-testid="net-config-current-source">{{ sourceLabel }}</span>
          </div>
          <div class="nc-meta-wide">
            <span class="nc-dt">{{ t('relay.current.addrs') }}</span>
            <span class="nc-dd nc-mono nc-break" data-testid="net-config-current-addrs">
              <span v-for="addr in relay.config.value.relayAddrs" :key="addr" class="nc-block">{{ addr }}</span>
            </span>
          </div>
        </div>

        <div v-if="relay.config.value" class="nc-actions">
          <button
            ref="removeTrigger"
            class="nc-btn nc-btn-danger"
            data-testid="net-config-import-clear"
            :disabled="relay.busy.value"
            @click="openRemoveConfirm"
          >
            {{ t('relay.import.clear') }}
          </button>
        </div>
      </section>

      <!-- 业务注册表 -->
      <WanPolicyCard
        ref="wanCard"
        :rows="wan.rows.value"
        :orphan-rows="wan.orphanRows.value"
        :hosts-error="wan.hostsError.value"
        :cleared-count="orphanClearedCount"
        :error-text="wanError"
        :busy="wan.busy.value"
        :t="t"
        @toggle="toggleWan"
        @clear-orphans="openClearOrphans"
      />

        <p
          v-if="configuredButWanOff"
          class="nc-note"
          data-testid="net-config-wan-off-hint"
        >
          {{ t('wan.noneAllowed') }}
        </p>
        </div>

        <div class="nc-column">
      <!-- 部署文本 -->
      <section class="nc-card" data-testid="net-config-deploy">
        <details class="nc-disclosure" open>
          <summary class="nc-disclosure-summary">
            <span class="nc-disclosure-title">{{ t('relay.deploy.title') }}</span>
            <svg class="nc-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <div class="nc-disclosure-body">
        <div class="nc-grid">
          <label class="nc-field">
            <span class="nc-dt">{{ t('relay.deploy.advertise') }}</span>
            <input
              v-model="advertise"
              class="nc-input"
              type="text"
              :placeholder="t('relay.deploy.advertisePlaceholder')"
              data-testid="net-config-deploy-advertise"
            />
          </label>
          <label class="nc-field nc-field-narrow">
            <span class="nc-dt">{{ t('relay.deploy.port') }}</span>
            <input
              :value="port ?? ''"
              class="nc-input"
              type="number"
              min="1"
              max="65535"
              data-testid="net-config-deploy-port"
              @input="port = Number(($event.target as HTMLInputElement).value) || null"
            />
          </label>
          <label class="nc-field nc-field-narrow">
            <span class="nc-dt">{{ t('relay.deploy.version') }}</span>
            <input
              v-model="version"
              class="nc-input"
              type="text"
              data-testid="net-config-deploy-version"
            />
          </label>
        </div>

        <div class="nc-modes" role="group" :aria-label="t('relay.deploy.title')">
          <button
            v-for="opt in deployModes"
            :key="opt.value"
            class="nc-mode"
            :class="{ 'is-active': mode === opt.value }"
            :data-testid="`net-config-deploy-mode-${opt.value}`"
            :aria-pressed="mode === opt.value"
            @click="mode = opt.value"
          >
            {{ t(opt.labelKey) }}
          </button>
        </div>

        <p v-if="deployError" class="nc-error" data-testid="net-config-deploy-error">
          {{ t(deployError) }}
        </p>
        <p v-else-if="!deployText" class="nc-hint" data-testid="net-config-deploy-empty">
          {{ t('relay.deploy.emptyHint') }}
        </p>

        <template v-if="deployText">
          <pre class="nc-pre" data-testid="net-config-deploy-output">{{ deployText }}</pre>
          <div class="nc-actions">
            <button class="nc-btn" data-testid="net-config-deploy-copy" @click="copyDeploy">
              {{ t('relay.deploy.copy') }}
            </button>
            <button
              v-if="mode === 'compose'"
              class="nc-btn"
              data-testid="net-config-deploy-download"
              @click="downloadCompose"
            >
              {{ t('relay.deploy.download') }}
            </button>
            <span v-if="copyState === 'ok'" class="nc-ok" role="status" data-testid="net-config-deploy-copied">
              {{ t('relay.deploy.copied') }}
            </span>
            <span
              v-else-if="copyState === 'failed'"
              class="nc-error-inline"
              data-testid="net-config-deploy-copy-failed"
            >
              {{ t('relay.deploy.copyFailed') }}
            </span>
            <span
              v-if="downloadFailed"
              class="nc-error-inline"
              data-testid="net-config-deploy-download-failed"
            >
              {{ t('relay.deploy.downloadFailed') }}
            </span>
          </div>
        </template>

          </div>
        </details>
      </section>

      <!-- 导入 -->
      <section class="nc-card" data-testid="net-config-import">
        <details class="nc-disclosure" open>
          <summary class="nc-disclosure-summary">
            <span class="nc-disclosure-title">{{ t('relay.import.title') }}</span>
            <svg class="nc-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <div class="nc-disclosure-body">
        <textarea
          v-model="importText"
          class="nc-input nc-textarea"
          rows="5"
          :placeholder="t('relay.import.placeholder')"
          data-testid="net-config-import-input"
        />

        <div class="nc-actions">
          <button
            class="nc-btn"
            data-testid="net-config-import-submit"
            :disabled="relay.busy.value || !importText.trim()"
            @click="submitImport"
          >
            {{ t('relay.import.submit') }}
          </button>
          <span v-if="importOk" class="nc-ok" role="status" data-testid="net-config-import-ok">
            {{ t('relay.import.success') }}
          </span>
        </div>

        <p v-if="importError" class="nc-error" role="alert" data-testid="net-config-import-error">
          {{ t(importError.key) }}
          <code v-if="importError.detail" class="nc-mono nc-break nc-block">{{ importError.detail }}</code>
        </p>
          </div>
        </details>
      </section>

      <!-- 连通性探测（只读，只测已保存地址；宿主未装配时不伪造可用） -->
      <section class="nc-card" data-testid="net-config-probe">
        <details class="nc-disclosure" open>
          <summary class="nc-disclosure-summary">
            <span class="nc-disclosure-title">{{ t('relay.probe.title') }}</span>
            <svg class="nc-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </summary>
          <div class="nc-disclosure-body">
        <div class="nc-actions">
          <button
            class="nc-btn"
            data-testid="net-config-probe-button"
            :disabled="probe.running.value || relay.busy.value || !relay.config.value"
            @click="runProbe"
          >
            {{ probe.running.value ? t('relay.probe.running') : t('relay.probe.action') }}
          </button>
          <span v-if="probe.report.value" class="nc-ok" role="status" data-testid="net-config-probe-ok">
            {{ t('relay.probe.ok') }}
          </span>
        </div>

        <p v-if="!relay.config.value" class="nc-hint" data-testid="net-config-probe-empty">
          {{ t('relay.probe.empty') }}
        </p>

        <dl v-if="probe.report.value" class="nc-meta" data-testid="net-config-probe-result">
          <div>
            <dt>{{ t('relay.probe.resultAddr') }}</dt>
            <dd class="nc-mono nc-break">{{ probe.report.value.addr }}</dd>
          </div>
          <div>
            <dt>{{ t('relay.probe.resultPeerId') }}</dt>
            <dd class="nc-mono nc-break">{{ probe.report.value.peerId }}</dd>
          </div>
          <div>
            <dt>{{ t('relay.probe.resultRtt') }}</dt>
            <dd data-testid="net-config-probe-rtt">{{ probeRtt }}</dd>
          </div>
          <div>
            <dt>{{ t('relay.probe.resultHandshake') }}</dt>
            <dd>{{ probe.report.value.handshakeMs }} ms</dd>
          </div>
          <div>
            <dt>{{ t('relay.probe.resultCheckedAt') }}</dt>
            <dd>{{ probe.report.value.checkedAt }}</dd>
          </div>
        </dl>

        <p
          v-if="probe.failure.value"
          class="nc-error"
          role="alert"
          data-testid="net-config-probe-error"
        >
          {{ t(probe.failure.value.key) }}
          <code v-if="probe.failure.value.detail" class="nc-mono nc-break nc-block">
            {{ probe.failure.value.detail }}
          </code>
        </p>

        <p v-if="probeUnsupported" class="nc-warn" data-testid="net-config-probe-unsupported">
          {{ t('relay.probe.unsupported') }}
        </p>
        <pre class="nc-pre" data-testid="net-config-probe-doctor">{{ doctorCommand }}</pre>
          </div>
        </details>
      </section>
        </div>
      </div>
    </main>

    <Teleport to="body">
      <div
        v-if="confirmRemoveOpen"
        class="nc-confirm-overlay"
        data-testid="net-config-remove-confirm"
        @click.self="closeRemoveConfirm"
        @keydown="onRemoveDialogKeydown"
      >
        <div
          ref="removeDialogEl"
          class="nc-confirm-sheet"
          role="dialog"
          aria-modal="true"
          :aria-label="t('relay.import.removeConfirmTitle')"
          data-testid="net-config-remove-confirm-dialog"
        >
          <h2 class="nc-confirm-title">{{ t('relay.import.removeConfirmTitle') }}</h2>
          <p class="nc-confirm-body">{{ t('relay.import.removeConfirmBody') }}</p>
          <div class="nc-confirm-actions">
            <button
              ref="removeCancelBtn"
              class="nc-btn"
              data-testid="net-config-remove-confirm-cancel"
              @click="closeRemoveConfirm"
            >
              {{ t('relay.import.removeConfirmCancel') }}
            </button>
            <button
              class="nc-btn nc-confirm-danger"
              data-testid="net-config-remove-confirm-ok"
              :disabled="relay.busy.value"
              @click="confirmRemove"
            >
              {{ t('relay.import.removeConfirmOk') }}
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="clearOrphansOpen"
        class="nc-confirm-overlay"
        data-testid="net-config-wan-orphan-confirm"
        @click.self="closeClearOrphans"
        @keydown="onClearOrphansDialogKeydown"
      >
        <div
          ref="clearOrphansDialogEl"
          class="nc-confirm-sheet"
          role="dialog"
          aria-modal="true"
          :aria-label="t('wan.orphanConfirmTitle')"
          aria-describedby="net-config-wan-orphan-confirm-body"
          data-testid="net-config-wan-orphan-confirm-dialog"
        >
          <h2 class="nc-confirm-title">{{ t('wan.orphanConfirmTitle') }}</h2>
          <p id="net-config-wan-orphan-confirm-body" class="nc-confirm-body">
            {{ t('wan.orphanConfirmBody', { count: wan.orphanRows.value.length }) }}
          </p>
          <div class="nc-confirm-actions">
            <button
              ref="clearOrphansCancelBtn"
              class="nc-btn"
              data-testid="net-config-wan-orphan-confirm-cancel"
              @click="closeClearOrphans"
            >
              {{ t('wan.orphanConfirmCancel') }}
            </button>
            <button
              class="nc-btn nc-confirm-danger"
              data-testid="net-config-wan-orphan-confirm-ok"
              :disabled="wan.busy.value"
              @click="confirmClearOrphans"
            >
              {{ t('wan.orphanConfirmOk') }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
