/**
 * Vision 服务页的数据与动作。
 *
 * 所有宿主调用都经 `env.appInvoke`（插件命令面）；本 composable 不做网络、文件
 * 或导航原语。
 */
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import type { AppMountEnv } from '../entry'
import {
  applyProviderChange,
  buildPatch,
  formFromSettings,
  presetPlaceholders,
  validateForm,
  type FormError,
  type Provider,
  type SettingsForm,
  type VisionSettings,
} from './settingsForm'

export interface ProviderInfo {
  id: Provider
  name: string
  endpoint: string
  model: string
}

export interface ChannelProbe {
  channel: 'local' | 'remote'
  available: boolean
  reason?: string | null
  readiness?: string
  provider?: Provider
  endpoint?: string
  model?: string
  hasKey?: boolean
}

export interface SettingsView {
  settings: VisionSettings
  hasLocalKey: boolean
  hasRemoteKey: boolean
  providers: ProviderInfo[]
  limits: { maxImageBytes: number; maxPromptChars: number }
}

export interface RecordEntry {
  id: string
  createdAt: number
  channel: 'local' | 'remote'
  provider?: string | null
  modelId: string
  imageBytes: number
  textChars: number
  elapsedMs: number
  errorKind?: string | null
  callerTag?: string | null
}

export interface JobStatus {
  jobId: string
  state: 'completed' | 'failed' | 'cancelled'
  channel: 'local' | 'remote'
  provider?: string | null
  modelId: string
  elapsedMs: number
  imageBytes: number
  error?: { kind: string; message: string } | null
}

export interface JobResult {
  jobId: string
  text: string
  model: string
  elapsedMs: number
  imageBytes: number
}

export interface PickedImage {
  name: string
  mime: string
  dataBase64: string
  dataUrl: string
  bytes: number
}

export interface TestResult {
  channel: 'local' | 'remote'
  provider: string
  model: string
  text: string
  elapsedMs: number
  imageBytes: number
}

const ERROR_KEYS: Record<string, string> = {
  'image-too-large': 'errorImageTooLarge',
  'image-invalid': 'errorImageInvalid',
  'no-channel': 'errorNoChannel',
  'provider-not-configured': 'errorProviderNotConfigured',
  'auth-failed': 'errorAuthFailed',
  'rate-limited': 'errorRateLimited',
  'provider-error': 'errorProviderError',
  'protocol-mismatch': 'errorProtocolMismatch',
  network: 'errorNetwork',
  'egress-denied': 'errorEgressDenied',
  'local-unavailable-on-mobile': 'errorLocalUnavailable',
  internal: 'errorInternal',
}

/** 后端错误串 → i18n key；未知分类按通用错误展示 */
export function errorI18nKey(value: unknown): string {
  const message = typeof value === 'string' ? value : value instanceof Error ? value.message : ''
  const kind = message.split(':')[0]?.trim() ?? ''
  return ERROR_KEYS[kind] ?? 'errorProviderError'
}

function errorText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.message
  return JSON.stringify(value)
}

export function useVisionService(env: AppMountEnv) {
  const settings = ref<VisionSettings | null>(null)
  const hasLocalKey = ref(false)
  const hasRemoteKey = ref(false)
  const providers = ref<ProviderInfo[]>([])
  const channels = ref<ChannelProbe[]>([])
  const records = ref<RecordEntry[]>([])
  const error = ref<string | null>(null)
  const errorKey = ref<string | null>(null)
  const loading = ref(false)
  const saving = ref(false)
  const saved = ref(false)
  const probing = ref(false)
  const formError = ref<FormError | null>(null)
  const image = ref<PickedImage | null>(null)
  const prompt = ref('')
  const busy = ref(false)
  const result = ref<TestResult | null>(null)
  const form = reactive<SettingsForm>(formFromSettings(settingsValue(null)))

  let savedTimer: number | null = null

  function settingsValue(next: VisionSettings | null): VisionSettings {
    return (
      next ?? {
        mode: 'auto',
        local: { enabled: true, endpoint: '', model: '' },
        remote: { enabled: false, provider: 'qwen', endpoint: '', model: '', maxTokens: 1024 },
      }
    )
  }

  function syncForm(next: VisionSettings | null): void {
    Object.assign(form, formFromSettings(settingsValue(next)))
  }

  function setError(value: unknown): void {
    error.value = errorText(value)
    errorKey.value = errorI18nKey(value)
  }

  function clearError(): void {
    error.value = null
    errorKey.value = null
  }

  function applyView(view: SettingsView): void {
    settings.value = view.settings
    hasLocalKey.value = view.hasLocalKey
    hasRemoteKey.value = view.hasRemoteKey
    if (Array.isArray(view.providers) && view.providers.length > 0) {
      providers.value = view.providers
    }
    syncForm(view.settings)
  }

  async function load(): Promise<void> {
    loading.value = true
    clearError()
    try {
      const view = await env.appInvoke<SettingsView>('vision.settings-get')
      applyView(view)
      await Promise.all([probe(), refreshRecords()])
    } catch (cause) {
      setError(cause)
    } finally {
      loading.value = false
    }
  }

  async function save(): Promise<boolean> {
    const invalid = validateForm(form, hasLocalKey.value, hasRemoteKey.value)
    formError.value = invalid
    if (invalid) return false
    saving.value = true
    saved.value = false
    clearError()
    try {
      const view = await env.appInvoke<SettingsView>('vision.settings-set', buildPatch(form))
      applyView(view)
      saved.value = true
      if (savedTimer !== null) window.clearTimeout(savedTimer)
      savedTimer = window.setTimeout(() => {
        saved.value = false
      }, 2000)
      await probe()
      return true
    } catch (cause) {
      setError(cause)
      return false
    } finally {
      saving.value = false
    }
  }

  async function probe(): Promise<void> {
    probing.value = true
    try {
      const view = await env.appInvoke<{ channels: ChannelProbe[] }>('vision.channels-probe')
      channels.value = view.channels ?? []
    } catch (cause) {
      setError(cause)
    } finally {
      probing.value = false
    }
  }

  async function refreshRecords(): Promise<void> {
    try {
      records.value = await env.appInvoke<RecordEntry[]>('vision.records-list', { limit: 50 })
    } catch (cause) {
      setError(cause)
    }
  }

  function selectProvider(provider: Provider): void {
    applyProviderChange(form, provider)
    // 切换供应商后旧密钥不适用：清空输入，让用户为新供应商录入；
    // 是否真的缺 key 以保存后的通道探测为准。
    form.apiKey = ''
    form.clearApiKey = false
  }

  function placeholders(): { endpoint: string; model: string } {
    const fromBackend = providers.value.find((item) => item.id === form.provider)
    if (fromBackend) {
      return { endpoint: fromBackend.endpoint, model: fromBackend.model }
    }
    return presetPlaceholders(form.provider)
  }

  /** 读取文件为 base64；超过上限时不进入内存，直接给可读错误 */
  async function pickImage(file: File): Promise<void> {
    clearError()
    const maxBytes = 8 * 1024 * 1024
    if (file.size > maxBytes) {
      setError('image-too-large: image exceeds 8 MB')
      return
    }
    const mime = file.type || 'image/png'
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(mime)) {
      setError('image-invalid: unsupported image mime')
      return
    }
    try {
      const dataUrl = await readAsDataUrl(file)
      const dataBase64 = dataUrl.split(',', 2)[1] ?? ''
      image.value = {
        name: file.name,
        mime,
        dataBase64,
        dataUrl,
        bytes: file.size,
      }
    } catch {
      setError('internal: failed to read image file')
    }
  }

  function readAsDataUrl(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(reader.error ?? new Error('read failed'))
      reader.readAsDataURL(file)
    })
  }

  function clearImage(): void {
    image.value = null
    result.value = null
  }

  async function recognize(): Promise<void> {
    if (!image.value || busy.value) return
    busy.value = true
    clearError()
    result.value = null
    try {
      const status = await env.appInvoke<JobStatus>('vision.recognize-submit', {
        image: { mime: image.value.mime, dataBase64: image.value.dataBase64 },
        prompt: prompt.value.trim() || undefined,
        callerTag: 'vision-service-page',
      })
      if (status.state !== 'completed') {
        setError(status.error?.kind ?? 'provider-error: recognition failed')
        return
      }
      const job = await env.appInvoke<JobResult>('vision.recognize-result', {
        jobId: status.jobId,
      })
      result.value = {
        channel: status.channel,
        provider: status.provider ?? 'local',
        model: job.model,
        text: job.text,
        elapsedMs: job.elapsedMs,
        imageBytes: job.imageBytes,
      }
      await refreshRecords()
    } catch (cause) {
      setError(cause)
    } finally {
      busy.value = false
    }
  }

  const localProbe = computed(() => channels.value.find((item) => item.channel === 'local') ?? null)
  const remoteProbe = computed(
    () => channels.value.find((item) => item.channel === 'remote') ?? null,
  )

  onBeforeUnmount(() => {
    if (savedTimer !== null) window.clearTimeout(savedTimer)
  })

  return {
    settings,
    hasLocalKey,
    hasRemoteKey,
    providers,
    channels,
    records,
    error,
    errorKey,
    loading,
    saving,
    saved,
    probing,
    formError,
    form,
    image,
    prompt,
    busy,
    result,
    localProbe,
    remoteProbe,
    load,
    save,
    probe,
    refreshRecords,
    selectProvider,
    placeholders,
    pickImage,
    clearImage,
    recognize,
  }
}
