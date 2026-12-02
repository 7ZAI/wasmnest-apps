/**
 * 语音服务取数与写入（移动端）
 *
 * 页面只通过插件命令面访问后端：设置、就绪探测、记录与凭据清除。识别本身
 * 由其他应用调用发起，本页不发起识别。所有失败都保留为结构化错误，不用
 * 空数据冒充成功。
 */
import { computed, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { randomHex } from '../utils/random'

/** 后端设置视图 */
export interface MobileRemoteSettings {
  enabled: boolean
  provider: string
  adapter: string
  endpoint: string
  model: string
  language: string
  contextPrompt: string
  allowInsecure: boolean
  xfyun: { language: string }
}

/** 完整设置 */
export interface MobileSettings {
  remote: MobileRemoteSettings
}

/** 凭据状态 */
export type CredentialState = 'set' | 'unset' | 'unreadable'

/** 就绪结论 */
export interface Readiness {
  ready: boolean
  reasons: string[]
  provider: string
}

/** `settings-get` 视图 */
export interface SettingsView {
  settings: MobileSettings
  readiness: Readiness
  credentialState: CredentialState
}

/** 一条识别元数据 */
export interface RecordEntry {
  id: string
  createdAt: number
  channel: string
  provider: string
  modelId: string
  language: string | null
  audioBytes: number
  textChars: number
  elapsedMs: number
  errorKind: string | null
  caller: string | null
}

/** 结构化错误 */
export interface ServiceError {
  kind: string
  message: string
}

/** 保存结果 */
export type SaveOutcome = { ok: true } | { ok: false; error: ServiceError }

/** 保存入参 */
export interface SaveInput {
  enabled: boolean
  /** 供应商；缺省沿用当前设置 */
  provider?: string
  adapter: string
  endpoint: string
  model: string
  language: string
  /** 讯飞语种（缺省 auto） */
  xfyunLanguage?: string
  contextPrompt: string
  allowInsecure: boolean
  /** 新 OpenAI API Key；空或省略 = 不修改 */
  apiKey?: string
  /** 删除已保存的 OpenAI 密钥 */
  clearApiKey?: boolean
  /** 新讯飞 APPID；空或省略 = 不修改 */
  xfyunAppId?: string
  /** 新讯飞 APIKey；空或省略 = 不修改 */
  xfyunApiKey?: string
  /** 删除已保存的讯飞两项凭据 */
  clearXfyunCredentials?: boolean
}

export interface ServiceDeps {
  /** 随机 hex（测试可注入固定值） */
  randomHex?: (byteLength: number) => string
}

const DEFAULT_RECORDS_LIMIT = 50

export function useSpeechService(context: Pick<PluginContext, 'commands'>, deps: ServiceDeps = {}) {
  const random = deps.randomHex ?? randomHex
  const view = ref<SettingsView | null>(null)
  const records = ref<RecordEntry[]>([])
  const loading = ref(false)
  const saving = ref(false)
  const probing = ref(false)
  const error = ref<ServiceError | null>(null)
  const recordsError = ref<ServiceError | null>(null)

  const readiness = computed(() => view.value?.readiness ?? null)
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

  function applyView(payload: SettingsView): void {
    view.value = {
      settings: payload.settings,
      readiness: payload.readiness,
      credentialState: payload.credentialState,
    }
  }

  async function loadSettings(): Promise<void> {
    error.value = null
    try {
      const payload = await invoke<SettingsView | undefined>('speech.settings-get')
      if (!payload || typeof payload !== 'object' || !payload.settings) {
        error.value = backendUnavailable()
        return
      }
      applyView(payload)
    } catch (cause) {
      error.value = normalizeError(cause)
    }
  }

  async function loadRecords(): Promise<void> {
    recordsError.value = null
    try {
      const payload = await invoke<RecordEntry[] | undefined>('speech.records-list', {
        limit: DEFAULT_RECORDS_LIMIT,
      })
      if (!Array.isArray(payload)) {
        recordsError.value = backendUnavailable()
        return
      }
      records.value = payload
    } catch (cause) {
      recordsError.value = normalizeError(cause)
    }
  }

  async function loadAll(): Promise<void> {
    loading.value = true
    try {
      await loadSettings()
      await loadRecords()
    } finally {
      loading.value = false
    }
  }

  async function save(input: SaveInput): Promise<SaveOutcome> {
    saving.value = true
    try {
      const payload: Record<string, unknown> = {
        remote: {
          enabled: input.enabled,
          provider: input.provider ?? view.value?.settings.remote.provider ?? 'xfyun-rtasr',
          adapter: input.adapter,
          endpoint: input.endpoint,
          model: input.model,
          language: input.language,
          contextPrompt: input.contextPrompt,
          xfyun: { language: input.xfyunLanguage ?? 'auto' },
        },
        allowInsecure: input.allowInsecure,
      }
      if (input.clearApiKey) {
        payload.apiKey = ''
      } else if (input.apiKey && input.apiKey !== '') {
        payload.apiKey = input.apiKey
        payload.apiKeyNonce = random(24)
      }
      if (input.clearXfyunCredentials) {
        payload.xfyun = { appId: '', apiKey: '' }
      } else if (
        (input.xfyunAppId && input.xfyunAppId !== '') ||
        (input.xfyunApiKey && input.xfyunApiKey !== '')
      ) {
        payload.xfyun = {
          appId: input.xfyunAppId && input.xfyunAppId !== '' ? input.xfyunAppId : undefined,
          appIdNonce: input.xfyunAppId ? random(24) : undefined,
          apiKey: input.xfyunApiKey && input.xfyunApiKey !== '' ? input.xfyunApiKey : undefined,
          apiKeyNonce: input.xfyunApiKey ? random(24) : undefined,
        }
      }
      const result = await invoke<
        | ({
            ok: true
          } & SettingsView)
        | { ok: false; error?: ServiceError }
        | undefined
      >('speech.settings-set', payload)
      if (!result || typeof result !== 'object') {
        return { ok: false, error: backendUnavailable() }
      }
      if (!result.ok) {
        return {
          ok: false,
          error: result.error ?? { kind: 'internal', message: 'settings-set failed' },
        }
      }
      applyView(result as { ok: true } & SettingsView)
      return { ok: true }
    } catch (cause) {
      return { ok: false, error: normalizeError(cause) }
    } finally {
      saving.value = false
    }
  }

  async function clearCredential(): Promise<SaveOutcome> {
    saving.value = true
    try {
      const provider = view.value?.settings.remote.provider
      const payload =
        provider === 'xfyun-rtasr' ? { xfyun: { appId: '', apiKey: '' } } : { apiKey: '' }
      const result = await invoke<
        | ({
            ok: true
          } & SettingsView)
        | { ok: false; error?: ServiceError }
        | undefined
      >('speech.settings-set', payload)
      if (!result || typeof result !== 'object') {
        return { ok: false, error: backendUnavailable() }
      }
      if (!result.ok) {
        return {
          ok: false,
          error: result.error ?? { kind: 'internal', message: 'settings-set failed' },
        }
      }
      applyView(result as { ok: true } & SettingsView)
      return { ok: true }
    } catch (cause) {
      return { ok: false, error: normalizeError(cause) }
    } finally {
      saving.value = false
    }
  }

  async function probe(): Promise<SaveOutcome> {
    probing.value = true
    try {
      const payload = await invoke<
        | {
            readiness: Readiness
            credentialState: CredentialState
          }
        | undefined
      >('speech.channels-probe')
      if (!payload || typeof payload !== 'object') {
        return { ok: false, error: backendUnavailable() }
      }
      if (view.value) {
        view.value = {
          ...view.value,
          readiness: payload.readiness,
          credentialState: payload.credentialState,
        }
      }
      return { ok: true }
    } catch (cause) {
      return { ok: false, error: normalizeError(cause) }
    } finally {
      probing.value = false
    }
  }

  return {
    view,
    records,
    loading,
    saving,
    probing,
    error,
    recordsError,
    readiness,
    credentialState,
    loadSettings,
    loadRecords,
    loadAll,
    save,
    clearCredential,
    probe,
  }
}

export type SpeechService = ReturnType<typeof useSpeechService>
