/**
 * Vision 状态层：设置 / 探测 / 测试识别 / 记录（桌面与移动共用）。
 *
 * 所有宿主调用走闭合 `HostBridge`（`app.invoke` / `app.storage.*`）；不触网、不碰
 * 文件原语。桌面与移动的命令面形状略有差异（移动端页面命令带 `{ ok, error }`
 * 回执、凭据加密需要 nonceHex、初始化会话密钥），在本层归一化。
 */
import { computed, signal, type Accessor, type Signal } from 'nsh'
import {
  createHostBridge,
  describeHostError,
  type HostBridge,
  type ThemeSnapshot,
} from '../../../shared/nsh-sdk/index'
import { randomHex, resolveCredentialKey } from './credentialKey'
import { errorFromPayload, isErrorPayload, normalizeError } from './errors'
import {
  DEFAULT_MAX_IMAGE_BYTES,
  DEFAULT_MAX_PROMPT_CHARS,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  PROVIDER_PRESETS,
  buildPatch,
  formFromSettings,
  presetPlaceholders,
  switchProvider,
  validateForm,
  type FormError,
} from './form'
import { createTranslator, normalizeLocale, type Translate, type VisionLocale } from './i18n'
import type {
  ChannelProbe,
  CredentialState,
  ErrorPayload,
  JobResult,
  JobStatus,
  PickedImage,
  Provider,
  ProviderInfo,
  RecordEntry,
  ServiceError,
  SettingsForm,
  SettingsPayloadSuccess,
  SettingsView,
  TestResult,
  VisionLimits,
  VisionSettings,
} from './types'

/** 识别是同步调用（宿主 http_fetch 阻塞到响应），需放开默认 30s 超时 */
export const RECOGNIZE_TIMEOUT_MS = 120_000
/** 选图等待用户操作，不设超时（0 = 等宿主返回） */
export const PICK_TIMEOUT_MS = 0

const DEFAULT_LIMITS: VisionLimits = {
  maxImageBytes: DEFAULT_MAX_IMAGE_BYTES,
  maxPromptChars: DEFAULT_MAX_PROMPT_CHARS,
  minMaxTokens: MIN_MAX_TOKENS,
  maxMaxTokens: MAX_MAX_TOKENS,
}

export interface VisionStore {
  bridge: HostBridge
  mobile: boolean
  locale: Signal<VisionLocale>
  theme: Signal<ThemeSnapshot>
  t: Translate
  loading: Signal<boolean>
  saving: Signal<boolean>
  saved: Signal<boolean>
  probing: Signal<boolean>
  picking: Signal<boolean>
  busy: Signal<boolean>
  error: Signal<ServiceError | null>
  formError: Signal<FormError | null>
  settings: Signal<VisionSettings | null>
  hasLocalKey: Signal<boolean>
  hasRemoteKey: Signal<boolean>
  credentialState: Signal<CredentialState>
  providers: Signal<ProviderInfo[]>
  channels: Signal<ChannelProbe[]>
  records: Signal<RecordEntry[]>
  limits: Signal<VisionLimits>
  form: Signal<SettingsForm>
  image: Signal<PickedImage | null>
  prompt: Signal<string>
  result: Signal<TestResult | null>
  cryptoInitError: Signal<string | null>
  credentialKeyPersisted: Signal<boolean>
  localProbe: Accessor<ChannelProbe | null>
  remoteProbe: Accessor<ChannelProbe | null>
  remoteReadiness: Accessor<string>
  providerOptions: Accessor<ProviderInfo[]>
  placeholders: Accessor<{ endpoint: string; model: string }>
  load: () => Promise<void>
  save: () => Promise<boolean>
  probe: () => Promise<void>
  refreshRecords: () => Promise<void>
  selectProvider: (provider: Provider) => void
  updateForm: (patch: Partial<SettingsForm>) => void
  pickImage: () => Promise<void>
  clearImage: () => void
  recognize: () => Promise<void>
  start: () => void
  stop: () => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeLimits(raw: unknown): VisionLimits {
  if (!isRecord(raw)) return { ...DEFAULT_LIMITS }
  const pick = (key: keyof VisionLimits, fallback: number): number => {
    const value = raw[key]
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
  }
  return {
    maxImageBytes: pick('maxImageBytes', DEFAULT_LIMITS.maxImageBytes),
    maxPromptChars: pick('maxPromptChars', DEFAULT_LIMITS.maxPromptChars),
    minMaxTokens: pick('minMaxTokens', DEFAULT_LIMITS.minMaxTokens),
    maxMaxTokens: pick('maxMaxTokens', DEFAULT_LIMITS.maxMaxTokens),
  }
}

function parseCredentialState(value: unknown): CredentialState | null {
  return value === 'set' || value === 'unset' || value === 'unreadable' ? value : null
}

export function createVisionStore(
  bridge: HostBridge = createHostBridge(),
  options: { mobile?: boolean } = {},
): VisionStore {
  const mobile = options.mobile === true
  const locale = signal<VisionLocale>(normalizeLocale(bridge.params.locale))
  const theme = signal<ThemeSnapshot>(bridge.params.theme)
  const t = createTranslator(() => locale())

  const loading = signal(false)
  const saving = signal(false)
  const saved = signal(false)
  const probing = signal(false)
  const picking = signal(false)
  const busy = signal(false)
  const error = signal<ServiceError | null>(null)
  const formError = signal<FormError | null>(null)
  const settings = signal<VisionSettings | null>(null)
  const hasLocalKey = signal(false)
  const hasRemoteKey = signal(false)
  const credentialState = signal<CredentialState>('unset')
  const providers = signal<ProviderInfo[]>([])
  const channels = signal<ChannelProbe[]>([])
  const records = signal<RecordEntry[]>([])
  const limits = signal<VisionLimits>({ ...DEFAULT_LIMITS })
  const form = signal<SettingsForm>(formFromSettings({
    mode: 'auto',
    local: { enabled: true, endpoint: '', model: '' },
    remote: {
      enabled: false,
      provider: 'qwen',
      endpoint: '',
      model: '',
      maxTokens: 1024,
    },
  }))
  const image = signal<PickedImage | null>(null)
  const prompt = signal('')
  const result = signal<TestResult | null>(null)
  const cryptoInitError = signal<string | null>(null)
  const credentialKeyPersisted = signal(true)
  const readiness = signal<string | null>(null)

  let savedTimer: ReturnType<typeof setTimeout> | null = null
  let cryptoReady = false
  let cryptoAttempting = false

  const localProbe = computed(
    () => channels().find((item) => item.channel === 'local') ?? null,
  )
  const remoteProbe = computed(
    () => channels().find((item) => item.channel === 'remote') ?? null,
  )
  const remoteReadiness = computed(() => {
    const probe = remoteProbe()
    if (probe?.readiness) return probe.readiness
    const current = settings()
    if (!current?.remote.enabled) return 'not-enabled'
    if (readiness()) return readiness() as string
    if (probe?.available) return 'ready'
    return credentialState() === 'unreadable'
      ? 'credential-unreadable'
      : credentialState() === 'set'
        ? 'not-configured'
        : 'missing-credentials'
  })
  const providerOptions = computed<ProviderInfo[]>(() => {
    const fromBackend = providers()
    if (fromBackend.length > 0) return fromBackend
    return PROVIDER_PRESETS.map((preset) => ({ ...preset }))
  })
  const placeholders = computed(() => {
    const current = form()
    const fromBackend = providers().find((item) => item.id === current.provider)
    if (fromBackend) return { endpoint: fromBackend.endpoint, model: fromBackend.model }
    return presetPlaceholders(current.provider)
  })

  function setError(cause: unknown): void {
    error.set(normalizeError(cause))
  }

  function clearError(): void {
    error.set(null)
  }

  function throwPayload(payload: ErrorPayload): never {
    throw errorFromPayload(payload)
  }

  function applyView(raw: unknown): void {
    if (isErrorPayload(raw)) throwPayload(raw)
    const view = raw as SettingsPayloadSuccess | null
    if (!view || typeof view !== 'object' || !view.settings) {
      throw { kind: 'internal', message: 'unexpected payload from vision.settings-get' }
    }
    settings.set(view.settings)
    if (Array.isArray(view.providers) && view.providers.length > 0) {
      providers.set(view.providers)
    }
    limits.set(mergeLimits(view.limits))
    const state =
      parseCredentialState(view.credentialState) ??
      (view.hasRemoteKey === true ? 'set' : 'unset')
    credentialState.set(state)
    hasRemoteKey.set(typeof view.hasRemoteKey === 'boolean' ? view.hasRemoteKey : state === 'set')
    hasLocalKey.set(view.hasLocalKey === true && !mobile)
    readiness.set(typeof view.readiness === 'string' ? view.readiness : null)
    form.set(formFromSettings(view.settings))
  }

  async function ensureCredentials(): Promise<void> {
    if (!mobile || cryptoReady || cryptoAttempting) return
    cryptoAttempting = true
    try {
      const storage = {
        get: (key: string) => bridge.storageGet<unknown>(key),
        set: async (key: string, value: string) => {
          await bridge.storageSet(key, value)
        },
      }
      const resolved = await resolveCredentialKey(storage, () => randomHex(32))
      credentialKeyPersisted.set(resolved.persisted)
      const response = await bridge.appInvoke<unknown>('vision.crypto-init', {
        keyHex: resolved.keyHex,
      })
      if (isErrorPayload(response)) {
        const failure = errorFromPayload(response)
        cryptoInitError.set(failure.message || failure.kind)
      } else if (isRecord(response) && response.ok === false) {
        const nested = normalizeError(response)
        cryptoInitError.set(nested.message || nested.kind)
      } else {
        cryptoInitError.set(null)
        cryptoReady = true
      }
    } catch (cause) {
      credentialKeyPersisted.set(false)
      cryptoInitError.set(normalizeError(cause).message || describeHostError(cause))
    } finally {
      cryptoAttempting = false
    }
  }

  async function load(): Promise<void> {
    loading.set(true)
    clearError()
    try {
      if (mobile) await ensureCredentials()
      const raw = await bridge.appInvoke<unknown>('vision.settings-get')
      applyView(raw)
      await Promise.all([probe(), refreshRecords()])
    } catch (cause) {
      setError(cause)
    } finally {
      loading.set(false)
    }
  }

  function clearSavedTimer(): void {
    if (savedTimer !== null) {
      clearTimeout(savedTimer)
      savedTimer = null
    }
  }

  async function save(): Promise<boolean> {
    const current = form()
    const invalid = validateForm(current, hasLocalKey(), hasRemoteKey(), { mobile })
    formError.set(invalid)
    if (invalid) return false
    saving.set(true)
    saved.set(false)
    clearError()
    try {
      let patch: Record<string, unknown>
      if (mobile) {
        let nonceHex: string | undefined
        if (!current.clearApiKey && current.apiKey.trim()) {
          try {
            nonceHex = randomHex(24)
          } catch (cause) {
            throw { kind: 'internal', message: normalizeError(cause).message }
          }
        }
        patch = buildPatch(current, { mobile: true, nonceHex })
      } else {
        patch = buildPatch(current)
      }
      const raw = await bridge.appInvoke<unknown>('vision.settings-set', patch)
      applyView(raw)
      saved.set(true)
      clearSavedTimer()
      savedTimer = setTimeout(() => {
        saved.set(false)
        savedTimer = null
      }, 2000)
      await probe()
      return true
    } catch (cause) {
      setError(cause)
      return false
    } finally {
      saving.set(false)
    }
  }

  async function probe(): Promise<void> {
    probing.set(true)
    try {
      const raw = await bridge.appInvoke<unknown>('vision.channels-probe')
      if (isErrorPayload(raw)) throwPayload(raw)
      const record = isRecord(raw) ? raw : {}
      if (!Array.isArray(record.channels)) {
        throw { kind: 'internal', message: 'unexpected payload from vision.channels-probe' }
      }
      channels.set(record.channels as ChannelProbe[])
      if (typeof record.readiness === 'string') readiness.set(record.readiness)
      const state = parseCredentialState(record.credentialState)
      if (state) {
        credentialState.set(state)
        hasRemoteKey.set(state === 'set')
      }
    } catch (cause) {
      setError(cause)
    } finally {
      probing.set(false)
    }
  }

  async function refreshRecords(): Promise<void> {
    try {
      const raw = await bridge.appInvoke<unknown>('vision.records-list', { limit: 50 })
      if (isErrorPayload(raw)) throwPayload(raw)
      let list: unknown
      if (Array.isArray(raw)) list = raw
      else if (isRecord(raw) && Array.isArray(raw.records)) list = raw.records
      else throw { kind: 'internal', message: 'unexpected payload from vision.records-list' }
      records.set(list as RecordEntry[])
    } catch (cause) {
      setError(cause)
    }
  }

  function updateForm(patch: Partial<SettingsForm>): void {
    form.set({ ...form(), ...patch })
  }

  function selectProvider(provider: Provider): void {
    form.set(switchProvider(form(), provider))
  }

  async function pickImage(): Promise<void> {
    if (picking()) return
    picking.set(true)
    clearError()
    try {
      const raw = await bridge.appInvoke<unknown>(
        'vision.pick-image',
        null,
        { timeout: PICK_TIMEOUT_MS },
      )
      if (isErrorPayload(raw)) throwPayload(raw)
      if (isRecord(raw) && raw.cancelled === true) return
      if (!isRecord(raw)) {
        throw { kind: 'internal', message: 'unexpected payload from vision.pick-image' }
      }
      const mime = raw.mime
      const dataBase64 = raw.dataBase64
      const bytes = raw.bytes
      if (
        typeof mime !== 'string' ||
        typeof dataBase64 !== 'string' ||
        typeof bytes !== 'number' ||
        !mime.startsWith('image/') ||
        !dataBase64 ||
        bytes <= 0
      ) {
        throw { kind: 'internal', message: 'unexpected payload from vision.pick-image' }
      }
      if (bytes > limits().maxImageBytes) {
        throw {
          kind: 'image-too-large',
          message: `image is ${bytes} bytes, limit ${limits().maxImageBytes}`,
        }
      }
      image.set({
        mime,
        dataBase64,
        dataUrl: `data:${mime};base64,${dataBase64}`,
        bytes,
      })
    } catch (cause) {
      setError(cause)
    } finally {
      picking.set(false)
    }
  }

  function clearImage(): void {
    image.set(null)
    result.set(null)
  }

  async function recognize(): Promise<void> {
    const currentImage = image()
    if (!currentImage || busy()) return
    busy.set(true)
    clearError()
    result.set(null)
    try {
      const currentForm = form()
      const request = {
        image: { mime: currentImage.mime, dataBase64: currentImage.dataBase64 },
        prompt: prompt().trim() || undefined,
        callerTag: 'vision-service-page',
      }
      if (mobile) {
        const raw = await bridge.appInvoke<unknown>('vision.recognize-remote', request, {
          timeout: RECOGNIZE_TIMEOUT_MS,
        })
        if (isErrorPayload(raw)) throwPayload(raw)
        const payload = isRecord(raw) ? raw : {}
        if (payload.ok === false) {
          throw (
            (isRecord(payload.error) && typeof payload.error.kind === 'string'
              ? payload.error
              : null) ?? { kind: 'provider-error', message: 'recognition failed' }
          )
        }
        if (payload.state !== 'completed') {
          throw { kind: 'provider-error', message: 'recognition did not complete' }
        }
        result.set({
          channel: 'remote',
          provider: currentForm.provider,
          model: typeof payload.model === 'string' ? payload.model : '',
          text: typeof payload.text === 'string' ? payload.text : '',
          elapsedMs: typeof payload.elapsedMs === 'number' ? payload.elapsedMs : 0,
          imageBytes:
            typeof payload.imageBytes === 'number' ? payload.imageBytes : currentImage.bytes,
        })
        await refreshRecords()
        return
      }

      const raw = await bridge.appInvoke<unknown>('vision.recognize-submit', request, {
        timeout: RECOGNIZE_TIMEOUT_MS,
      })
      if (isErrorPayload(raw)) throwPayload(raw)
      const status = (isRecord(raw) ? raw : {}) as Partial<JobStatus>
      if (status.state !== 'completed') {
        const failure = isRecord(status.error) ? status.error : null
        if (failure && typeof failure.kind === 'string') {
          throw failure
        }
        throw { kind: 'provider-error', message: 'recognition failed' }
      }
      if (typeof status.jobId !== 'string') {
        throw { kind: 'internal', message: 'unexpected payload from vision.recognize-submit' }
      }
      const jobRaw = await bridge.appInvoke<unknown>('vision.recognize-result', {
        jobId: status.jobId,
      })
      if (isErrorPayload(jobRaw)) throwPayload(jobRaw)
      const job = isRecord(jobRaw) ? (jobRaw as unknown as Partial<JobResult>) : {}
      if (typeof job.text !== 'string') {
        throw { kind: 'internal', message: 'unexpected payload from vision.recognize-result' }
      }
      result.set({
        channel: typeof status.channel === 'string' ? status.channel : 'local',
        provider:
          typeof status.provider === 'string' && status.provider
            ? status.provider
            : 'local',
        model: typeof job.model === 'string' ? job.model : '',
        text: job.text,
        elapsedMs: typeof job.elapsedMs === 'number' ? job.elapsedMs : 0,
        imageBytes: typeof job.imageBytes === 'number' ? job.imageBytes : currentImage.bytes,
      })
      await refreshRecords()
    } catch (cause) {
      setError(cause)
    } finally {
      busy.set(false)
    }
  }

  function start(): void {
    void load()
  }

  function stop(): void {
    clearSavedTimer()
  }

  return {
    bridge,
    mobile,
    locale,
    theme,
    t,
    loading,
    saving,
    saved,
    probing,
    picking,
    busy,
    error,
    formError,
    settings,
    hasLocalKey,
    hasRemoteKey,
    credentialState,
    providers,
    channels,
    records,
    limits,
    form,
    image,
    prompt,
    result,
    cryptoInitError,
    credentialKeyPersisted,
    localProbe,
    remoteProbe,
    remoteReadiness,
    providerOptions,
    placeholders,
    load,
    save,
    probe,
    refreshRecords,
    selectProvider,
    updateForm,
    pickImage,
    clearImage,
    recognize,
    start,
    stop,
  }
}

export type { SettingsView }
