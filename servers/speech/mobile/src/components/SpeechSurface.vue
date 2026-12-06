<script setup lang="ts">
/**
 * 语音服务运行面（移动端）
 *
 * 五项信息：就绪状态与缺失项、远端配置、凭据存在性、识别记录、常驻的
 * "本地识别不可用"说明。页面内录音测试只做宿主 WebView 麦克风采集，识别
 * 通道选择、重采样、PCM16 / WAV 编码与实时文本合并全部在语音服务 Rust 层；
 * 识别本身仍由其他应用经跨应用调用面发起。
 */
import { computed, inject, nextTick, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { useSpeechService } from '../composables/useSpeechService'
import type { RecordEntry, SaveOutcome, SettingsView } from '../composables/useSpeechService'
import { useSpeechTest } from '../composables/useSpeechTest'
import { credentialKeyPersisted, cryptoInitError } from '../activation'
import ScanPanel from './ScanPanel.vue'
import type { SpeechRemoteShare } from '../utils/speechShare'
import { displayError, isKnownErrorKind } from '../utils/errors'
import { formatBytes, formatElapsed, formatTimestamp } from '../utils/format'
import {
  ADAPTERS,
  LANGUAGES,
  PROVIDERS,
  XFYUN_DEFAULT_ENDPOINT,
  XFYUN_DEFAULT_MODEL,
  validateApiKey,
  validateDraft,
  validateXfyunApiKey,
  validateXfyunAppId,
  type DraftField,
  type DraftIssue,
  type Provider,
} from '../utils/validation'

const NAMESPACE = 'com.wasmnest.speech'
const { t, locale } = useI18n()
const tx = (key: string, params?: Record<string, unknown>): string =>
  t(`${NAMESPACE}.${key}`, params ?? {})

const context = inject<PluginContext>('pluginContext')
if (!context) throw new Error('pluginContext missing: speech surface requires host injection')

const service = useSpeechService(context)
const {
  view,
  records,
  loading,
  saving,
  probing,
  error: pageError,
  recordsError,
  readiness,
  credentialState,
} = service

const {
  phase: testPhase,
  elapsedSeconds: testElapsedSeconds,
  level: testLevel,
  text: testText,
  committedText: testCommittedText,
  tentativeText: testTentativeText,
  error: testErrorState,
  elapsedMs: testElapsedMs,
  autoStopped: testAutoStopped,
  start: startTest,
  stop: stopTest,
  cancel: cancelTest,
} = useSpeechTest(context)

const draft = reactive({
  enabled: false,
  provider: 'xfyun-rtasr' as Provider,
  adapter: 'openai-compatible',
  endpoint: XFYUN_DEFAULT_ENDPOINT,
  model: XFYUN_DEFAULT_MODEL,
  language: 'auto',
  xfyunLanguage: 'auto',
  contextPrompt: '',
  allowInsecure: false,
})

const apiKeyDraft = ref('')
const xfyunAppIdDraft = ref('')
const xfyunApiKeyDraft = ref('')
const initialized = ref(false)
let draftDirty = false
const issues = ref<DraftIssue[]>([])
const submitError = ref<string | null>(null)
const submitDetail = ref<string | null>(null)
const saved = ref(false)
const cleared = ref(false)
const scanning = ref(false)
const pendingImport = ref<SpeechRemoteShare | null>(null)
const importing = ref(false)
const imported = ref(false)
const importErrorText = ref<string | null>(null)

const endpointRef = ref<HTMLInputElement | null>(null)
const modelRef = ref<HTMLInputElement | null>(null)
const apiKeyRef = ref<HTMLInputElement | null>(null)
const xfyunAppIdRef = ref<HTMLInputElement | null>(null)
const xfyunApiKeyRef = ref<HTMLInputElement | null>(null)

const adapterOptions = ADAPTERS.map((value) => ({ value, key: `adapter.${value}` }))
const languageOptions = LANGUAGES.map((value) => ({ value, key: `language.${value}` }))
const providerOptions = PROVIDERS.map((value) => ({ value, key: `provider.${value}` }))
const isXfyun = computed(() => draft.provider === 'xfyun-rtasr')

const readinessLabel = computed(() =>
  readiness.value?.ready ? tx('status.ready') : tx('status.notReady'),
)
const reasons = computed(() => readiness.value?.reasons ?? [])
const credentialLabel = computed(() => tx(`credential.${credentialState.value}`))
const credentialRequired = computed(() => draft.enabled && credentialState.value !== 'set')
const credentialHint = computed(() => {
  if (isXfyun.value) {
    return tx(
      credentialState.value === 'unreadable' ? 'credential.unreadableHint' : 'credential.xfyunHint',
    )
  }
  return tx(
    credentialState.value === 'unreadable' ? 'credential.unreadableHint' : 'credential.apiKeyHint',
  )
})
const httpEndpoint = computed(() => draft.endpoint.trim().toLowerCase().startsWith('http://'))
const formErrorText = computed(() => {
  const first = issues.value[0]
  return first ? tx(first.key) : submitError.value
})
const pageErrorText = computed(() =>
  pageError.value ? displayError(pageError.value.kind, pageError.value.message) : null,
)
const recordsErrorText = computed(() =>
  recordsError.value ? displayError(recordsError.value.kind, recordsError.value.message) : null,
)
const testErrorText = computed(() => {
  const current = testErrorState.value
  if (!current) return null
  const localKeys: Record<string, string> = {
    'mic-permission': 'test.micPermission',
    'mic-unavailable': 'test.micUnavailable',
    'mic-unsupported': 'test.micUnsupported',
    'mic-failed': 'test.micFailed',
    'no-audio': 'test.noAudio',
    'test-timeout': 'test.timeout',
  }
  const key = localKeys[current.kind]
  if (key) return { text: tx(key), detail: current.message || null }
  const display = displayError(current.kind, current.message)
  return { text: tx(display.messageKey), detail: display.detail }
})
const testBusy = computed(
  () => testPhase.value === 'recording' || testPhase.value === 'transcribing',
)
const testStartDisabled = computed(() => !initialized.value || saving.value || testBusy.value)
const testLevelPct = computed(() => Math.min(100, Math.round(testLevel.value * 100)))

function syncFromView(payload: SettingsView | null): void {
  if (!payload) return
  const remote = payload.settings.remote
  draft.enabled = remote.enabled
  draft.provider = (PROVIDERS as readonly string[]).includes(remote.provider)
    ? (remote.provider as Provider)
    : 'xfyun-rtasr'
  draft.adapter = ADAPTERS.includes(remote.adapter as (typeof ADAPTERS)[number])
    ? remote.adapter
    : 'openai-compatible'
  draft.endpoint = remote.endpoint
  draft.model = remote.model
  draft.language = LANGUAGES.includes(remote.language as (typeof LANGUAGES)[number])
    ? remote.language
    : 'auto'
  draft.xfyunLanguage = LANGUAGES.includes(remote.xfyun?.language as (typeof LANGUAGES)[number])
    ? remote.xfyun.language
    : 'auto'
  draft.contextPrompt = remote.contextPrompt
  draft.allowInsecure = remote.allowInsecure
}

function onProviderChange(provider: Provider): void {
  if (draft.provider === provider) return
  draft.provider = provider
  if (provider === 'xfyun-rtasr') {
    if (!draft.endpoint.trim() || /^https?:\/\//i.test(draft.endpoint)) {
      draft.endpoint = XFYUN_DEFAULT_ENDPOINT
    }
    if (!draft.model.trim() || draft.model.trim() === 'whisper-1') {
      draft.model = XFYUN_DEFAULT_MODEL
    }
    return
  }
  if (draft.endpoint === XFYUN_DEFAULT_ENDPOINT) draft.endpoint = ''
  if (draft.model.trim() === 'rtasr') draft.model = 'whisper-1'
}

function issueFor(field: DraftField): DraftIssue | undefined {
  return issues.value.find((issue) => issue.field === field)
}

function errorId(field: DraftField): string {
  return `speech-${field}-error`
}

function describedBy(field: DraftField, hintId: string): string {
  return issueFor(field) ? `${hintId} ${errorId(field)}` : hintId
}

function clearIssue(field: DraftField): void {
  if (!issueFor(field)) return
  issues.value = issues.value.filter((issue) => issue.field !== field)
}

function clearFeedback(): void {
  submitError.value = null
  submitDetail.value = null
  saved.value = false
  cleared.value = false
}

function markDraftDirty(): void {
  draftDirty = true
  clearFeedback()
}

function showError(outcome: Extract<SaveOutcome, { ok: false }>): void {
  const display = displayError(outcome.error.kind, outcome.error.message)
  submitError.value = tx(display.messageKey)
  submitDetail.value = display.detail
}

async function focusFirstIssue(): Promise<void> {
  await nextTick()
  const first = issues.value[0]
  if (!first) return
  const target =
    first.field === 'endpoint'
      ? endpointRef.value
      : first.field === 'model'
        ? modelRef.value
        : first.field === 'apiKey'
          ? isXfyun.value
            ? xfyunApiKeyRef.value
            : apiKeyRef.value
          : first.field === 'appId'
            ? xfyunAppIdRef.value
            : null
  target?.focus()
}

async function onSave(): Promise<void> {
  clearFeedback()
  const next = validateDraft(draft)
  if (isXfyun.value) {
    if (
      credentialRequired.value &&
      (xfyunAppIdDraft.value.trim() === '' || xfyunApiKeyDraft.value.trim() === '')
    ) {
      next.push({ field: 'appId', key: 'validation.xfyunCredentialsRequired' })
    } else {
      const appIdIssue = validateXfyunAppId(xfyunAppIdDraft.value)
      if (appIdIssue) next.push({ field: 'appId', key: appIdIssue })
      const apiKeyIssue = validateXfyunApiKey(xfyunApiKeyDraft.value)
      if (apiKeyIssue) next.push({ field: 'apiKey', key: apiKeyIssue })
    }
  } else if (credentialRequired.value && apiKeyDraft.value.trim() === '') {
    next.push({ field: 'apiKey', key: 'validation.apiKeyRequired' })
  } else {
    const apiKeyIssue = validateApiKey(apiKeyDraft.value)
    if (apiKeyIssue) next.push({ field: 'apiKey', key: apiKeyIssue })
  }
  issues.value = next
  if (next.length > 0) {
    await focusFirstIssue()
    return
  }
  const result = await service.save({
    ...draft,
    apiKey: apiKeyDraft.value === '' ? undefined : apiKeyDraft.value,
    xfyunAppId: xfyunAppIdDraft.value === '' ? undefined : xfyunAppIdDraft.value,
    xfyunApiKey: xfyunApiKeyDraft.value === '' ? undefined : xfyunApiKeyDraft.value,
  })
  if (!result.ok) {
    showError(result)
    return
  }
  apiKeyDraft.value = ''
  xfyunAppIdDraft.value = ''
  xfyunApiKeyDraft.value = ''
  draftDirty = false
  syncFromView(view.value)
  saved.value = true
  await service.loadRecords()
}

async function onClearCredential(): Promise<void> {
  clearFeedback()
  const result = await service.clearCredential()
  if (!result.ok) {
    showError(result)
    return
  }
  apiKeyDraft.value = ''
  xfyunAppIdDraft.value = ''
  xfyunApiKeyDraft.value = ''
  cleared.value = true
}

async function onProbe(): Promise<void> {
  clearFeedback()
  const result = await service.probe()
  if (!result.ok) showError(result)
}

async function onRetry(): Promise<void> {
  await service.loadAll()
  if (!draftDirty) syncFromView(view.value)
  initialized.value = view.value !== null
}

async function onTestStart(): Promise<void> {
  if (testStartDisabled.value) return
  await startTest()
}

async function onTestStop(): Promise<void> {
  await stopTest()
  await service.loadRecords()
}

function onTestCancel(): void {
  cancelTest()
}

function openScan(): void {
  if (!initialized.value || saving.value) return
  importErrorText.value = null
  imported.value = false
  scanning.value = true
}

function closeScan(): void {
  scanning.value = false
}

function onScanned(share: SpeechRemoteShare): void {
  scanning.value = false
  importErrorText.value = null
  imported.value = false
  pendingImport.value = share
}

function cancelImport(): void {
  pendingImport.value = null
}

async function onImportConfirm(): Promise<void> {
  const share = pendingImport.value
  if (!share || importing.value) return
  clearFeedback()
  importing.value = true
  importErrorText.value = null
  try {
    const xfyunImport = share.provider === 'xfyun-rtasr'
    const result = await service.save({
      enabled: true,
      provider: share.provider,
      adapter: share.adapter,
      endpoint: share.endpoint,
      model: share.model,
      language: share.language,
      xfyunLanguage: share.language,
      contextPrompt: share.contextPrompt,
      allowInsecure: share.allowInsecure,
      apiKey: xfyunImport || share.apiKey === '' ? undefined : share.apiKey,
      clearApiKey: !xfyunImport && share.apiKey === '',
      xfyunAppId: xfyunImport ? share.appId : undefined,
      xfyunApiKey: xfyunImport && share.apiKey !== '' ? share.apiKey : undefined,
      clearXfyunCredentials: xfyunImport && share.apiKey === '' && share.appId === '',
    })
    if (!result.ok) {
      const display = displayError(result.error.kind, result.error.message)
      importErrorText.value = `${tx(display.messageKey)}${
        display.detail ? ` ${display.detail}` : ''
      }`
      return
    }
    pendingImport.value = null
    imported.value = true
    saved.value = true
    issues.value = []
    apiKeyDraft.value = ''
    draftDirty = false
    syncFromView(view.value)
    await service.loadRecords()
  } finally {
    importing.value = false
  }
}

function recordTime(record: RecordEntry): string {
  return record.createdAt > 0
    ? formatTimestamp(record.createdAt, locale.value)
    : tx('records.unknownTime')
}

function recordLanguage(record: RecordEntry): string {
  return record.language ?? tx('records.unknownLanguage')
}

function recordCaller(record: RecordEntry): string {
  return record.caller ?? tx('records.noCaller')
}

function recordResult(record: RecordEntry): string {
  if (!record.errorKind) return tx('records.success')
  return isKnownErrorKind(record.errorKind)
    ? tx(`error.kind.${record.errorKind}`)
    : record.errorKind
}

onMounted(async () => {
  await service.loadAll()
  if (!draftDirty) syncFromView(view.value)
  initialized.value = view.value !== null
})
</script>

<template>
  <main class="speech" data-testid="mobile-speech-surface">
    <header class="head">
      <h1>{{ tx('title') }}</h1>
      <p class="sub">{{ tx('subtitle') }}</p>
    </header>

    <p v-if="cryptoInitError" class="banner banner-bad" role="alert">
      <strong>{{ tx('validation.keyNotReady') }}</strong>
      <span class="banner-detail">{{ cryptoInitError }}</span>
    </p>

    <p v-if="pageErrorText" class="banner banner-bad" role="alert">
      <strong>{{ tx(pageErrorText.messageKey) }}</strong>
      <span class="banner-detail">{{ pageErrorText.detail }}</span>
      <button type="button" class="link-btn" data-testid="mobile-speech-retry" @click="onRetry">
        {{ tx('error.retry') }}
      </button>
    </p>

    <section class="card" aria-labelledby="speech-status-heading">
      <div class="card-head">
        <h2 id="speech-status-heading">{{ tx('status.title') }}</h2>
        <button
          type="button"
          class="ghost-btn"
          data-testid="mobile-speech-probe"
          :disabled="probing"
          @click="onProbe"
        >
          {{ probing ? tx('status.probing') : tx('status.probe') }}
        </button>
      </div>
      <p :class="['badge', readiness?.ready ? 'badge-ok' : 'badge-bad']">
        {{ readinessLabel }}
      </p>
      <ul v-if="reasons.length > 0" class="reasons">
        <li v-for="reason in reasons" :key="reason">{{ tx(`reason.${reason}`) }}</li>
      </ul>
      <div class="local-note" data-testid="mobile-speech-local-unavailable">
        <strong>{{ tx('localUnavailable.title') }}</strong>
        <p>{{ tx('localUnavailable.note') }}</p>
      </div>
    </section>

    <section class="card" data-testid="mobile-speech-import">
      <div class="card-head">
        <h2>{{ tx('import.title') }}</h2>
        <button
          type="button"
          class="ghost-btn"
          data-testid="mobile-speech-import-scan"
          :disabled="!initialized || saving"
          @click="openScan"
        >
          {{ tx('import.scan') }}
        </button>
      </div>
      <p class="hint">{{ tx('import.hint') }}</p>
      <p v-if="imported" class="ok-msg" role="status" data-testid="mobile-speech-imported">
        {{ tx('import.imported') }}
      </p>
      <p
        v-if="importErrorText"
        class="banner banner-bad"
        role="alert"
        data-testid="mobile-speech-import-error"
      >
        {{ importErrorText }}
      </p>

      <div v-if="pendingImport" class="import-preview" data-testid="mobile-speech-import-preview">
        <h3>{{ tx('import.previewTitle') }}</h3>
        <p class="hint">{{ tx('import.overwriteHint') }}</p>
        <dl class="import-meta">
          <div>
            <dt>{{ tx('import.provider') }}</dt>
            <dd>{{ tx(`provider.${pendingImport.provider}`) }}</dd>
          </div>
          <div>
            <dt>{{ tx('import.endpoint') }}</dt>
            <dd>{{ pendingImport.endpoint }}</dd>
          </div>
          <div>
            <dt>{{ tx('import.model') }}</dt>
            <dd>{{ pendingImport.model }}</dd>
          </div>
          <div>
            <dt>{{ tx('import.language') }}</dt>
            <dd>{{ tx(`language.${pendingImport.language}`) }}</dd>
          </div>
          <div>
            <dt>{{ tx('import.hasKey') }}</dt>
            <dd>
              {{ pendingImport.apiKey ? tx('import.keyIncluded') : tx('import.noKey') }}
            </dd>
          </div>
        </dl>
        <p v-if="pendingImport.allowInsecure" class="import-warning" role="alert">
          {{ tx('import.insecure') }}
        </p>
        <div class="import-actions">
          <button
            type="button"
            class="primary-btn"
            data-testid="mobile-speech-import-confirm"
            :disabled="importing || saving"
            @click="onImportConfirm"
          >
            {{ importing ? tx('import.importing') : tx('import.confirm') }}
          </button>
          <button type="button" class="ghost-btn" :disabled="importing" @click="cancelImport">
            {{ tx('import.cancel') }}
          </button>
        </div>
      </div>
    </section>

    <form class="card" novalidate :aria-busy="loading" @submit.prevent="onSave">
      <fieldset
        class="settings-fields"
        :disabled="!initialized || saving"
        @input="markDraftDirty"
        @change="markDraftDirty"
      >
        <legend class="sr-only">{{ tx('title') }}</legend>
        <p
          v-if="formErrorText"
          id="speech-form-error"
          class="banner banner-bad"
          role="alert"
          tabindex="-1"
          data-testid="mobile-speech-form-error"
        >
          {{ formErrorText }}
          <span v-if="submitDetail" class="banner-detail">{{ submitDetail }}</span>
        </p>
        <p v-if="!initialized && loading" class="hint" role="status">{{ tx('status.probing') }}</p>

        <fieldset class="group">
          <legend>{{ tx('provider.title') }}</legend>
          <div class="segmented" data-testid="mobile-speech-provider">
            <label v-for="option in providerOptions" :key="option.value" class="segment">
              <input
                v-model="draft.provider"
                type="radio"
                name="speech-provider"
                :value="option.value"
                @change="onProviderChange(option.value)"
              />
              <span>{{ tx(option.key) }}</span>
            </label>
          </div>

          <label class="check">
            <input
              v-model="draft.enabled"
              type="checkbox"
              data-testid="mobile-speech-enabled"
              aria-describedby="speech-enabled-hint"
            />
            <span>
              {{ tx('enabled.label') }}
              <small id="speech-enabled-hint">{{ tx('enabled.hint') }}</small>
            </span>
          </label>
        </fieldset>

        <fieldset v-if="!isXfyun" class="group">
          <legend>{{ tx('adapter.title') }}</legend>
          <div class="segmented">
            <label v-for="option in adapterOptions" :key="option.value" class="segment">
              <input
                v-model="draft.adapter"
                type="radio"
                name="speech-adapter"
                :value="option.value"
              />
              <span>{{ tx(option.key) }}</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="group">
          <legend>{{ tx('connection.title') }}</legend>

          <div class="field" :class="{ invalid: !!issueFor('endpoint') }">
            <label for="speech-endpoint">
              {{ tx('endpoint.label') }} <span class="required-mark" aria-hidden="true">*</span>
            </label>
            <p id="speech-endpoint-hint" class="hint">
              {{ isXfyun ? tx('endpoint.xfyunHint') : tx('endpoint.hint') }}
            </p>
            <input
              id="speech-endpoint"
              ref="endpointRef"
              v-model="draft.endpoint"
              type="text"
              inputmode="url"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              :required="draft.enabled"
              :aria-required="draft.enabled ? 'true' : 'false'"
              :aria-invalid="issueFor('endpoint') ? 'true' : 'false'"
              :aria-describedby="describedBy('endpoint', 'speech-endpoint-hint')"
              data-testid="mobile-speech-endpoint"
              @input="clearIssue('endpoint')"
            />
            <p v-if="issueFor('endpoint')" :id="errorId('endpoint')" class="error-msg" role="alert">
              {{ tx(issueFor('endpoint')?.key ?? '') }}
            </p>
          </div>

          <div class="field" :class="{ invalid: !!issueFor('model') }">
            <label for="speech-model">
              {{ tx('model.label') }} <span class="required-mark" aria-hidden="true">*</span>
            </label>
            <p id="speech-model-hint" class="hint">
              {{ isXfyun ? tx('model.xfyunHint') : tx('model.hint') }}
            </p>
            <input
              id="speech-model"
              ref="modelRef"
              v-model="draft.model"
              type="text"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              :required="draft.enabled"
              :aria-required="draft.enabled ? 'true' : 'false'"
              :aria-invalid="issueFor('model') ? 'true' : 'false'"
              :aria-describedby="describedBy('model', 'speech-model-hint')"
              data-testid="mobile-speech-model"
              @input="clearIssue('model')"
            />
            <p v-if="issueFor('model')" :id="errorId('model')" class="error-msg" role="alert">
              {{ tx(issueFor('model')?.key ?? '') }}
            </p>
          </div>

          <fieldset class="field subfield">
            <legend>{{ tx('language.label') }}</legend>
            <div v-if="isXfyun" class="segmented" data-testid="mobile-speech-language">
              <label v-for="option in languageOptions" :key="option.value" class="segment">
                <input
                  v-model="draft.xfyunLanguage"
                  type="radio"
                  name="speech-language"
                  :value="option.value"
                />
                <span>{{ tx(option.key) }}</span>
              </label>
            </div>
            <div v-else class="segmented" data-testid="mobile-speech-language">
              <label v-for="option in languageOptions" :key="option.value" class="segment">
                <input
                  v-model="draft.language"
                  type="radio"
                  name="speech-language"
                  :value="option.value"
                />
                <span>{{ tx(option.key) }}</span>
              </label>
            </div>
          </fieldset>

          <div v-if="!isXfyun" class="field" :class="{ invalid: !!issueFor('contextPrompt') }">
            <label for="speech-prompt">{{ tx('prompt.label') }}</label>
            <p id="speech-prompt-hint" class="hint">{{ tx('prompt.hint') }}</p>
            <textarea
              id="speech-prompt"
              v-model="draft.contextPrompt"
              rows="3"
              maxlength="4096"
              :aria-invalid="issueFor('contextPrompt') ? 'true' : 'false'"
              :aria-describedby="describedBy('contextPrompt', 'speech-prompt-hint')"
              @input="clearIssue('contextPrompt')"
            ></textarea>
            <p
              v-if="issueFor('contextPrompt')"
              :id="errorId('contextPrompt')"
              class="error-msg"
              role="alert"
            >
              {{ tx(issueFor('contextPrompt')?.key ?? '') }}
            </p>
          </div>

          <label v-if="!isXfyun && httpEndpoint" class="check">
            <input v-model="draft.allowInsecure" type="checkbox" />
            <span>
              {{ tx('insecure.label') }}
              <small>{{ tx('insecure.hint') }}</small>
            </span>
          </label>
        </fieldset>

        <fieldset class="group" data-testid="mobile-speech-credential">
          <legend>{{ tx('credential.title') }}</legend>
          <p class="value">{{ credentialLabel }}</p>

          <p v-if="credentialState === 'unreadable'" class="banner banner-bad" role="alert">
            <strong>{{ tx('credential.unreadable') }}</strong>
            <span class="banner-detail">{{ tx('credential.unreadableHint') }}</span>
          </p>
          <p
            v-if="!credentialKeyPersisted"
            class="banner banner-bad"
            role="status"
            data-testid="mobile-speech-key-not-persisted"
          >
            {{ tx('credential.keyNotPersisted') }}
          </p>
          <template v-if="isXfyun">
            <div class="field" :class="{ invalid: !!issueFor('appId') }">
              <label for="speech-xfyun-appid">
                {{ tx('credential.xfyunAppIdLabel') }}
                <span v-if="credentialRequired" class="required-mark" aria-hidden="true">*</span>
              </label>
              <input
                id="speech-xfyun-appid"
                ref="xfyunAppIdRef"
                v-model="xfyunAppIdDraft"
                type="text"
                autocomplete="off"
                autocapitalize="none"
                spellcheck="false"
                maxlength="8"
                :required="credentialRequired"
                :aria-required="credentialRequired ? 'true' : 'false'"
                :placeholder="tx('credential.xfyunAppIdPlaceholder')"
                :aria-invalid="issueFor('appId') ? 'true' : 'false'"
                @input="clearIssue('appId')"
              />
              <p v-if="issueFor('appId')" :id="errorId('appId')" class="error-msg" role="alert">
                {{ tx(issueFor('appId')?.key ?? '') }}
              </p>
            </div>

            <div class="field" :class="{ invalid: !!issueFor('apiKey') }">
              <label for="speech-api-key">
                {{ tx('credential.xfyunApiKeyLabel') }}
                <span v-if="credentialRequired" class="required-mark" aria-hidden="true">*</span>
              </label>
              <p id="speech-api-key-hint" class="hint">{{ credentialHint }}</p>
              <input
                id="speech-api-key"
                ref="xfyunApiKeyRef"
                v-model="xfyunApiKeyDraft"
                type="password"
                autocomplete="new-password"
                autocapitalize="none"
                spellcheck="false"
                maxlength="32"
                :required="credentialRequired"
                :aria-required="credentialRequired ? 'true' : 'false'"
                :placeholder="tx('credential.xfyunApiKeyPlaceholder')"
                :aria-invalid="issueFor('apiKey') ? 'true' : 'false'"
                :aria-describedby="describedBy('apiKey', 'speech-api-key-hint')"
                @input="clearIssue('apiKey')"
              />
              <p v-if="issueFor('apiKey')" :id="errorId('apiKey')" class="error-msg" role="alert">
                {{ tx(issueFor('apiKey')?.key ?? '') }}
              </p>
            </div>
          </template>

          <div v-else class="field" :class="{ invalid: !!issueFor('apiKey') }">
            <label for="speech-api-key">
              {{ tx('credential.apiKeyLabel') }}
              <span v-if="credentialRequired" class="required-mark" aria-hidden="true">*</span>
            </label>
            <p id="speech-api-key-hint" class="hint">{{ credentialHint }}</p>
            <input
              id="speech-api-key"
              ref="apiKeyRef"
              v-model="apiKeyDraft"
              type="password"
              autocomplete="new-password"
              autocapitalize="none"
              spellcheck="false"
              maxlength="512"
              :required="credentialRequired"
              :aria-required="credentialRequired ? 'true' : 'false'"
              :placeholder="tx('credential.apiKeyPlaceholder')"
              :aria-invalid="issueFor('apiKey') ? 'true' : 'false'"
              :aria-describedby="describedBy('apiKey', 'speech-api-key-hint')"
              @input="clearIssue('apiKey')"
            />
            <p v-if="issueFor('apiKey')" :id="errorId('apiKey')" class="error-msg" role="alert">
              {{ tx(issueFor('apiKey')?.key ?? '') }}
            </p>
          </div>

          <button
            type="button"
            class="ghost-btn"
            :disabled="saving || credentialState === 'unset'"
            @click="onClearCredential"
          >
            {{ tx('credential.clear') }}
          </button>
          <p v-if="cleared" class="ok-msg" role="status">{{ tx('credential.cleared') }}</p>
        </fieldset>

        <p v-if="saved" class="ok-msg" role="status">{{ tx('saved') }}</p>
        <button
          type="submit"
          class="primary-btn"
          data-testid="mobile-speech-save"
          :disabled="saving"
        >
          {{ saving ? tx('saving') : tx('save') }}
        </button>
      </fieldset>
    </form>

    <section class="card" data-testid="mobile-speech-test">
      <div class="card-head">
        <h2>{{ tx('test.title') }}</h2>
        <span v-if="testPhase === 'recording'" class="badge badge-bad">
          {{ tx('test.recording') }}
        </span>
        <span v-else-if="testPhase === 'transcribing'" class="badge">
          {{ tx('test.transcribing') }}
        </span>
        <span v-else-if="testPhase === 'completed'" class="badge badge-ok">
          {{ tx('test.completed') }}
        </span>
        <span v-else-if="testPhase === 'failed'" class="badge badge-bad">
          {{ tx('test.failed') }}
        </span>
      </div>
      <p class="hint">{{ tx('test.hint') }}</p>

      <div class="test-actions">
        <button
          v-if="testPhase === 'idle' || testPhase === 'completed' || testPhase === 'failed'"
          type="button"
          class="primary-btn"
          data-testid="mobile-speech-test-start"
          :disabled="testStartDisabled"
          @click="onTestStart"
        >
          {{ tx('test.start') }}
        </button>
        <template v-else-if="testPhase === 'recording'">
          <button
            type="button"
            class="primary-btn"
            data-testid="mobile-speech-test-stop"
            @click="onTestStop"
          >
            {{ tx('test.stop') }}
          </button>
          <button
            type="button"
            class="ghost-btn"
            data-testid="mobile-speech-test-cancel"
            @click="onTestCancel"
          >
            {{ tx('test.cancel') }}
          </button>
        </template>
        <template v-else-if="testPhase === 'transcribing'">
          <span class="hint">{{ tx('test.runningHint') }}</span>
        </template>
      </div>

      <div v-if="testPhase === 'recording'" class="test-recording">
        <span class="recording-dot" aria-hidden="true"></span>
        <span data-testid="mobile-speech-test-elapsed">{{ testElapsedSeconds }} s</span>
      </div>
      <div
        v-if="testPhase === 'recording'"
        class="level"
        role="progressbar"
        :aria-valuenow="testLevelPct"
        aria-valuemin="0"
        aria-valuemax="100"
        :aria-label="tx('test.level')"
      >
        <span :style="{ width: `${testLevelPct}%` }"></span>
      </div>

      <div
        v-if="testPhase === 'recording' && testText"
        class="test-live"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="mobile-speech-test-live"
      >
        <span>{{ testCommittedText }}</span>
        <span v-if="testTentativeText" class="test-live-tentative">{{ testTentativeText }}</span>
      </div>
      <p
        v-else-if="testPhase === 'recording'"
        class="hint"
        data-testid="mobile-speech-test-listening"
      >
        {{ tx('test.listening') }}
      </p>

      <p v-if="testAutoStopped" class="hint">{{ tx('test.autoStopped') }}</p>

      <div
        v-if="testPhase === 'completed' || testPhase === 'failed'"
        class="test-result"
        data-testid="mobile-speech-test-result"
      >
        <template v-if="testPhase === 'completed'">
          <p class="hint">
            {{ tx('test.result') }}
            <span v-if="testElapsedMs !== null"> · {{ formatElapsed(testElapsedMs) }}</span>
          </p>
          <p class="result-text">{{ testText || tx('test.emptyResult') }}</p>
        </template>
        <p
          v-else-if="testErrorText"
          class="banner banner-bad"
          role="alert"
          data-testid="mobile-speech-test-error"
        >
          <strong>{{ testErrorText.text }}</strong>
          <span v-if="testErrorText.detail" class="banner-detail">
            {{ testErrorText.detail }}
          </span>
        </p>
      </div>
    </section>

    <section
      class="card"
      aria-labelledby="speech-records-heading"
      data-testid="mobile-speech-records"
    >
      <h2 id="speech-records-heading">{{ tx('records.title') }}</h2>

      <p v-if="recordsErrorText" class="banner banner-bad" role="alert">
        <strong>{{ tx(recordsErrorText.messageKey) }}</strong>
        <span class="banner-detail">{{ recordsErrorText.detail }}</span>
      </p>

      <p v-if="records.length === 0 && !recordsErrorText" class="empty">
        {{ tx('records.empty') }}
      </p>
      <ul v-else-if="records.length > 0" class="record-list">
        <li v-for="record in records" :key="record.id" class="record">
          <div class="record-head">
            <span class="record-time">{{ recordTime(record) }}</span>
            <span :class="['badge', record.errorKind ? 'badge-bad' : 'badge-ok']">
              {{ recordResult(record) }}
            </span>
          </div>
          <dl class="record-grid">
            <div>
              <dt>{{ tx('records.provider') }}</dt>
              <dd>{{ record.provider }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.model') }}</dt>
              <dd>{{ record.modelId }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.language') }}</dt>
              <dd>{{ recordLanguage(record) }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.audioBytes') }}</dt>
              <dd>{{ formatBytes(record.audioBytes) }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.textChars') }}</dt>
              <dd>{{ record.textChars }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.elapsed') }}</dt>
              <dd>{{ formatElapsed(record.elapsedMs) }}</dd>
            </div>
            <div>
              <dt>{{ tx('records.caller') }}</dt>
              <dd>{{ recordCaller(record) }}</dd>
            </div>
          </dl>
        </li>
      </ul>

      <p v-if="loading" class="hint" role="status">{{ tx('status.probing') }}</p>
    </section>
    <ScanPanel v-if="scanning" :t="tx" @share="onScanned" @close="closeScan" />
  </main>
</template>

<style scoped>
.speech {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  background: var(--mobile-bg-primary);
  color: var(--mobile-text-primary);
  font-size: 15px;
  line-height: 1.5;
  padding: 8px 12px calc(24px + env(safe-area-inset-bottom, 0px));
  -webkit-tap-highlight-color: transparent;
}

.speech :focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

.head {
  padding: 6px 2px 12px;
  border-bottom: 1px solid color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
  margin-bottom: 12px;
}

.head h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.sub {
  margin: 4px 0 0;
  color: color-mix(in srgb, var(--mobile-text-primary) 66%, var(--mobile-bg-primary));
  font-size: 13px;
}

.card {
  display: block;
  background: color-mix(in srgb, var(--mobile-text-primary) 4%, var(--mobile-bg-primary));
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
  border-radius: 16px;
  padding: 14px;
  margin-bottom: 12px;
}

.card h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 650;
}

.card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.group {
  border: 0;
  padding: 0;
  margin: 0 0 18px;
  min-width: 0;
}

.settings-fields {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}

.settings-fields:disabled {
  opacity: 0.65;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.required-mark {
  margin-inline-start: 2px;
  color: var(--mobile-error);
}

.group > legend {
  padding: 0;
  font-size: 15px;
  font-weight: 650;
  margin-bottom: 10px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 14px;
}

.field > label,
.subfield > legend {
  font-size: 14px;
  font-weight: 600;
  padding: 0;
}

.subfield {
  border: 0;
  padding: 0;
  margin: 0 0 14px;
  min-width: 0;
}

.hint {
  display: block;
  margin: 0;
  color: color-mix(in srgb, var(--mobile-text-primary) 62%, var(--mobile-bg-primary));
  font-size: 12.5px;
  line-height: 1.45;
}

.value {
  margin: 0 0 4px;
  font-weight: 600;
}

input[type='text'],
input[type='password'],
textarea {
  width: 100%;
  box-sizing: border-box;
  min-height: 48px;
  font: inherit;
  font-size: 16px;
  color: var(--mobile-text-primary);
  background: var(--mobile-bg-primary);
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 24%, transparent);
  border-radius: 10px;
  padding: 10px 12px;
}

textarea {
  min-height: 96px;
  resize: vertical;
}

.field.invalid input,
.field.invalid textarea {
  border-color: var(--mobile-error);
}

input:user-invalid {
  border-color: var(--mobile-error);
}

.error-msg {
  margin: 0;
  color: var(--mobile-error);
  font-size: 13px;
}

.ok-msg {
  margin: 8px 0 0;
  color: color-mix(in srgb, var(--mobile-success) 76%, var(--mobile-text-primary));
  font-size: 13px;
  font-weight: 600;
}

.banner {
  margin: 0 0 12px;
  padding: 10px 12px;
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 13.5px;
}

.banner-bad {
  background: color-mix(in srgb, var(--mobile-error) 14%, var(--mobile-bg-primary));
  border: 1px solid color-mix(in srgb, var(--mobile-error) 46%, transparent);
  color: var(--mobile-text-primary);
}

.banner-detail {
  color: color-mix(in srgb, var(--mobile-text-primary) 62%, var(--mobile-bg-primary));
  font-size: 12.5px;
  word-break: break-word;
}

.badge {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 650;
  width: fit-content;
  margin: 8px 0 0;
}

.badge-ok {
  background: color-mix(in srgb, var(--mobile-success) 18%, transparent);
  color: color-mix(in srgb, var(--mobile-success) 74%, var(--mobile-text-primary));
}

.badge-bad {
  background: color-mix(in srgb, var(--mobile-error) 16%, transparent);
  color: color-mix(in srgb, var(--mobile-error) 76%, var(--mobile-text-primary));
}

.reasons {
  margin: 8px 0 0;
  padding-left: 18px;
  color: color-mix(in srgb, var(--mobile-text-primary) 70%, var(--mobile-bg-primary));
  font-size: 13px;
}

.local-note {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px dashed color-mix(in srgb, var(--mobile-warning) 52%, transparent);
  background: color-mix(in srgb, var(--mobile-warning) 9%, transparent);
  font-size: 13px;
}

.local-note strong {
  display: block;
  margin-bottom: 2px;
}

.local-note p {
  margin: 0;
  color: color-mix(in srgb, var(--mobile-text-primary) 70%, var(--mobile-bg-primary));
}

.segmented {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(96px, 1fr));
  gap: 8px;
}

.segment {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 48px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 20%, transparent);
  background: var(--mobile-bg-primary);
  font-size: 14px;
  font-weight: 600;
  text-align: center;
}

.segment input {
  position: absolute;
  opacity: 0;
  pointer-events: none;
}

.segment:has(input:checked) {
  border-color: var(--mobile-text-primary);
  background: color-mix(in srgb, var(--mobile-text-primary) 12%, var(--mobile-bg-primary));
}

.segment:has(input:focus-visible) {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}

.check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 48px;
  padding: 6px 0;
  font-size: 14px;
}

.check input {
  width: 20px;
  height: 20px;
  margin: 2px 0 0;
  accent-color: var(--mobile-text-primary);
}

.check small {
  display: block;
  color: color-mix(in srgb, var(--mobile-text-primary) 62%, var(--mobile-bg-primary));
  font-size: 12.5px;
  line-height: 1.45;
}

.primary-btn,
.ghost-btn,
.link-btn {
  font: inherit;
  min-height: 48px;
  border-radius: 12px;
  cursor: pointer;
}

.primary-btn {
  width: 100%;
  border: 1px solid var(--mobile-text-primary);
  background: var(--mobile-text-primary);
  color: var(--mobile-bg-primary);
  font-size: 15px;
  font-weight: 650;
}

.primary-btn:disabled,
.ghost-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.ghost-btn {
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 26%, transparent);
  background: transparent;
  color: var(--mobile-text-primary);
  padding: 0 14px;
  font-size: 14px;
  font-weight: 600;
}

.link-btn {
  min-height: 44px;
  border: 0;
  background: transparent;
  color: var(--mobile-text-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
  padding: 0;
  width: fit-content;
  font-size: 13px;
}

.empty {
  margin: 12px 0 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 14px;
}

.record-list {
  list-style: none;
  margin: 12px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.record {
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 10%, transparent);
  border-radius: 12px;
  padding: 10px 12px;
  background: var(--mobile-bg-primary);
}

.record-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.record-head .badge {
  margin: 0;
}

.record-time {
  font-size: 12.5px;
  color: color-mix(in srgb, var(--mobile-text-primary) 66%, var(--mobile-bg-primary));
  font-variant-numeric: tabular-nums;
}

.record-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 12px;
  margin: 8px 0 0;
}

.record-grid div {
  min-width: 0;
}

.record-grid dt {
  font-size: 11.5px;
  color: color-mix(in srgb, var(--mobile-text-primary) 55%, var(--mobile-bg-primary));
}

.record-grid dd {
  margin: 0;
  font-size: 13px;
  word-break: break-word;
}

@media (max-width: 360px) {
  .record-grid {
    grid-template-columns: 1fr;
  }
}

.import-preview {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
}

.import-preview h3 {
  margin: 0 0 4px;
  font-size: 14px;
  font-weight: 650;
}

.import-meta {
  display: grid;
  gap: 6px;
  margin: 10px 0;
}

.import-meta > div {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px;
  font-size: 13px;
}

.import-meta dt {
  color: color-mix(in srgb, var(--mobile-text-primary) 55%, var(--mobile-bg-primary));
}

.import-meta dd {
  margin: 0;
  overflow-wrap: anywhere;
}

.import-warning {
  margin: 8px 0;
  padding: 8px 10px;
  border-radius: 10px;
  background: color-mix(in srgb, #b45309 12%, transparent);
  color: #b45309;
  font-size: 13px;
}

.import-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.test-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}

.test-actions .primary-btn,
.test-actions .ghost-btn {
  width: auto;
  flex: 0 0 auto;
  padding: 0 16px;
}

.test-recording {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 12px 0 6px;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.recording-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--mobile-error);
  animation: test-pulse 1.2s ease-in-out infinite;
}

@keyframes test-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

.level {
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  background: color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
}

.level span {
  display: block;
  height: 100%;
  background: var(--mobile-text-primary);
  transition: width 120ms linear;
}

.test-live {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
  border-radius: 12px;
  background: var(--mobile-bg-primary);
  color: var(--mobile-text-primary);
  font-size: 14px;
  line-height: 1.65;
  white-space: pre-wrap;
  word-break: break-word;
}

.test-live-tentative {
  opacity: 0.62;
  text-decoration: underline dotted color-mix(in srgb, currentColor 45%, transparent);
  text-underline-offset: 3px;
}

.test-result {
  margin-top: 12px;
}

.result-text {
  margin: 6px 0 0;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--mobile-text-primary) 12%, transparent);
  background: var(--mobile-bg-primary);
  white-space: pre-wrap;
  word-break: break-word;
}
</style>
