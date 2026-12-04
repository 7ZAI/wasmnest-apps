/**
 * 设置表单的纯逻辑：默认值 / 从服务设置同步 / 生成补丁 / 前置校验。
 *
 * 后端仍做最终校验；这里只把明显缺项在提交前标出来，避免无意义往返。
 */

export type Provider = 'qwen' | 'zhipu' | 'doubao' | 'hunyuan'
export type Mode = 'auto' | 'local-only' | 'remote-only'

export interface ProviderPreset {
  id: Provider
  name: string
  endpoint: string
  model: string
}

/** 与后端 `providers.rs` 预设保持一致；后端返回的 presets 优先用于展示 */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'qwen',
    name: 'Qwen VL',
    endpoint:
      'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
    model: 'qwen-vl-max-latest',
  },
  {
    id: 'zhipu',
    name: 'GLM Vision',
    endpoint: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    model: 'glm-4.6v-flash',
  },
  {
    id: 'doubao',
    name: 'Doubao Vision',
    endpoint: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    model: 'doubao-seed-1-6-vision-250815',
  },
  {
    id: 'hunyuan',
    name: 'Hunyuan Vision',
    endpoint: 'https://tokenhub.tencentmaas.com/v1/chat/completions',
    model: 'hy-vision-2.0-instruct',
  },
]

export const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:11434/api/chat'
export const DEFAULT_LOCAL_MODEL = 'qwen2.5vl:7b'
export const DEFAULT_MAX_TOKENS = 1024
export const MIN_MAX_TOKENS = 32
export const MAX_MAX_TOKENS = 8192

export interface VisionSettings {
  mode: Mode
  local: { enabled: boolean; endpoint: string; model: string }
  remote: {
    enabled: boolean
    provider: Provider
    endpoint: string
    model: string
    maxTokens: number
  }
}

export interface SettingsForm {
  mode: Mode
  localEnabled: boolean
  localEndpoint: string
  localModel: string
  localApiKey: string
  clearLocalKey: boolean
  remoteEnabled: boolean
  provider: Provider
  endpoint: string
  remoteModel: string
  maxTokens: string
  apiKey: string
  clearApiKey: boolean
}

export const DEFAULT_FORM: SettingsForm = {
  mode: 'auto',
  localEnabled: true,
  localEndpoint: DEFAULT_LOCAL_ENDPOINT,
  localModel: DEFAULT_LOCAL_MODEL,
  localApiKey: '',
  clearLocalKey: false,
  remoteEnabled: false,
  provider: 'qwen',
  endpoint: '',
  remoteModel: '',
  maxTokens: String(DEFAULT_MAX_TOKENS),
  apiKey: '',
  clearApiKey: false,
}

export function defaultSettings(): VisionSettings {
  return {
    mode: 'auto',
    local: { enabled: true, endpoint: '', model: '' },
    remote: {
      enabled: false,
      provider: 'qwen',
      endpoint: '',
      model: '',
      maxTokens: DEFAULT_MAX_TOKENS,
    },
  }
}

export function formFromSettings(settings: VisionSettings): SettingsForm {
  return {
    mode: settings.mode,
    localEnabled: settings.local.enabled,
    localEndpoint: settings.local.endpoint,
    localModel: settings.local.model,
    localApiKey: '',
    clearLocalKey: false,
    remoteEnabled: settings.remote.enabled,
    provider: settings.remote.provider,
    endpoint: settings.remote.endpoint,
    remoteModel: settings.remote.model,
    maxTokens: String(settings.remote.maxTokens),
    apiKey: '',
    clearApiKey: false,
  }
}

/** 表单 → 后端补丁（凭据只在明确填写 / 勾选清除时下发） */
export function buildPatch(form: SettingsForm): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    mode: form.mode,
    local: {
      enabled: form.localEnabled,
      endpoint: form.localEndpoint.trim(),
      model: form.localModel.trim(),
    },
    remote: {
      enabled: form.remoteEnabled,
      provider: form.provider,
      endpoint: form.endpoint.trim(),
      model: form.remoteModel.trim(),
      maxTokens: parseMaxTokens(form.maxTokens),
    },
  }
  if (form.clearLocalKey) {
    patch.localApiKey = ''
  } else if (form.localApiKey.trim()) {
    patch.localApiKey = form.localApiKey.trim()
  }
  if (form.clearApiKey) {
    patch.apiKey = ''
  } else if (form.apiKey.trim()) {
    patch.apiKey = form.apiKey.trim()
  }
  return patch
}

export function parseMaxTokens(value: string): number {
  const parsed = Number.parseInt(value.trim(), 10)
  return Number.isFinite(parsed) ? parsed : DEFAULT_MAX_TOKENS
}

/** 校验码（前端映射为 i18n key；后端仍会再校验一次） */
export type FormError =
  | 'endpointRequired'
  | 'endpointSchemeInvalid'
  | 'modelRequired'
  | 'maxTokensInvalid'
  | 'apiKeyRequired'

/**
 * 前置校验：只在对应通道启用时检查。
 *
 * `hasStoredKey` 表示后端已保存密钥；已保存时表单留空不算缺项。
 */
export function validateForm(
  form: SettingsForm,
  hasLocalKey: boolean,
  hasRemoteKey: boolean,
): FormError | null {
  if (form.mode !== 'remote-only' && form.localEnabled) {
    const endpoint = form.localEndpoint.trim() || DEFAULT_LOCAL_ENDPOINT
    if (!/^https?:\/\//i.test(endpoint)) return 'endpointSchemeInvalid'
  }
  if (form.mode !== 'local-only' && form.remoteEnabled) {
    const endpoint = form.endpoint.trim() || presetOf(form.provider).endpoint
    if (!endpoint) return 'endpointRequired'
    if (!/^https?:\/\//i.test(endpoint)) return 'endpointSchemeInvalid'
    const model = form.remoteModel.trim() || presetOf(form.provider).model
    if (!model) return 'modelRequired'
    const maxTokens = parseMaxTokens(form.maxTokens)
    if (maxTokens < MIN_MAX_TOKENS || maxTokens > MAX_MAX_TOKENS) return 'maxTokensInvalid'
    if (!hasRemoteKey && !form.apiKey.trim() && !form.clearApiKey) return 'apiKeyRequired'
  }
  // 本地凭据是可选的：本地服务多数无鉴权
  if (hasLocalKey && form.clearLocalKey && form.localApiKey.trim()) {
    return null
  }
  return null
}

export function presetOf(provider: Provider): ProviderPreset {
  return PROVIDER_PRESETS.find((preset) => preset.id === provider) ?? PROVIDER_PRESETS[0]
}

/**
 * 切换供应商：仅当端点 / 模型仍是上一个供应商的预设（或为空）时替换为新预设，
 * 用户手填过的地址不被覆盖。
 */
export function applyProviderChange(form: SettingsForm, next: Provider): void {
  const previous = presetOf(form.provider)
  if (!form.endpoint.trim() || form.endpoint.trim() === previous.endpoint) {
    form.endpoint = ''
  }
  if (!form.remoteModel.trim() || form.remoteModel.trim() === previous.model) {
    form.remoteModel = ''
  }
  form.provider = next
}

/** 表单展示用：端点 / 模型的预设占位 */
export function presetPlaceholders(provider: Provider): { endpoint: string; model: string } {
  const preset = presetOf(provider)
  return { endpoint: preset.endpoint, model: preset.model }
}
