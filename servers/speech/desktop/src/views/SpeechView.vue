<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import QRCode from 'qrcode'
import type { AppMountEnv } from '../entry'
import type {
  ChannelProbe,
  ModelInfo,
  Readiness,
  SessionState,
} from '../composables/useSpeechService'
import { formatBytes, useSpeechService } from '../composables/useSpeechService'
import type { FormError } from '../composables/settingsForm'
import { QR_ERROR_CORRECTION, QR_QUIET_ZONE_MODULES, planQrCanvas } from '../utils/qrRender'

const env = inject<AppMountEnv>('speechEnv')
if (!env) throw new Error('speechEnv missing: mountApp must provide it')
const { t } = useI18n()
const service = useSpeechService(env)
const confirmRemove = ref<string | null>(null)

const modes = [
  { value: 'auto', key: 'modeAuto' },
  { value: 'local-only', key: 'modeLocal' },
  { value: 'remote-only', key: 'modeRemote' },
] as const

const languages = [
  { value: 'auto', key: 'languageAuto' },
  { value: 'zh', key: 'languageZh' },
  { value: 'en', key: 'languageEn' },
] as const

const providers = [
  { value: 'openai', key: 'providerOpenai', testId: 'speech-provider-openai' },
  { value: 'xfyun-rtasr', key: 'providerXfyun', testId: 'speech-provider-xfyun' },
] as const

const levelPct = computed(() => Math.min(100, Math.round((service.capture.level ?? 0) * 100)))
const isXfyun = computed(() => service.form.provider === 'xfyun-rtasr')

const SHARE_VISIBLE_SECONDS = 60
const shareConfirming = ref(false)
const shareCanvasRef = ref<HTMLCanvasElement | null>(null)
const shareSeconds = ref(SHARE_VISIBLE_SECONDS)
const shareRenderFailed = ref(false)
let shareTimer: number | null = null

const shareBlockedReason = computed(() => {
  const saved = service.settings.value
  if (!saved) return t('shareNoConfig')
  if (saved.remote.provider === 'xfyun-rtasr') return t('shareUnsupportedProvider')
  if (!saved.remote.endpoint.trim()) return t('shareNoEndpoint')
  if (!service.hasKey.value) return t('shareNoKey')
  return null
})

const shareErrorText = computed(() => {
  const message = service.shareError.value
  if (!message) return null
  if (message.includes('provider-unsupported-on-mobile')) return t('shareErrorUnsupported')
  if (message.includes('provider-not-configured')) return t('shareErrorNotConfigured')
  if (message.includes('invalid-settings')) {
    return t('shareErrorInvalid', {
      message: message.replace(/^invalid-settings:\s*/, ''),
    })
  }
  return t('shareErrorGeneric', { message })
})

function stopShareCountdown(): void {
  if (shareTimer === null) return
  window.clearInterval(shareTimer)
  shareTimer = null
}

function closeShare(): void {
  stopShareCountdown()
  shareConfirming.value = false
  shareRenderFailed.value = false
  service.clearShare()
}

function startShareCountdown(): void {
  stopShareCountdown()
  shareSeconds.value = SHARE_VISIBLE_SECONDS
  shareTimer = window.setInterval(() => {
    shareSeconds.value -= 1
    if (shareSeconds.value <= 0) closeShare()
  }, 1000)
}

async function renderShareQr(): Promise<void> {
  const share = service.remoteShare.value
  const canvas = shareCanvasRef.value
  if (!share || !canvas) return
  if (typeof canvas.getContext !== 'function') return
  try {
    const { modules } = QRCode.create(share.uri, {
      errorCorrectionLevel: QR_ERROR_CORRECTION,
    })
    const plan = planQrCanvas(modules.size, window.devicePixelRatio)
    await QRCode.toCanvas(canvas, share.uri, {
      width: plan.size,
      margin: QR_QUIET_ZONE_MODULES,
      errorCorrectionLevel: QR_ERROR_CORRECTION,
      color: { dark: '#000000', light: '#ffffff' },
    })
    canvas.style.width = `${plan.cssSize}px`
    canvas.style.height = `${plan.cssSize}px`
    shareRenderFailed.value = false
  } catch {
    shareRenderFailed.value = true
  }
}

function onShareStart(): void {
  if (shareBlockedReason.value) return
  service.clearShare()
  shareRenderFailed.value = false
  shareConfirming.value = true
}

async function onShareConfirm(): Promise<void> {
  const ok = await service.createShare()
  if (!ok) return
  shareConfirming.value = false
  startShareCountdown()
}

watch(
  () => service.remoteShare.value?.uri,
  () => void renderShareQr(),
  { flush: 'post' },
)
watch(shareCanvasRef, () => void renderShareQr(), { flush: 'post' })

onBeforeUnmount(() => {
  stopShareCountdown()
  service.clearShare()
})

const localChannelState = computed(() => channelState(service.localChannel.value))
const remoteChannelState = computed(() => channelState(service.remoteChannel.value))
const readinessKey = computed(() => readinessLabelKey(service.remoteChannel.value?.readiness))
const readinessClass = computed(() =>
  service.remoteChannel.value?.readiness === 'ready'
    ? 'speech-badge-ok'
    : service.remoteChannel.value?.readiness === 'not-enabled'
      ? ''
      : 'speech-badge-bad',
)
const formErrorText = computed(() => (service.formError.value ? t(service.formError.value) : null))
const savedText = computed(() => (service.saved.value ? t('saved') : null))
const endpointErrorText = computed(() => {
  const code = service.formError.value
  return code === 'endpointRequired' ||
    code === 'endpointInvalid' ||
    code === 'endpointSchemeInvalid'
    ? t(code)
    : null
})
const apiKeyErrorText = computed(() =>
  service.formError.value === 'apiKeyRequired' || service.formError.value === 'apiKeyInvalid'
    ? t(service.formError.value)
    : null,
)
const appIdErrorText = computed(() =>
  service.formError.value === 'appIdRequired' || service.formError.value === 'appIdInvalid'
    ? t(service.formError.value)
    : null,
)

watch(
  () => [
    service.form.remoteEnabled,
    service.form.provider,
    service.form.endpoint,
    service.form.remoteModel,
    service.form.apiKey,
    service.form.clearKey,
    service.form.xfyunAppId,
    service.form.xfyunApiKey,
    service.form.clearXfyunAppId,
    service.form.clearXfyunApiKey,
    service.form.xfyunLanguage,
  ],
  () => {
    if (service.formError.value) service.formError.value = null
    if (service.saved.value) service.saved.value = false
  },
)

watch(service.settingsFocus, (target) => {
  if (!target) return
  void nextTick(() => {
    if (target === 'endpoint') {
      document.getElementById('speech-endpoint')?.focus()
      return
    }
    if (target === 'credentials') {
      const id = isXfyun.value ? 'speech-xfyun-appid' : 'speech-api-key'
      document.getElementById(id)?.focus()
      return
    }
    const readiness = document.querySelector<HTMLElement>('[data-testid="speech-probe-readiness"]')
    readiness?.scrollIntoView({ block: 'center' })
    readiness?.focus()
  })
})

function modelStatusText(model: ModelInfo): string | null {
  const status = service.modelStatuses[model.id]
  if (!status) return null
  if (status.state === 'downloading' || status.state === 'verifying') {
    return `${t('downloading')} ${formatBytes(status.downloadedBytes)} / ${formatBytes(
      status.totalBytes || model.sizeBytes,
    )}`
  }
  if (status.state === 'installed') return t('modelInstalled')
  if (status.state === 'error') return `${t('downloadFailed')}: ${status.message ?? ''}`
  return null
}

function progressValue(model: ModelInfo): number {
  const status = service.modelStatuses[model.id]
  if (!status) return 0
  return status.totalBytes || model.sizeBytes || 1
}

function progressNow(model: ModelInfo): number {
  return service.modelStatuses[model.id]?.downloadedBytes ?? 0
}

const jobNoSpeech = computed(
  () => service.job.value?.noSpeech === true || service.job.value?.error?.kind === 'no-speech',
)

const jobStateLabel = computed(() => {
  if (!service.job.value) return ''
  return jobNoSpeech.value ? t('jobNoSpeech') : stateLabel(service.job.value.state)
})

const jobStateClass = computed(() => {
  if (jobNoSpeech.value) return 'speech-badge-muted'
  const state = service.job.value?.state
  if (state === 'completed') return 'speech-badge-ok'
  return state === 'failed' ? 'speech-badge-bad' : ''
})

const jobResultText = computed(() => {
  const job = service.job.value
  if (!job) return ''
  if (job.state === 'completed') return job.text ?? ''
  return job.partialText ?? ''
})

const jobPartialIncomplete = computed(
  () => service.job.value?.state === 'failed' && !!service.job.value?.partialText,
)

const captureStateKey = computed(() => sessionStateKey(service.capture.sessionState))

function stateLabel(state: string): string {
  switch (state) {
    case 'completed':
      return t('jobCompleted')
    case 'failed':
      return t('jobFailed')
    case 'cancelled':
      return t('jobCancelled')
    default:
      return t('jobRunning')
  }
}

function sessionStateKey(state: SessionState): string {
  const suffix = state.charAt(0).toUpperCase() + state.slice(1)
  return `sessionState${suffix}`
}

function readinessLabelKey(readiness?: Readiness): string {
  switch (readiness) {
    case 'not-enabled':
      return 'readinessNotEnabled'
    case 'not-configured':
      return 'readinessNotConfigured'
    case 'missing-credentials':
      return 'readinessMissingCredentials'
    case 'clock-unavailable':
      return 'readinessClockUnavailable'
    case 'ready':
      return 'readinessReady'
    case 'last-failed':
      return 'readinessLastFailed'
    default:
      return 'channelUnknown'
  }
}

function errorMessage(kind: string): string {
  const key = `errors.${kind}`
  const text = t(key)
  return text === key ? `${t('errors.unknown')} (${kind})` : text
}

function providerLabel(provider?: string | null): string {
  return provider === 'xfyun-iat' || provider === 'xfyun-rtasr'
    ? t('providerXfyun')
    : t('providerOpenai')
}

function recordProvider(record: { channel: string; provider?: string | null }): string {
  return record.channel === 'remote' ? providerLabel(record.provider) : '—'
}

function channelLabel(channel: string): string {
  return channel === 'local' ? t('channelLocal') : t('channelRemote')
}

function channelState(channel?: ChannelProbe): { label: string; className: string } {
  if (!channel) return { label: t('channelUnknown'), className: '' }
  return channel.available
    ? { label: t('available'), className: 'speech-badge-ok' }
    : { label: t('unavailable'), className: 'speech-badge-bad' }
}

function focusForError(error: FormError): string {
  switch (error) {
    case 'appIdRequired':
    case 'appIdInvalid':
      return 'speech-xfyun-appid'
    case 'apiKeyInvalid':
    case 'apiKeyRequired':
      return isXfyun.value ? 'speech-xfyun-apikey' : 'speech-api-key'
    default:
      return 'speech-endpoint'
  }
}

async function onSubmit(): Promise<void> {
  const ok = await service.save()
  if (ok || !service.formError.value) return
  await nextTick()
  document.getElementById(focusForError(service.formError.value))?.focus()
}

function recordTime(ts: number): string {
  if (!ts) return '—'
  const date = new Date(ts)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function elapsedSeconds(ms?: number): string {
  return Number.isFinite(ms) ? ((ms ?? 0) / 1000).toFixed(1) : '0.0'
}

function isNoSpeech(kind?: string | null): boolean {
  return kind === 'no-speech'
}

function recordError(record: { errorKind?: string | null }): string {
  if (!record.errorKind) return '—'
  return isNoSpeech(record.errorKind) ? t('recordNoSpeech') : record.errorKind
}

function recordCellClass(record: { errorKind?: string | null }): string {
  if (!record.errorKind) return ''
  return isNoSpeech(record.errorKind) ? 'speech-record-muted' : 'speech-record-error'
}

function onRemove(modelId: string): void {
  if (confirmRemove.value === modelId) {
    confirmRemove.value = null
    void service.removeModel(modelId)
    return
  }
  confirmRemove.value = modelId
}

onMounted(() => {
  void service.loadAll()
})
</script>

<template>
  <main class="speech-page" data-testid="speech-page">
    <div class="speech-wrap">
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 id="speech-title" class="text-xl font-semibold" data-testid="speech-title">
            {{ t('title') }}
          </h1>
          <p class="speech-muted mt-1 max-w-3xl">{{ t('subtitle') }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2" aria-live="polite">
          <span
            class="speech-badge"
            :class="localChannelState.className"
            data-testid="speech-channel-local"
          >
            {{ t('channelLocal') }} · {{ localChannelState.label }}
          </span>
          <span
            class="speech-badge"
            :class="remoteChannelState.className"
            data-testid="speech-channel-remote"
          >
            {{ t('channelRemote') }} · {{ remoteChannelState.label }}
          </span>
          <button
            type="button"
            class="speech-btn"
            :disabled="service.loading.value"
            data-testid="speech-refresh"
            @click="service.loadAll"
          >
            {{ t('refresh') }}
          </button>
        </div>
      </header>

      <p v-if="service.loading.value" class="speech-muted speech-loading" role="status">
        <progress class="speech-spinner" :aria-label="t('loading')"></progress>
        <span>{{ t('loading') }}</span>
      </p>
      <p v-if="service.error.value" class="speech-alert" role="alert" data-testid="speech-error">
        {{ t('error') }}: {{ service.error.value }}
      </p>

      <form
        class="flex flex-col gap-4"
        aria-labelledby="speech-title"
        novalidate
        @submit.prevent="onSubmit"
      >
        <p
          v-if="formErrorText"
          id="speech-form-error"
          class="speech-alert"
          role="alert"
          tabindex="-1"
          data-testid="speech-form-error"
        >
          {{ formErrorText }}
        </p>
        <section class="speech-card" data-testid="speech-settings">
          <h2>{{ t('mode') }}</h2>
          <fieldset class="mt-2 border-0 p-0">
            <legend class="sr-only">{{ t('mode') }}</legend>
            <div class="speech-radio-row">
              <label
                v-for="mode in modes"
                :key="mode.value"
                class="speech-choice"
                :for="`mode-${mode.value}`"
              >
                <input
                  :id="`mode-${mode.value}`"
                  v-model="service.form.mode"
                  type="radio"
                  name="speech-mode"
                  :value="mode.value"
                  :data-testid="`speech-mode-${mode.value}`"
                />
                <span>{{ t(mode.key) }}</span>
              </label>
            </div>
          </fieldset>
          <p class="speech-muted mt-2">{{ t('modeHint') }}</p>
        </section>

        <div class="speech-grid-2">
          <section class="speech-card" data-testid="speech-local">
            <div class="flex items-center justify-between gap-3">
              <h2>{{ t('local') }}</h2>
              <label class="speech-switch-row" for="speech-local-enabled">
                <input
                  id="speech-local-enabled"
                  v-model="service.form.localEnabled"
                  class="speech-switch"
                  type="checkbox"
                  role="switch"
                  :aria-checked="service.form.localEnabled"
                  data-testid="speech-local-enabled"
                />
                <span class="speech-muted">{{ t('enabled') }}</span>
              </label>
            </div>
            <p class="speech-muted">{{ t('localHint') }}</p>

            <fieldset class="mt-3 border-0 p-0">
              <legend class="speech-muted mb-2">{{ t('model') }}</legend>
              <div class="flex flex-col gap-2">
                <div
                  v-for="model in service.models.value"
                  :key="model.id"
                  class="speech-choice"
                  :data-testid="`speech-model-${model.id}`"
                >
                  <label
                    class="flex min-w-0 flex-1 cursor-pointer items-start gap-2"
                    :for="`model-${model.id}`"
                  >
                    <input
                      :id="`model-${model.id}`"
                      v-model="service.form.localModel"
                      type="radio"
                      name="speech-model"
                      :value="model.id"
                    />
                    <span class="min-w-0">
                      <span class="flex flex-wrap items-center gap-2">
                        <strong class="text-sm">{{ model.name }}</strong>
                        <span v-if="model.recommended" class="speech-badge">{{
                          t('modelRecommended')
                        }}</span>
                        <span v-if="model.installed" class="speech-badge speech-badge-ok">
                          {{ t('installed') }}
                        </span>
                        <span v-else-if="model.downloading" class="speech-badge">
                          {{ t('downloading') }}
                        </span>
                      </span>
                      <span class="speech-muted block">{{ model.description }}</span>
                      <span class="speech-muted block">
                        {{ t('size') }}: {{ formatBytes(model.sizeBytes) }}
                      </span>
                    </span>
                  </label>
                  <div class="flex shrink-0 flex-col items-end gap-1">
                    <button
                      v-if="!model.installed"
                      type="button"
                      class="speech-btn"
                      :disabled="model.downloading"
                      :data-testid="`speech-download-${model.id}`"
                      @click.stop="service.downloadModel(model.id)"
                    >
                      {{ model.downloading ? t('downloading') : t('download') }}
                    </button>
                    <button
                      v-else
                      type="button"
                      class="speech-btn speech-btn-danger"
                      :data-testid="`speech-remove-${model.id}`"
                      @click.stop="onRemove(model.id)"
                    >
                      {{ confirmRemove === model.id ? t('removeConfirm') : t('remove') }}
                    </button>
                  </div>
                </div>
                <p v-if="service.loading.value" class="speech-muted">{{ t('loading') }}</p>
                <p v-else-if="!service.models.value.length" class="speech-muted">
                  {{ t('noModels') }}
                </p>
              </div>
              <template v-for="model in service.models.value" :key="`progress-${model.id}`">
                <div v-if="model.downloading || service.modelStatuses[model.id]" class="mt-1">
                  <progress
                    v-if="
                      service.modelStatuses[model.id]?.state === 'downloading' ||
                      service.modelStatuses[model.id]?.state === 'verifying'
                    "
                    class="speech-progress"
                    :value="progressNow(model)"
                    :max="progressValue(model)"
                    :aria-label="`${model.name} ${t('downloading')}`"
                  ></progress>
                  <p class="speech-muted">{{ modelStatusText(model) }}</p>
                </div>
              </template>
            </fieldset>

            <fieldset class="mt-3 border-0 p-0">
              <legend class="speech-muted mb-2">{{ t('language') }}</legend>
              <div class="speech-radio-row">
                <label
                  v-for="language in languages"
                  :key="language.value"
                  class="speech-choice"
                  :for="`lang-${language.value}`"
                >
                  <input
                    :id="`lang-${language.value}`"
                    v-model="service.form.language"
                    type="radio"
                    name="speech-language"
                    :value="language.value"
                  />
                  <span>{{ t(language.key) }}</span>
                </label>
              </div>
            </fieldset>
          </section>

          <section class="speech-card" data-testid="speech-remote">
            <div class="flex items-center justify-between gap-3">
              <h2>{{ t('remote') }}</h2>
              <label class="speech-switch-row" for="speech-remote-enabled">
                <input
                  id="speech-remote-enabled"
                  v-model="service.form.remoteEnabled"
                  class="speech-switch"
                  type="checkbox"
                  role="switch"
                  :aria-checked="service.form.remoteEnabled"
                  data-testid="speech-remote-enabled"
                />
                <span class="speech-muted">{{ t('enabled') }}</span>
              </label>
            </div>

            <div class="speech-field">
              <span class="speech-muted">{{ t('provider') }}</span>
              <div class="speech-radio-row" role="radiogroup" :aria-label="t('provider')">
                <label
                  v-for="provider in providers"
                  :key="provider.value"
                  class="speech-choice"
                  :for="`provider-${provider.value}`"
                >
                  <input
                    :id="`provider-${provider.value}`"
                    type="radio"
                    name="speech-provider"
                    :value="provider.value"
                    :checked="service.form.provider === provider.value"
                    :data-testid="provider.testId"
                    @change="service.setProvider(provider.value)"
                  />
                  <span>{{ t(provider.key) }}</span>
                </label>
              </div>
            </div>

            <div class="speech-field">
              <label for="speech-endpoint">
                {{ isXfyun ? t('xfyunEndpoint') : t('endpoint') }}
                <span v-if="service.form.remoteEnabled" class="speech-required" aria-hidden="true"
                  >*</span
                >
              </label>
              <input
                id="speech-endpoint"
                v-model="service.form.endpoint"
                class="speech-input"
                :class="{ 'speech-invalid': !!endpointErrorText }"
                type="url"
                inputmode="url"
                autocomplete="off"
                spellcheck="false"
                :required="service.form.remoteEnabled"
                :aria-invalid="endpointErrorText ? 'true' : 'false'"
                :aria-describedby="
                  endpointErrorText
                    ? 'speech-endpoint-hint speech-endpoint-error'
                    : 'speech-endpoint-hint'
                "
                data-testid="speech-endpoint"
              />
              <span id="speech-endpoint-hint" class="speech-muted">
                {{ isXfyun ? t('xfyunEndpointHint') : t('endpointHint') }}
              </span>
              <span v-if="endpointErrorText" id="speech-endpoint-error" class="speech-field-error">
                {{ endpointErrorText }}
              </span>
            </div>

            <div class="speech-field">
              <label for="speech-remote-model">
                {{ t('remoteModel') }}
                <span v-if="service.form.remoteEnabled" class="speech-required" aria-hidden="true"
                  >*</span
                >
              </label>
              <input
                id="speech-remote-model"
                v-model="service.form.remoteModel"
                class="speech-input"
                type="text"
                autocomplete="off"
                spellcheck="false"
                :required="service.form.remoteEnabled"
                data-testid="speech-remote-model"
              />
            </div>

            <div v-if="!isXfyun" class="speech-field">
              <label for="speech-api-key">
                {{ t('apiKey') }}
                <span
                  v-if="service.form.remoteEnabled && !service.hasKey.value"
                  class="speech-required"
                  aria-hidden="true"
                  >*</span
                >
              </label>
              <input
                id="speech-api-key"
                v-model="service.form.apiKey"
                class="speech-input"
                :class="{ 'speech-invalid': !!apiKeyErrorText }"
                type="password"
                autocomplete="new-password"
                spellcheck="false"
                autocapitalize="none"
                autocorrect="off"
                :required="service.form.remoteEnabled && !service.hasKey.value"
                :placeholder="service.hasKey.value ? t('apiKeySet') : ''"
                :aria-invalid="apiKeyErrorText ? 'true' : 'false'"
                :aria-describedby="
                  apiKeyErrorText
                    ? 'speech-api-key-hint speech-api-key-error'
                    : 'speech-api-key-hint'
                "
                data-testid="speech-api-key"
              />
              <span id="speech-api-key-hint" class="speech-muted">{{ t('apiKeyHint') }}</span>
              <span v-if="apiKeyErrorText" id="speech-api-key-error" class="speech-field-error">
                {{ apiKeyErrorText }}
              </span>
              <button
                v-if="service.hasKey.value"
                type="button"
                class="speech-btn speech-btn-danger mt-2 w-fit"
                :aria-pressed="service.form.clearKey"
                data-testid="speech-api-key-clear"
                @click="service.form.clearKey = !service.form.clearKey"
              >
                {{ t('apiKeyClear') }}
              </button>
            </div>

            <div v-else class="speech-field">
              <span class="speech-muted">{{ t('xfyun') }}</span>
              <p class="speech-muted">{{ t('xfyunHint') }}</p>

              <label for="speech-xfyun-appid">
                {{ t('xfyunAppId') }}
                <span
                  v-if="service.form.remoteEnabled && !service.hasAppId.value"
                  class="speech-required"
                  aria-hidden="true"
                  >*</span
                >
              </label>
              <input
                id="speech-xfyun-appid"
                v-model="service.form.xfyunAppId"
                class="speech-input"
                :class="{ 'speech-invalid': !!appIdErrorText }"
                type="text"
                autocomplete="off"
                spellcheck="false"
                autocapitalize="none"
                autocorrect="off"
                :required="service.form.remoteEnabled && !service.hasAppId.value"
                :placeholder="service.hasAppId.value ? t('xfyunAppIdSet') : ''"
                :aria-invalid="appIdErrorText ? 'true' : 'false'"
                :aria-describedby="appIdErrorText ? 'speech-xfyun-appid-error' : undefined"
                data-testid="speech-xfyun-appid"
              />
              <span v-if="appIdErrorText" id="speech-xfyun-appid-error" class="speech-field-error">
                {{ appIdErrorText }}
              </span>
              <button
                v-if="service.hasAppId.value"
                type="button"
                class="speech-btn speech-btn-danger mt-1 w-fit"
                :aria-pressed="service.form.clearXfyunAppId"
                data-testid="speech-xfyun-appid-clear"
                @click="service.form.clearXfyunAppId = !service.form.clearXfyunAppId"
              >
                {{ t('credentialClear') }}
              </button>

              <label class="mt-2" for="speech-xfyun-apikey">
                {{ t('xfyunApiKey') }}
                <span
                  v-if="service.form.remoteEnabled && !service.hasApiKey.value"
                  class="speech-required"
                  aria-hidden="true"
                  >*</span
                >
              </label>
              <input
                id="speech-xfyun-apikey"
                v-model="service.form.xfyunApiKey"
                class="speech-input"
                :class="{ 'speech-invalid': !!apiKeyErrorText }"
                type="password"
                autocomplete="new-password"
                spellcheck="false"
                autocapitalize="none"
                autocorrect="off"
                :required="service.form.remoteEnabled && !service.hasApiKey.value"
                :placeholder="service.hasApiKey.value ? t('xfyunApiKeySet') : ''"
                :aria-invalid="apiKeyErrorText ? 'true' : 'false'"
                :aria-describedby="apiKeyErrorText ? 'speech-xfyun-apikey-error' : undefined"
                data-testid="speech-xfyun-apikey"
              />
              <span
                v-if="apiKeyErrorText"
                id="speech-xfyun-apikey-error"
                class="speech-field-error"
              >
                {{ apiKeyErrorText }}
              </span>
              <button
                v-if="service.hasApiKey.value"
                type="button"
                class="speech-btn speech-btn-danger mt-1 w-fit"
                :aria-pressed="service.form.clearXfyunApiKey"
                data-testid="speech-xfyun-apikey-clear"
                @click="service.form.clearXfyunApiKey = !service.form.clearXfyunApiKey"
              >
                {{ t('credentialClear') }}
              </button>
            </div>

            <div v-if="isXfyun" class="speech-field">
              <fieldset class="border-0 p-0">
                <legend class="speech-muted mb-2">{{ t('xfyunLanguage') }}</legend>
                <div class="speech-radio-row">
                  <label
                    v-for="language in languages"
                    :key="`xfyun-${language.value}`"
                    class="speech-choice"
                    :for="`xfyun-${language.value}`"
                  >
                    <input
                      :id="`xfyun-${language.value}`"
                      v-model="service.form.xfyunLanguage"
                      type="radio"
                      name="speech-xfyun-language"
                      :value="language.value"
                    />
                    <span>{{ t(language.key) }}</span>
                  </label>
                </div>
              </fieldset>
            </div>

            <div class="speech-share" data-testid="speech-share">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 class="font-semibold">{{ t('shareTitle') }}</h3>
                  <p class="speech-muted">{{ t('shareHint') }}</p>
                  <p class="speech-muted">{{ t('shareSavedHint') }}</p>
                </div>
                <button
                  type="button"
                  class="speech-btn"
                  :disabled="!!shareBlockedReason || service.shareBusy.value"
                  data-testid="speech-share-create"
                  @click="onShareStart"
                >
                  {{ t('shareAction') }}
                </button>
              </div>
              <p v-if="shareBlockedReason" class="speech-muted" data-testid="speech-share-blocked">
                {{ shareBlockedReason }}
              </p>

              <div
                v-if="shareConfirming"
                class="speech-share-confirm"
                data-testid="speech-share-confirm-box"
              >
                <p class="speech-field-error" role="alert">{{ t('shareRisk') }}</p>
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class="speech-btn speech-btn-primary"
                    :disabled="service.shareBusy.value"
                    data-testid="speech-share-confirm"
                    @click="onShareConfirm"
                  >
                    {{ service.shareBusy.value ? t('saving') : t('shareConfirm') }}
                  </button>
                  <button
                    type="button"
                    class="speech-btn"
                    :disabled="service.shareBusy.value"
                    @click="closeShare"
                  >
                    {{ t('shareCancel') }}
                  </button>
                </div>
              </div>

              <p
                v-if="shareErrorText"
                class="speech-field-error"
                role="alert"
                data-testid="speech-share-error"
              >
                {{ shareErrorText }}
              </p>
              <p
                v-if="shareRenderFailed"
                class="speech-field-error"
                role="alert"
                data-testid="speech-share-render-error"
              >
                {{ t('shareRenderFailed') }}
              </p>

              <div
                v-if="service.remoteShare.value"
                class="speech-share-qr"
                data-testid="speech-share-qr"
              >
                <canvas ref="shareCanvasRef" class="speech-share-canvas"></canvas>
                <dl class="speech-share-meta">
                  <dt>{{ t('shareEndpoint') }}</dt>
                  <dd>{{ service.remoteShare.value.endpoint }}</dd>
                  <dt>{{ t('shareModel') }}</dt>
                  <dd>{{ service.remoteShare.value.model }}</dd>
                  <dt>{{ t('shareLanguage') }}</dt>
                  <dd>{{ service.remoteShare.value.language }}</dd>
                </dl>
                <p v-if="service.remoteShare.value.insecureHttp" class="speech-field-error">
                  {{ t('shareInsecure') }}
                </p>
                <p class="speech-muted" role="status">
                  {{ t('shareExpires', { seconds: shareSeconds }) }}
                </p>
                <button
                  type="button"
                  class="speech-btn"
                  data-testid="speech-share-close"
                  @click="closeShare"
                >
                  {{ t('shareClose') }}
                </button>
              </div>
            </div>

            <p class="speech-muted mt-2" tabindex="-1" data-testid="speech-probe-readiness">
              {{ t('probeReadiness') }}:
              <span class="speech-badge" :class="readinessClass">{{ t(readinessKey) }}</span>
            </p>
          </section>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            class="speech-btn speech-btn-primary"
            :disabled="service.busy.value"
            data-testid="speech-save"
          >
            {{ service.busy.value ? t('saving') : t('save') }}
          </button>
          <span v-if="savedText" class="speech-ok" role="status" data-testid="speech-save-status">
            {{ savedText }}
          </span>
        </div>
      </form>

      <section class="speech-card" data-testid="speech-diagnostics">
        <h2>{{ t('diagnostics') }}</h2>
        <p class="speech-muted">{{ t('diagnosticsHint') }}</p>
        <p v-if="isXfyun && service.form.remoteEnabled" class="speech-muted">
          {{ t('remoteRecordingHint') }}
        </p>
        <div class="mt-2 flex flex-wrap items-center gap-2">
          <button
            v-if="!service.recording.value"
            type="button"
            class="speech-btn speech-btn-primary"
            data-testid="speech-record-start"
            @click="service.startCapture"
          >
            {{ t('recordStart') }}
          </button>
          <template v-else>
            <button
              type="button"
              class="speech-btn speech-btn-primary"
              data-testid="speech-record-stop"
              @click="service.stopCapture"
            >
              {{ t('recordStop') }}
            </button>
            <button
              type="button"
              class="speech-btn"
              data-testid="speech-record-abort"
              @click="service.abortCapture"
            >
              {{ t('recordAbort') }}
            </button>
            <span class="speech-badge speech-badge-bad">{{ t('recording') }}</span>
          </template>
        </div>

        <div v-if="service.recording.value" class="mt-3">
          <div class="speech-muted mb-1">
            {{ t('captured') }}: {{ formatBytes(service.capture.bytes) }} · {{ t('level') }}
          </div>
          <div
            class="speech-level"
            role="progressbar"
            :aria-valuenow="levelPct"
            aria-valuemin="0"
            aria-valuemax="100"
          >
            <span :style="{ width: `${levelPct}%` }"></span>
          </div>
        </div>

        <div
          v-if="
            service.capture.provider === 'xfyun-rtasr' &&
            (service.recording.value ||
              service.capture.sessionState === 'failed' ||
              service.capture.sessionState === 'cancelled' ||
              service.capture.sessionState === 'completed')
          "
          class="mt-3 flex flex-col gap-2"
        >
          <div class="speech-muted">{{ t('partialText') }}</div>
          <div class="speech-result" data-testid="speech-partial-text" aria-live="polite">
            <template v-if="service.capture.committedText || service.capture.tentativeText">
              <span v-if="service.capture.committedText" data-testid="speech-committed-text">{{
                service.capture.committedText
              }}</span>
              <span
                v-if="service.capture.tentativeText"
                class="speech-tentative"
                data-testid="speech-tentative-text"
                >{{ service.capture.tentativeText }}</span
              >
            </template>
            <template v-else-if="service.capture.partialText">
              <span data-testid="speech-partial-text-fallback">{{
                service.capture.partialText
              }}</span>
            </template>
            <template v-else>{{ t('noResult') }}</template>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="speech-badge" data-testid="speech-session-state">
              {{ t('sessionState') }} · {{ t(captureStateKey) }}
            </span>
          </div>
          <p v-if="service.capture.error" class="speech-alert" role="alert">
            {{ errorMessage(service.capture.error.kind) }}
          </p>
          <p
            v-if="service.job.value?.state === 'failed' && service.job.value.retryable === false"
            class="speech-muted"
          >
            {{ t('replayUnavailable') }}
          </p>
        </div>

        <div v-if="service.job.value" class="mt-3 flex flex-col gap-2" data-testid="speech-job">
          <div class="flex flex-wrap items-center gap-2">
            <span class="speech-badge" :class="jobStateClass">
              {{ jobStateLabel }}
            </span>
            <span class="speech-badge">{{ channelLabel(service.job.value.channel) }}</span>
            <span v-if="service.job.value.channel === 'remote'" class="speech-badge">
              {{ providerLabel(service.job.value.provider) }}
            </span>
            <span v-if="service.job.value.modelId" class="speech-badge">{{
              service.job.value.modelId
            }}</span>
            <span class="speech-muted"
              >{{ elapsedSeconds(service.job.value.elapsedMs) }} {{ t('seconds') }}</span
            >
            <button
              v-if="service.job.value.state === 'running'"
              type="button"
              class="speech-btn"
              data-testid="speech-job-cancel"
              @click="service.cancelJob"
            >
              {{ t('cancelJob') }}
            </button>
          </div>
          <p
            v-if="service.job.value.error"
            class="speech-alert"
            :class="{ 'speech-alert-muted': jobNoSpeech }"
            :role="jobNoSpeech ? 'status' : 'alert'"
            :data-testid="jobNoSpeech ? 'speech-job-no-speech' : 'speech-job-error'"
          >
            <template v-if="jobNoSpeech">{{ t('noSpeechHint') }}</template>
            <template v-else>{{ errorMessage(service.job.value.error.kind) }}</template>
          </p>
          <p
            v-if="jobPartialIncomplete"
            class="speech-alert speech-alert-muted"
            role="status"
            data-testid="speech-partial-incomplete"
          >
            {{ t('partialIncomplete') }}
          </p>
          <div class="speech-result" data-testid="speech-result">
            {{ jobResultText || t('noResult') }}
          </div>
          <div
            v-if="service.job.value.retryable || service.job.value.replayAvailable"
            class="flex flex-wrap items-center gap-2"
          >
            <button
              v-if="service.job.value.retryable"
              type="button"
              class="speech-btn speech-btn-primary"
              data-testid="speech-replay-retry"
              @click="service.retryJob"
            >
              {{ t('retryRecognition') }}
            </button>
            <button
              v-if="service.job.value.replayAvailable"
              type="button"
              class="speech-btn"
              data-testid="speech-replay-clear"
              @click="service.clearReplay"
            >
              {{ t('clearAudio') }}
            </button>
            <span class="speech-muted">{{ t('retrySameProvider') }}</span>
          </div>
        </div>
        <p v-else class="speech-muted mt-3">{{ t('noResult') }}</p>
      </section>

      <section class="speech-card" data-testid="speech-records">
        <div class="flex items-center justify-between gap-3">
          <h2>{{ t('records') }}</h2>
          <button
            type="button"
            class="speech-btn"
            data-testid="speech-records-refresh"
            @click="service.loadRecords"
          >
            {{ t('refresh') }}
          </button>
        </div>
        <p class="speech-muted">{{ t('recordsHint') }}</p>
        <div
          v-if="service.records.value.length"
          class="speech-records-wrap mt-2"
          tabindex="0"
          role="region"
          :aria-label="t('records')"
        >
          <table class="speech-records">
            <caption class="sr-only">
              {{
                t('records')
              }}
            </caption>
            <thead>
              <tr>
                <th scope="col">{{ t('recordTime') }}</th>
                <th scope="col">{{ t('recordChannel') }}</th>
                <th scope="col">{{ t('recordProvider') }}</th>
                <th scope="col">{{ t('recordModel') }}</th>
                <th scope="col">{{ t('recordBytes') }}</th>
                <th scope="col">{{ t('recordChars') }}</th>
                <th scope="col">{{ t('recordElapsed') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in service.records.value" :key="record.id">
                <td>
                  <span class="speech-cell-label">{{ t('recordTime') }}</span>
                  <span class="speech-cell-value">{{ recordTime(record.createdAt) }}</span>
                </td>
                <td>
                  <span class="speech-cell-label">{{ t('recordChannel') }}</span>
                  <span class="speech-cell-value">{{ channelLabel(record.channel) }}</span>
                </td>
                <td>
                  <span class="speech-cell-label">{{ t('recordProvider') }}</span>
                  <span class="speech-cell-value">{{ recordProvider(record) }}</span>
                </td>
                <td>
                  <span class="speech-cell-label">{{ t('recordModel') }}</span>
                  <span class="speech-cell-value speech-record-model" :title="record.modelId">
                    {{ record.modelId }}
                  </span>
                </td>
                <td>
                  <span class="speech-cell-label">{{ t('recordBytes') }}</span>
                  <span class="speech-cell-value">{{ formatBytes(record.audioBytes) }}</span>
                </td>
                <td>
                  <span class="speech-cell-label">{{ t('recordChars') }}</span>
                  <span class="speech-cell-value">{{ record.textChars }}</span>
                </td>
                <td :class="recordCellClass(record)">
                  <span class="speech-cell-label">{{ t('recordElapsed') }}</span>
                  <span class="speech-cell-value">
                    {{ elapsedSeconds(record.elapsedMs) }} {{ t('seconds') }}
                    <span
                      v-if="record.errorKind"
                      class="speech-record-error-kind"
                      :class="{ 'speech-record-muted-kind': isNoSpeech(record.errorKind) }"
                      :title="recordError(record)"
                    >
                      {{ recordError(record) }}
                    </span>
                  </span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="speech-muted mt-2">{{ t('emptyRecords') }}</p>
      </section>
    </div>
  </main>
</template>
