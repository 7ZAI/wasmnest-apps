/**
 * 设置表单的纯逻辑：默认值 / 从服务设置同步 / 生成补丁 / 前置校验。
 *
 * 后端仍做最终校验；这里只把明显缺项在提交前标出来，避免无意义往返。
 */

export type Provider = 'openai' | 'xfyun-rtasr'

/** 切换供应商时由 UI 预填；后端不写默认值 */
export const XFYUN_DEFAULT_ENDPOINT = 'wss://rtasr.xfyun.cn/v1/ws'

export type XfyunLanguage = 'auto' | 'zh' | 'en'

export interface XfyunSettings {
  language: XfyunLanguage
}

export interface SpeechSettings {
  remote: {
    enabled: boolean
    provider?: Provider
    endpoint: string
    adapter: string
    model: string
    language?: string
    xfyun?: XfyunSettings
  }
}

export interface SettingsForm {
  remoteEnabled: boolean
  provider: Provider
  endpoint: string
  remoteModel: string
  remoteLanguage: string
  xfyunLanguage: XfyunLanguage
  apiKey: string
  clearKey: boolean
  xfyunAppId: string
  xfyunApiKey: string
  clearXfyunAppId: boolean
  clearXfyunApiKey: boolean
  /** 移动端额外字段：适配器 / 上下文提示 / 明文端点确认（桌面端忽略） */
  adapter: string
  contextPrompt: string
  allowInsecure: boolean
}

export const DEFAULT_FORM: SettingsForm = {
  remoteEnabled: false,
  provider: 'xfyun-rtasr',
  endpoint: XFYUN_DEFAULT_ENDPOINT,
  remoteModel: 'rtasr',
  remoteLanguage: 'auto',
  xfyunLanguage: 'auto',
  apiKey: '',
  clearKey: false,
  xfyunAppId: '',
  xfyunApiKey: '',
  clearXfyunAppId: false,
  clearXfyunApiKey: false,
  adapter: 'openai-compatible',
  contextPrompt: '',
  allowInsecure: false,
}

export function formFromSettings(settings: SpeechSettings): SettingsForm {
  return {
    remoteEnabled: settings.remote.enabled,
    provider: settings.remote.provider ?? 'xfyun-rtasr',
    endpoint: settings.remote.endpoint,
    remoteModel: settings.remote.model,
    remoteLanguage: settings.remote.language ?? 'auto',
    xfyunLanguage: settings.remote.xfyun?.language ?? 'auto',
    apiKey: '',
    clearKey: false,
    xfyunAppId: '',
    xfyunApiKey: '',
    clearXfyunAppId: false,
    clearXfyunApiKey: false,
    adapter: (settings.remote as { adapter?: string }).adapter ?? 'openai-compatible',
    contextPrompt: (settings.remote as { contextPrompt?: string }).contextPrompt ?? '',
    allowInsecure: (settings.remote as { allowInsecure?: boolean }).allowInsecure === true,
  }
}

/** 校验码（前端映射为 i18n key；后端仍会再校验一次） */
export type FormError =
  | 'endpointRequired'
  | 'endpointInvalid'
  | 'endpointSchemeInvalid'
  | 'apiKeyRequired'
  | 'apiKeyInvalid'
  | 'appIdRequired'
  | 'appIdInvalid'

export interface StoredCredentials {
  appId: boolean
  apiKey: boolean
}

const NO_STORED: StoredCredentials = { appId: false, apiKey: false }

export function validateForm(
  form: SettingsForm,
  hasKey: boolean,
  stored: StoredCredentials = NO_STORED,
): FormError | null {
  if (!form.remoteEnabled) return null
  const endpoint = form.endpoint.trim()
  if (!endpoint) return 'endpointRequired'
  if (form.provider === 'xfyun-rtasr') {
    if (!/^wss:\/\//i.test(endpoint)) return 'endpointSchemeInvalid'
    if (!stored.appId && !form.xfyunAppId.trim()) return 'appIdRequired'
    if (!stored.appId && form.clearXfyunAppId) return 'appIdRequired'
    const appId = form.xfyunAppId.trim()
    if (appId && appId.length !== 8) return 'appIdInvalid'
    const apiKey = form.xfyunApiKey.trim()
    if (!stored.apiKey && !apiKey) return 'apiKeyRequired'
    if (form.clearXfyunApiKey) return 'apiKeyRequired'
    if (apiKey && apiKey.length !== 32) return 'apiKeyInvalid'
    return null
  }
  if (!/^https?:\/\//i.test(endpoint)) return 'endpointInvalid'
  if (!hasKey && !form.apiKey.trim()) return 'apiKeyRequired'
  if (form.clearKey) return 'apiKeyRequired'
  return null
}

/** 生成 `settings-set` 补丁；凭据只在用户输入或明确清除时出现 */
export function buildPatch(form: SettingsForm): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    remote: {
      enabled: form.remoteEnabled,
      provider: form.provider,
      endpoint: form.endpoint.trim(),
      adapter: 'openai-compatible',
      model: form.remoteModel.trim(),
      language: form.remoteLanguage,
      xfyun: {
        language: form.xfyunLanguage,
      },
    },
  }
  if (form.apiKey.trim()) {
    patch.apiKey = form.apiKey.trim()
  } else if (form.clearKey) {
    patch.apiKey = ''
  }
  const xfyun: Record<string, string> = {}
  if (form.xfyunAppId.trim()) xfyun.appId = form.xfyunAppId.trim()
  else if (form.clearXfyunAppId) xfyun.appId = ''
  if (form.xfyunApiKey.trim()) xfyun.apiKey = form.xfyunApiKey.trim()
  else if (form.clearXfyunApiKey) xfyun.apiKey = ''
  if (Object.keys(xfyun).length > 0) {
    patch.xfyun = xfyun
  }
  return patch
}

/**
 * 切换供应商时的 UI 预填：只改表单字段，不写设置 blob。
 * 预填值用户可见可改；切回 OpenAI 时清掉讯飞默认端点，避免 scheme 校验失败。
 */
export function applyProviderChange(form: SettingsForm, provider: Provider): void {
  if (form.provider === provider) return
  form.provider = provider
  const endpoint = form.endpoint.trim()
  if (provider === 'xfyun-rtasr') {
    if (!endpoint || /^https?:\/\//i.test(endpoint)) {
      form.endpoint = XFYUN_DEFAULT_ENDPOINT
    }
    if (!form.remoteModel.trim() || form.remoteModel.trim() === 'whisper-1') {
      form.remoteModel = 'rtasr'
    }
    return
  }
  if (endpoint === XFYUN_DEFAULT_ENDPOINT) {
    form.endpoint = ''
  }
  if (form.remoteModel.trim() === 'rtasr') {
    form.remoteModel = 'whisper-1'
  }
}
