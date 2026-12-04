/**
 * Vision 服务取数与写入（移动端）
 *
 * 页面只通过插件命令面访问后端：设置、就绪探测、记录与页内测试识别。
 * 所有失败都保留为结构化错误，不用空数据冒充成功。
 */
import { computed, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { randomHex } from '../utils/random'

export type Provider = 'qwen' | 'zhipu' | 'doubao' | 'hunyuan'

export interface ProviderInfo {
  id: Provider
  name: string
  endpoint: string
  model: string
}

export interface RemoteSettings {
  enabled: boolean
  provider: Provider
  endpoint: string
  model: string
  maxTokens: number
}

export interface VisionSettings {
  mode: 'auto' | 'local-only' | 'remote-only'
  local: { enabled: boolean; endpoint: string; model: string }
  remote: RemoteSettings
}

export type CredentialState = 'set' | 'unset' | 'unreadable'

export interface SettingsView {
  ok: boolean
  settings: VisionSettings
  readiness: string
  credentialState: CredentialState
  providers: ProviderInfo[]
  limits: {
    maxImageBytes: number
    maxPromptChars: number
    minMaxTokens: number
    maxMaxTokens: number
  }
}

export interface ChannelProbe {
  channel: 'local' | 'remote'
  available: boolean
  readiness?: string
  provider?: string
  endpoint?: string
  model?: string
  credentials?: string
}

export interface RecordEntry {
  id: string
  createdAt: number
  channel: string
  provider?: string | null
  modelId: string
  imageBytes: number
  textChars: number
  elapsedMs: number
  errorKind?: string | null
  callerTag?: string | null
}

export interface ServiceError {
  kind: string
  message: string
}

export interface RecognitionResult {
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

export function errorKeyOf(error: ServiceError | null): string | null {
  if (!error) return null
  return ERROR_KEYS[error.kind] ?? 'errorProviderError'
}

export function useVisionService(context: PluginContext) {
  const view = ref<SettingsView | null>(null)
  const records = ref<RecordEntry[]>([])
  const channels = ref<ChannelProbe[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const saved = ref(false)
  const probing = ref(false)
  const busy = ref(false)
  const error = ref<ServiceError | null>(null)
  const image = ref<PickedImage | null>(null)
  const result = ref<RecognitionResult | null>(null)

  const readiness = computed(() => view.value?.readiness ?? 'not-enabled')
  const credentialState = computed<CredentialState>(() => view.value?.credentialState ?? 'unset')

  async function invoke<T>(command: string, args?: unknown): Promise<T> {
    return args === undefined
      ? context.commands.execute(command)
      : context.commands.execute(command, args)
  }

  function normalizeError(cause: unknown): ServiceError {
    if (cause && typeof cause === 'object') {
      const record = cause as Record<string, unknown>
      if (typeof record.kind === 'string') {
        return {
          kind: record.kind,
          message: typeof record.message === 'string' ? record.message : '',
        }
      }
      if (typeof record.message === 'string') {
        return { kind: 'internal', message: record.message }
      }
    }
    return {
      kind: 'internal',
      message: cause instanceof Error ? cause.message : String(cause ?? ''),
    }
  }

  function backendUnavailable(): ServiceError {
    return { kind: 'internal', message: 'command returned no data' }
  }

  async function load(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const payload = await invoke<SettingsView | undefined>('vision.settings-get')
      if (!payload || payload.ok === false) {
        error.value = backendUnavailable()
        return
      }
      view.value = payload
      await Promise.all([probe(), refreshRecords()])
    } catch (cause) {
      error.value = normalizeError(cause)
    } finally {
      loading.value = false
    }
  }

  async function save(input: {
    enabled: boolean
    provider: Provider
    endpoint: string
    model: string
    maxTokens: number
    apiKey?: string
    clearApiKey?: boolean
  }): Promise<boolean> {
    saving.value = true
    saved.value = false
    error.value = null
    try {
      const patch: Record<string, unknown> = {
        // 移动端只有远端：显式写 remote-only，避免存下 auto 后在界面误导
        mode: input.enabled ? 'remote-only' : 'auto',
        remote: {
          enabled: input.enabled,
          provider: input.provider,
          endpoint: input.endpoint.trim(),
          model: input.model.trim(),
          maxTokens: input.maxTokens,
        },
      }
      if (input.clearApiKey) {
        patch.apiKey = ''
      } else if (input.apiKey?.trim()) {
        patch.apiKey = input.apiKey.trim()
        patch.nonceHex = randomHex(24)
      }
      const payload = await invoke<SettingsView | undefined>('vision.settings-set', patch)
      if (!payload || payload.ok === false) {
        const failed = payload as unknown as { error?: ServiceError } | undefined
        error.value = failed?.error ?? backendUnavailable()
        return false
      }
      view.value = payload
      saved.value = true
      window.setTimeout(() => {
        saved.value = false
      }, 2000)
      await probe()
      return true
    } catch (cause) {
      error.value = normalizeError(cause)
      return false
    } finally {
      saving.value = false
    }
  }

  async function probe(): Promise<void> {
    probing.value = true
    try {
      const payload = await invoke<{ ok?: boolean; channels?: ChannelProbe[] } | undefined>(
        'vision.channels-probe',
      )
      channels.value = payload?.channels ?? []
    } catch (cause) {
      error.value = normalizeError(cause)
    } finally {
      probing.value = false
    }
  }

  async function refreshRecords(): Promise<void> {
    try {
      const payload = await invoke<{ ok?: boolean; records?: RecordEntry[] } | undefined>(
        'vision.records-list',
        { limit: 50 },
      )
      records.value = Array.isArray(payload?.records) ? payload.records : []
    } catch (cause) {
      error.value = normalizeError(cause)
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

  async function pickImage(file: File): Promise<void> {
    error.value = null
    const maxBytes = view.value?.limits.maxImageBytes ?? 8 * 1024 * 1024
    if (file.size > maxBytes) {
      error.value = { kind: 'image-too-large', message: 'image exceeds the size limit' }
      return
    }
    const mime = file.type || 'image/png'
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].includes(mime)) {
      error.value = { kind: 'image-invalid', message: 'unsupported image mime' }
      return
    }
    try {
      const dataUrl = await readAsDataUrl(file)
      image.value = {
        name: file.name,
        mime,
        dataBase64: dataUrl.split(',', 2)[1] ?? '',
        dataUrl,
        bytes: file.size,
      }
    } catch {
      error.value = { kind: 'internal', message: 'failed to read image file' }
    }
  }

  function clearImage(): void {
    image.value = null
    result.value = null
  }

  async function recognize(prompt: string): Promise<void> {
    if (!image.value || busy.value) return
    busy.value = true
    error.value = null
    result.value = null
    try {
      const payload = await invoke<
        | {
            ok?: boolean
            state?: string
            text?: string
            model?: string
            elapsedMs?: number
            imageBytes?: number
            error?: ServiceError
          }
        | undefined
      >('vision.recognize-remote', {
        image: { mime: image.value.mime, dataBase64: image.value.dataBase64 },
        prompt: prompt.trim() || undefined,
        callerTag: 'vision-service-page',
      })
      if (!payload || payload.ok === false) {
        error.value = payload?.error ?? backendUnavailable()
        return
      }
      if (payload.state !== 'completed') {
        error.value = { kind: 'provider-error', message: 'recognition did not complete' }
        return
      }
      result.value = {
        text: payload.text ?? '',
        model: payload.model ?? '',
        elapsedMs: payload.elapsedMs ?? 0,
        imageBytes: payload.imageBytes ?? image.value.bytes,
      }
      await refreshRecords()
    } catch (cause) {
      error.value = normalizeError(cause)
    } finally {
      busy.value = false
    }
  }

  const remoteProbe = computed(
    () => channels.value.find((item) => item.channel === 'remote') ?? null,
  )

  return {
    view,
    records,
    channels,
    remoteProbe,
    loading,
    saving,
    saved,
    probing,
    busy,
    error,
    readiness,
    credentialState,
    image,
    result,
    load,
    save,
    probe,
    refreshRecords,
    pickImage,
    clearImage,
    recognize,
  }
}
