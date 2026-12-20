/** Vision 服务共享类型（双端共用；wire 字段与 Rust 命令面一致） */

export type Provider = 'qwen' | 'zhipu' | 'doubao' | 'hunyuan'
export type Mode = 'auto' | 'local-only' | 'remote-only'
export type CredentialState = 'set' | 'unset' | 'unreadable'

export interface ProviderPreset {
  id: Provider
  name: string
  endpoint: string
  model: string
}

export interface ProviderInfo {
  id: Provider
  name: string
  endpoint: string
  model: string
}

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

export interface VisionLimits {
  maxImageBytes: number
  maxPromptChars: number
  minMaxTokens: number
  maxMaxTokens: number
}

export interface SettingsView {
  settings: VisionSettings
  hasLocalKey: boolean
  hasRemoteKey: boolean
  credentialState: CredentialState
  providers: ProviderInfo[]
  limits: VisionLimits
  readiness?: string | null
}

export interface ChannelProbe {
  channel: 'local' | 'remote'
  available: boolean
  reason?: string | null
  readiness?: string
  provider?: string
  endpoint?: string
  model?: string
  hasKey?: boolean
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

export interface JobStatus {
  jobId: string
  state: 'completed' | 'failed' | 'cancelled'
  channel?: string
  provider?: string | null
  modelId?: string
  elapsedMs?: number
  imageBytes?: number
  error?: ServiceError | null
}

export interface JobResult {
  jobId?: string
  text: string
  model: string
  elapsedMs: number
  imageBytes: number
}

export interface PickedImage {
  mime: string
  dataBase64: string
  dataUrl: string
  bytes: number
}

export interface TestResult {
  channel: string
  provider: string
  model: string
  text: string
  elapsedMs: number
  imageBytes: number
}

export interface ServiceError {
  kind: string
  message: string
}

/** 页面命令的错误回执（NSH host.call 信封不携带技术明细，分类随 JSON 返回） */
export interface ErrorPayload {
  ok: false
  error: ServiceError
}

export interface SettingsPayloadSuccess {
  ok?: boolean
  settings?: VisionSettings
  hasLocalKey?: boolean
  hasRemoteKey?: boolean
  credentialState?: CredentialState
  providers?: ProviderInfo[]
  limits?: Partial<VisionLimits>
  readiness?: string | null
}
