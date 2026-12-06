<script setup lang="ts">
/**
 * 远程服务主界面（移动端服务型 wasm）
 *
 * 集中承载远程服务的配置能力：当前是内网穿透（地址导入 / 扫码导入、部署文本、
 * 指纹展示、连通性探测）与远程访问注册表。所有写操作只走本插件命令面
 * （`net-config.relay.*` / `net-config.wan-policy.*`）——本页是移动端配置的唯一
 * 写入口，file-transfer 等业务不再各持一份 relay 编辑器。
 *
 * 边界同桌面：本页不拨号、不代任何业务 `expose` / `connect`；业务仍按自己的
 * 权限与时机调宿主隧道原语。只有只读探测会调 `tunnel:probe`。
 */
import { computed, inject, nextTick, onMounted, onUnmounted, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import ScanPanel from '@qr-scanner/ScanPanel.vue'
import type { ScanPanelCopy, ScanValidation } from '@qr-scanner/scanPanelTypes'
import { createNetConfigContext } from '../appContext'
import { useRelayConfig } from '../composables/useRelayConfig'
import { useRelayProbe } from '../composables/useRelayProbe'
import { effectiveAllowWan, useWanPolicy } from '../composables/useWanPolicy'
import {
  parseRelayImport,
  type RelayImport,
  type RelayImportErrorKey,
} from '@net-config-shared/relay/relayImport'
import {
  RELAY_DEFAULT_PORT,
  RELAY_DEFAULT_VERSION,
  buildRelayDeployText,
  type RelayDeployMode,
} from '@net-config-shared/relay/relayDeploy'
import {
  isRelayConfigShare,
  parseRelayConfigShare,
  relayImportFromShare,
  type RelayConfigShare,
} from '../relay/relayShare'

const context = inject<PluginContext>('pluginContext')!
const ctx = createNetConfigContext(context)
const t = (key: string, params?: Record<string, unknown>): string => ctx.i18n.t(key, params)

const relay = useRelayConfig(ctx)
const wan = useWanPolicy(ctx)
const probe = useRelayProbe(ctx)

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// ==================== 概览 ====================

const allowedWanCount = computed(
  () => wan.rows.value.filter((row) => effectiveAllowWan(row.entry)).length,
)
const configuredButWanOff = computed(
  () => relay.config.value !== null && allowedWanCount.value === 0,
)
const overviewProbe = computed(() => {
  if (probe.report.value) {
    return probe.report.value.rttMs === null
      ? t('relay.probe.resultRttUnknown')
      : `${probe.report.value.rttMs} ms`
  }
  if (probe.failure.value) return t(probe.failure.value.key)
  return t('overview.notTested')
})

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

// ==================== 文本导入 ====================

const importText = ref('')
const importError = ref<{
  key: RelayImportErrorKey | 'relay.import.saveFailed' | 'relay.import.clearFailed'
  detail?: string
} | null>(null)
const importOk = ref(false)
const importBusy = computed(() => relay.busy.value)

async function submitImport(): Promise<void> {
  if (importBusy.value) return
  importError.value = null
  importOk.value = false
  const result = await parseRelayImport(importText.value)
  if (!result.ok) {
    importError.value = { key: result.errorKey, detail: result.detail }
    return
  }
  await saveImported(result.value)
  importText.value = ''
}

async function saveImported(imported: RelayImport): Promise<void> {
  try {
    await relay.save(imported)
    importOk.value = true
    probe.reset()
  } catch {
    importError.value = { key: 'relay.import.saveFailed' }
  }
}

// ==================== 扫码导入 ====================

const scanning = ref(false)
const scanPending = ref<RelayImport | null>(null)
const scanShare = ref<RelayConfigShare | null>(null)
const scanSaving = ref(false)
const scanError = ref(false)

const scanCopy = computed<ScanPanelCopy>(() => ({
  title: t('scan.title'),
  close: t('scan.close'),
  retry: t('scan.retry'),
  permission: t('scan.permission'),
  failed: t('scan.failed'),
  hint: t('scan.hint'),
  hintSlow: t('scan.hintSlow'),
  invalid: t('scan.invalid'),
  version: t('scan.version'),
}))

function validateScan(text: string): ScanValidation {
  if (!isRelayConfigShare(text) && !text.trim().startsWith('{')) return 'not-target'
  const result = parseRelayConfigShare(text)
  if (result.ok) return 'ok'
  return result.reason === 'version-unsupported' ? 'unsupported-version' : 'invalid'
}

async function handleScanned(text: string): Promise<void> {
  scanning.value = false
  scanError.value = false
  const result = parseRelayConfigShare(text)
  if (!result.ok) {
    scanError.value = true
    return
  }
  const imported = await relayImportFromShare(result.share)
  if (!imported) {
    scanError.value = true
    return
  }
  scanShare.value = result.share
  scanPending.value = imported
}

async function confirmScanImport(): Promise<void> {
  const imported = scanPending.value
  if (!imported || scanSaving.value) return
  scanSaving.value = true
  try {
    await saveImported(imported)
    scanPending.value = null
    scanShare.value = null
  } finally {
    scanSaving.value = false
  }
}

function cancelScanImport(): void {
  scanPending.value = null
  scanShare.value = null
  scanError.value = false
}

// ==================== 探测 ====================

async function runProbe(): Promise<void> {
  await probe.run()
}

// ==================== 业务注册表 ====================

const wanError = ref<string | null>(null)
async function toggleWan(pluginId: string, allowWan: boolean): Promise<void> {
  try {
    await wan.set(pluginId, allowWan)
    wanError.value = null
  } catch (error) {
    wanError.value = messageOf(error)
  }
}

// ==================== 部署文本 ====================

const advertise = ref('')
const port = ref(String(RELAY_DEFAULT_PORT))
const version = ref(RELAY_DEFAULT_VERSION)
const deployMode = ref<RelayDeployMode>('compose')
const copyState = ref<'idle' | 'ok' | 'failed'>('idle')

const deployModes: Array<{ value: RelayDeployMode; labelKey: string }> = [
  { value: 'compose', labelKey: 'relay.deploy.mode.compose' },
  { value: 'docker', labelKey: 'relay.deploy.mode.docker' },
  { value: 'systemd', labelKey: 'relay.deploy.mode.systemd' },
]

const deployResult = computed(() => {
  if (!advertise.value.trim()) return null
  const portNumber = Number(port.value)
  return buildRelayDeployText(deployMode.value, {
    advertise: advertise.value,
    port: Number.isFinite(portNumber) ? portNumber : 0,
    version: version.value,
  })
})
const deployText = computed(() => (deployResult.value?.ok ? deployResult.value.text : ''))
const deployError = computed(() =>
  deployResult.value && !deployResult.value.ok ? deployResult.value.errorKey : null,
)

async function copyDeploy(): Promise<void> {
  if (!deployText.value) return
  copyState.value = 'idle'
  try {
    await navigator.clipboard.writeText(deployText.value)
    copyState.value = 'ok'
  } catch {
    copyState.value = 'failed'
  }
}

// ==================== 移除确认（自绘弹层，禁原生 dialog） ====================

const removeOpen = ref(false)
const removeError = ref(false)
const removeCancelBtn = ref<HTMLButtonElement | null>(null)

function openRemoveConfirm(): void {
  if (relay.busy.value) return
  removeError.value = false
  removeOpen.value = true
  void nextTick(() => removeCancelBtn.value?.focus())
}

function closeRemoveConfirm(): void {
  removeOpen.value = false
}

async function confirmRemove(): Promise<void> {
  closeRemoveConfirm()
  importOk.value = false
  try {
    await relay.clear()
    probe.reset()
  } catch {
    removeError.value = true
  }
}

// ==================== 生命周期 ====================

let backDisposable: { dispose(): void } | null = null

onMounted(() => {
  backDisposable = context.ui.onBackPressed(() => {
    if (removeOpen.value) {
      closeRemoveConfirm()
      return true
    }
    if (scanPending.value) {
      cancelScanImport()
      return true
    }
    if (scanning.value) {
      scanning.value = false
      return true
    }
    return false
  })
  void Promise.all([relay.load(), wan.load()])
})

onUnmounted(() => {
  backDisposable?.dispose()
  backDisposable = null
})
</script>

<template>
  <div class="nc-page" data-testid="mobile-net-config-page">
    <header class="nc-header">
      <div class="nc-header-text">
        <h1 class="nc-title">{{ t('title') }}</h1>
        <p class="nc-subtitle">{{ t('overview.relay') }}</p>
      </div>
      <button
        type="button"
        class="nc-btn nc-btn-ghost"
        :disabled="relay.busy.value"
        data-testid="mobile-net-config-refresh"
        @click="relay.load(); wan.load()"
      >
        {{ t('refresh') }}
      </button>
    </header>

    <main class="nc-main">
      <!-- 概览 -->
      <section class="nc-overview" :aria-label="t('title')" data-testid="mobile-net-config-overview">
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
          <span class="nc-stat-value">{{ allowedWanCount }} / {{ wan.rows.value.length }}</span>
        </div>
        <div class="nc-stat">
          <span class="nc-stat-label">{{ t('overview.probe') }}</span>
          <span class="nc-stat-value" :class="{ 'is-bad': probe.failure.value }">{{ overviewProbe }}</span>
        </div>
      </section>

      <!-- 当前配置 -->
      <section class="nc-card" data-testid="mobile-net-config-current">
        <div class="nc-card-head">
          <h2 class="nc-h2">{{ t('relay.current.title') }}</h2>
          <span v-if="relay.config.value" class="nc-badge is-ok">
            {{ t('relay.state.configured', { count: relay.config.value.relayAddrs.length }) }}
          </span>
        </div>

        <p v-if="relay.loadError.value" class="nc-error" role="alert" data-testid="mobile-net-config-load-error">
          {{ t('relay.import.loadFailed') }}
          <code class="nc-break">{{ relay.loadError.value }}</code>
        </p>

        <p
          v-else-if="relay.loaded.value && !relay.config.value"
          class="nc-hint"
          data-testid="mobile-net-config-empty"
        >
          {{ t('overview.emptyHint') }}
        </p>

        <template v-else-if="relay.config.value">
          <dl class="nc-kv">
            <div>
              <dt>{{ t('relay.current.peerId') }}</dt>
              <dd class="nc-mono nc-break" data-testid="mobile-net-config-peer-id">
                {{ relay.config.value.peerId }}
              </dd>
            </div>
            <div>
              <dt>{{ t('relay.current.fingerprint') }}</dt>
              <dd class="nc-mono nc-break" data-testid="mobile-net-config-fingerprint">
                {{ relay.config.value.peerIdSha256 }}
              </dd>
            </div>
            <div>
              <dt>{{ t('relay.current.access') }}</dt>
              <dd>{{ accessLabel }}</dd>
            </div>
            <div>
              <dt>{{ t('relay.current.quota') }}</dt>
              <dd>{{ quotaLabel }}</dd>
            </div>
            <div v-if="relay.config.value.relayVersion">
              <dt>{{ t('relay.current.version') }}</dt>
              <dd class="nc-mono">{{ relay.config.value.relayVersion }}</dd>
            </div>
            <div>
              <dt>{{ t('relay.current.importedAt') }}</dt>
              <dd class="nc-mono">{{ relay.config.value.importedAt }}</dd>
            </div>
            <div>
              <dt>{{ t('relay.current.source') }}</dt>
              <dd>{{ sourceLabel }}</dd>
            </div>
          </dl>

          <div class="nc-addr-block">
            <span class="nc-dt">{{ t('relay.current.addrs') }}</span>
            <code
              v-for="addr in relay.config.value.relayAddrs"
              :key="addr"
              class="nc-addr nc-mono nc-break"
              data-testid="mobile-net-config-addr"
              >{{ addr }}</code
            >
          </div>

          <p v-if="removeError" class="nc-error" role="alert" data-testid="mobile-net-config-remove-error">
            {{ t('relay.import.clearFailed') }}
          </p>
          <div class="nc-actions">
            <button
              type="button"
              class="nc-btn nc-btn-danger"
              :disabled="relay.busy.value"
              data-testid="mobile-net-config-remove"
              @click="openRemoveConfirm"
            >
              {{ t('relay.import.clear') }}
            </button>
          </div>
        </template>
      </section>

      <!-- 导入 -->
      <section class="nc-card" data-testid="mobile-net-config-import">
        <h2 class="nc-h2">{{ t('relay.import.title') }}</h2>
        <p class="nc-hint">{{ t('relay.import.placeholder') }}</p>

        <label class="nc-field">
          <span class="nc-dt">{{ t('relay.import.title') }}</span>
          <textarea
            v-model="importText"
            class="nc-textarea"
            rows="4"
            autocapitalize="none"
            autocorrect="off"
            spellcheck="false"
            data-testid="mobile-net-config-import-input"
          ></textarea>
        </label>

        <p v-if="importError" class="nc-error" role="alert" data-testid="mobile-net-config-import-error">
          {{ t(importError.key) }}
          <code v-if="importError.detail" class="nc-break">{{ importError.detail }}</code>
        </p>
        <p v-if="importOk" class="nc-ok" role="status" data-testid="mobile-net-config-import-ok">
          {{ t('relay.import.success') }}
        </p>
        <p v-if="scanError" class="nc-error" role="alert" data-testid="mobile-net-config-scan-error">
          {{ t('scan.parseFailed') }}
        </p>

        <div class="nc-actions">
          <button
            type="button"
            class="nc-btn nc-btn-primary"
            :disabled="importBusy"
            data-testid="mobile-net-config-import-submit"
            @click="submitImport"
          >
            {{ t('relay.import.submit') }}
          </button>
          <button
            type="button"
            class="nc-btn"
            data-testid="mobile-net-config-scan"
            @click="scanning = true; scanError = false"
          >
            {{ t('scan.open') }}
          </button>
        </div>
      </section>

      <!-- 连通性探测 -->
      <section class="nc-card" data-testid="mobile-net-config-probe">
        <h2 class="nc-h2">{{ t('relay.probe.title') }}</h2>
        <p v-if="!relay.config.value" class="nc-hint">{{ t('relay.probe.empty') }}</p>
        <template v-else>
          <p v-if="probe.report.value" class="nc-ok" role="status" data-testid="mobile-net-config-probe-ok">
            {{ t('relay.probe.ok') }} · {{ probe.report.value.addr }}
          </p>
          <p v-if="probe.failure.value" class="nc-error" role="alert" data-testid="mobile-net-config-probe-error">
            {{ t(probe.failure.value.key) }}
            <code v-if="probe.failure.value.detail" class="nc-break">{{ probe.failure.value.detail }}</code>
          </p>
          <dl v-if="probe.report.value" class="nc-kv">
            <div>
              <dt>{{ t('relay.probe.resultPeerId') }}</dt>
              <dd class="nc-mono nc-break">{{ probe.report.value.peerId }}</dd>
            </div>
            <div>
              <dt>{{ t('relay.probe.resultRtt') }}</dt>
              <dd>{{ probe.report.value.rttMs === null ? t('relay.probe.resultRttUnknown') : `${probe.report.value.rttMs} ms` }}</dd>
            </div>
            <div>
              <dt>{{ t('relay.probe.resultHandshake') }}</dt>
              <dd>{{ probe.report.value.handshakeMs }} ms</dd>
            </div>
            <div>
              <dt>{{ t('relay.probe.resultCheckedAt') }}</dt>
              <dd class="nc-mono">{{ probe.report.value.checkedAt }}</dd>
            </div>
          </dl>
        </template>
        <div class="nc-actions">
          <button
            type="button"
            class="nc-btn"
            :disabled="!relay.config.value || probe.running.value"
            data-testid="mobile-net-config-probe-run"
            @click="runProbe"
          >
            {{ probe.running.value ? t('relay.probe.running') : t('relay.probe.action') }}
          </button>
        </div>
      </section>

      <!-- 远程访问注册表 -->
      <section class="nc-card" data-testid="mobile-net-config-wan">
        <h2 class="nc-h2">{{ t('wan.title') }}</h2>
        <p v-if="wanError" class="nc-error" role="alert" data-testid="mobile-net-config-wan-error">
          {{ t('error.body', { message: wanError }) }}
        </p>
        <p v-if="wan.loadError.value" class="nc-error" role="alert">
          {{ t('error.body', { message: wan.loadError.value }) }}
        </p>
        <p v-if="wan.rows.value.length === 0" class="nc-hint" data-testid="mobile-net-config-wan-empty">
          {{ t('wan.empty') }}
        </p>
        <ul v-else class="nc-list">
          <li v-for="row in wan.rows.value" :key="row.pluginId" class="nc-list-row">
            <div class="nc-list-main">
              <span class="nc-list-name">{{ row.name }}</span>
              <span class="nc-list-id nc-mono">{{ row.pluginId }}</span>
            </div>
            <button
              type="button"
              class="nc-switch"
              role="switch"
              :aria-checked="effectiveAllowWan(row.entry) ? 'true' : 'false'"
              :aria-label="t('wan.switchLabel')"
              :class="{ 'is-on': effectiveAllowWan(row.entry) }"
              :disabled="wan.busy.value"
              :data-testid="`mobile-net-config-wan-toggle-${row.pluginId}`"
              @click="toggleWan(row.pluginId, !effectiveAllowWan(row.entry))"
            >
              <span class="nc-switch-thumb" aria-hidden="true"></span>
            </button>
          </li>
        </ul>
        <p v-if="configuredButWanOff" class="nc-hint nc-warn" data-testid="mobile-net-config-wan-off">
          {{ t('wan.noneAllowed') }}
        </p>
      </section>

      <!-- 部署命令（只产文本，不执行远端命令） -->
      <section class="nc-card" data-testid="mobile-net-config-deploy">
        <details class="nc-details">
          <summary class="nc-summary">{{ t('relay.deploy.title') }}</summary>
          <div class="nc-field-row">
            <label class="nc-field">
              <span class="nc-dt">{{ t('relay.deploy.advertise') }}</span>
              <input
                v-model="advertise"
                class="nc-input"
                type="text"
                autocapitalize="none"
                autocorrect="off"
                spellcheck="false"
                :placeholder="t('relay.deploy.advertisePlaceholder')"
                data-testid="mobile-net-config-deploy-advertise"
              />
            </label>
            <label class="nc-field nc-field-small">
              <span class="nc-dt">{{ t('relay.deploy.port') }}</span>
              <input
                v-model="port"
                class="nc-input"
                type="text"
                inputmode="numeric"
                data-testid="mobile-net-config-deploy-port"
              />
            </label>
          </div>
          <div class="nc-segmented" role="group" :aria-label="t('relay.deploy.title')">
            <button
              v-for="modeOption in deployModes"
              :key="modeOption.value"
              type="button"
              class="nc-segmented-item"
              :class="{ 'is-active': deployMode === modeOption.value }"
              :aria-pressed="deployMode === modeOption.value"
              @click="deployMode = modeOption.value"
            >
              {{ t(modeOption.labelKey) }}
            </button>
          </div>
          <p v-if="!advertise.trim()" class="nc-hint">{{ t('relay.deploy.emptyHint') }}</p>
          <p v-if="deployError" class="nc-error" role="alert">{{ t(deployError) }}</p>
          <pre v-if="deployText" class="nc-pre" data-testid="mobile-net-config-deploy-text">{{ deployText }}</pre>
          <div v-if="deployText" class="nc-actions">
            <button type="button" class="nc-btn" data-testid="mobile-net-config-deploy-copy" @click="copyDeploy">
              {{ copyState === 'ok' ? t('relay.deploy.copied') : t('relay.deploy.copy') }}
            </button>
            <span v-if="copyState === 'failed'" class="nc-error">{{ t('relay.deploy.copyFailed') }}</span>
          </div>
        </details>
      </section>
    </main>

    <!-- 扫码全屏面板（通用扫码栈） -->
    <ScanPanel
      v-if="scanning"
      :copy="scanCopy"
      test-id="mobile-net-config-scan-panel"
      :validate="validateScan"
      @decoded="handleScanned"
      @close="scanning = false"
    />

    <!-- 扫码导入确认 -->
    <div v-if="scanPending" class="nc-modal-backdrop">
      <div class="nc-modal" role="dialog" aria-modal="true" aria-labelledby="nc-scan-confirm-title">
        <h2 id="nc-scan-confirm-title" class="nc-h2">{{ t('scan.confirmTitle') }}</h2>
        <p class="nc-hint">{{ t('scan.confirmBody') }}</p>
        <div class="nc-addr-block">
          <code v-for="addr in scanPending.relayAddrs" :key="addr" class="nc-addr nc-mono nc-break">{{ addr }}</code>
        </div>
        <p v-if="scanShare?.room" class="nc-hint" data-testid="mobile-net-config-scan-room-hint">
          {{ t('scan.roomHint') }}
        </p>
        <div class="nc-actions">
          <button type="button" class="nc-btn" data-testid="mobile-net-config-scan-cancel" @click="cancelScanImport">
            {{ t('scan.confirmCancel') }}
          </button>
          <button
            type="button"
            class="nc-btn nc-btn-primary"
            :disabled="scanSaving"
            data-testid="mobile-net-config-scan-confirm"
            @click="confirmScanImport"
          >
            {{ t('scan.confirmOk') }}
          </button>
        </div>
      </div>
    </div>

    <!-- 移除配置确认 -->
    <div v-if="removeOpen" class="nc-modal-backdrop">
      <div class="nc-modal" role="dialog" aria-modal="true" aria-labelledby="nc-remove-title">
        <h2 id="nc-remove-title" class="nc-h2">{{ t('relay.import.removeConfirmTitle') }}</h2>
        <p class="nc-hint">{{ t('relay.import.removeConfirmBody') }}</p>
        <div class="nc-actions">
          <button
            ref="removeCancelBtn"
            type="button"
            class="nc-btn"
            data-testid="mobile-net-config-remove-cancel"
            @click="closeRemoveConfirm"
          >
            {{ t('relay.import.removeConfirmCancel') }}
          </button>
          <button
            type="button"
            class="nc-btn nc-btn-danger"
            data-testid="mobile-net-config-remove-confirm"
            @click="confirmRemove"
          >
            {{ t('relay.import.removeConfirmOk') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.nc-page {
  min-height: 100%;
  background: var(--mobile-bg-primary, #f5f6f8);
  color: var(--mobile-text-primary, #1f2329);
  padding-bottom: 32px;
}
.nc-header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  background: var(--mobile-bg-primary, #f5f6f8);
  border-bottom: 1px solid var(--mobile-border, #e5e7eb);
}
.nc-header-text {
  flex: 1;
  min-width: 0;
}
.nc-title {
  margin: 0;
  font-size: 20px;
  line-height: 1.3;
  font-weight: 600;
}
.nc-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--mobile-text-muted, #6b7280);
}
.nc-main {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 12px 16px;
}
.nc-overview {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.nc-stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px;
  border-radius: 12px;
  background: var(--mobile-bg-card, #ffffff);
  border: 1px solid var(--mobile-border, #e5e7eb);
}
.nc-stat-label {
  font-size: 11px;
  color: var(--mobile-text-muted, #6b7280);
}
.nc-stat-value {
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.nc-stat-value.is-ok {
  color: var(--mobile-success, #15803d);
}
.nc-stat-value.is-bad {
  color: var(--mobile-error, #b91c1c);
}
.nc-stat-value.is-muted {
  color: var(--mobile-text-muted, #6b7280);
}
.nc-card {
  padding: 14px;
  border-radius: 14px;
  background: var(--mobile-bg-card, #ffffff);
  border: 1px solid var(--mobile-border, #e5e7eb);
}
.nc-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.nc-h2 {
  margin: 0;
  font-size: 15px;
  line-height: 1.4;
  font-weight: 600;
}
.nc-badge {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--mobile-accent-muted, rgba(23, 195, 232, 0.12));
  color: var(--mobile-accent, #0e7490);
}
.nc-kv {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0;
}
.nc-kv > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nc-kv dt {
  font-size: 11px;
  color: var(--mobile-text-muted, #6b7280);
}
.nc-kv dd {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.nc-dt {
  font-size: 11px;
  color: var(--mobile-text-muted, #6b7280);
}
.nc-addr-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 8px 0;
}
.nc-addr {
  display: block;
  padding: 6px 8px;
  border-radius: 8px;
  background: var(--mobile-bg-elevated, #f3f4f6);
  font-size: 11px;
  line-height: 1.5;
}
.nc-hint {
  margin: 6px 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--mobile-text-muted, #6b7280);
}
.nc-warn {
  color: var(--mobile-warning, #b45309);
}
.nc-error {
  display: block;
  margin: 8px 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--mobile-error, #b91c1c);
}
.nc-ok {
  margin: 8px 0;
  font-size: 12px;
  color: var(--mobile-success, #15803d);
}
.nc-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}
.nc-field-row {
  display: flex;
  gap: 10px;
}
.nc-field-row .nc-field {
  flex: 1;
}
.nc-field-row .nc-field-small {
  flex: 0 0 84px;
}
.nc-textarea,
.nc-input {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--mobile-border, #d1d5db);
  background: var(--mobile-bg-elevated, #f9fafb);
  color: var(--mobile-text-primary, #1f2329);
  font: inherit;
  font-size: 13px;
}
.nc-textarea {
  resize: vertical;
  min-height: 88px;
}
.nc-textarea:focus-visible,
.nc-input:focus-visible,
.nc-btn:focus-visible,
.nc-switch:focus-visible,
.nc-segmented-item:focus-visible,
.nc-summary:focus-visible {
  outline: 2px solid var(--mobile-accent, #0e7490);
  outline-offset: 2px;
}
.nc-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.nc-btn {
  min-height: 44px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid var(--mobile-border, #d1d5db);
  background: var(--mobile-bg-elevated, #f3f4f6);
  color: var(--mobile-text-primary, #1f2329);
  font-size: 13px;
  font-weight: 500;
}
.nc-btn:disabled {
  opacity: 0.5;
}
.nc-btn-primary {
  border-color: var(--mobile-accent, #0e7490);
  background: var(--mobile-accent, #0e7490);
  color: #ffffff;
}
.nc-btn-danger {
  border-color: var(--mobile-error, #b91c1c);
  background: transparent;
  color: var(--mobile-error, #b91c1c);
}
.nc-btn-ghost {
  background: transparent;
}
.nc-list {
  display: flex;
  flex-direction: column;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
}
.nc-list-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--mobile-border, #eef0f3);
}
.nc-list-row:first-child {
  border-top: 0;
}
.nc-list-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.nc-list-name {
  font-size: 13px;
  font-weight: 500;
}
.nc-list-id {
  font-size: 11px;
  color: var(--mobile-text-muted, #6b7280);
  overflow-wrap: anywhere;
}
.nc-switch {
  position: relative;
  flex-shrink: 0;
  width: 48px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--mobile-border, #d1d5db);
  transition: background 0.18s ease;
}
.nc-switch.is-on {
  background: var(--mobile-accent, #0e7490);
}
.nc-switch:disabled {
  opacity: 0.5;
}
.nc-switch-thumb {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  transition: transform 0.18s ease;
}
.nc-switch.is-on .nc-switch-thumb {
  transform: translateX(20px);
}
.nc-segmented {
  display: flex;
  gap: 4px;
  margin: 8px 0;
  padding: 3px;
  border-radius: 10px;
  background: var(--mobile-bg-elevated, #f3f4f6);
}
.nc-segmented-item {
  flex: 1;
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--mobile-text-secondary, #4b5563);
  font-size: 12px;
}
.nc-segmented-item.is-active {
  background: var(--mobile-bg-card, #ffffff);
  color: var(--mobile-text-primary, #1f2329);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
}
.nc-details {
  margin: 0;
}
.nc-summary {
  cursor: pointer;
  font-size: 15px;
  font-weight: 600;
}
.nc-pre {
  max-height: 220px;
  overflow: auto;
  margin: 10px 0 0;
  padding: 10px;
  border-radius: 10px;
  background: var(--mobile-bg-elevated, #f3f4f6);
  font-size: 11px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.nc-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 70;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.45);
  overscroll-behavior: contain;
}
.nc-modal {
  width: min(100%, 420px);
  max-height: 80vh;
  overflow-y: auto;
  padding: 18px;
  border-radius: 16px;
  background: var(--mobile-bg-card, #ffffff);
  color: var(--mobile-text-primary, #1f2329);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
}
.nc-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.nc-break {
  overflow-wrap: anywhere;
  word-break: break-word;
}
</style>