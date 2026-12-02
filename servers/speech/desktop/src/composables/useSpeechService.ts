/**
 * Speech 服务页的数据与动作。
 *
 * 所有宿主调用都经 `env.appInvoke`（插件命令面）；本 composable 不做网络、文件
 * 或导航原语。轮询定时器在卸载时统一清理。
 */
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import type { AppMountEnv } from '../entry'
import {
  applyProviderChange,
  buildPatch,
  formFromSettings,
  validateForm,
  type FormError,
  type Provider,
  type SettingsForm,
  type SpeechSettings,
} from './settingsForm'

export interface ModelInfo {
  id: string
  name: string
  description: string
  languages: string[]
  sizeBytes: number
  installed: boolean
  downloading: boolean
  recommended: boolean
}

export interface ModelStatus {
  modelId: string
  state: 'idle' | 'downloading' | 'verifying' | 'installed' | 'error'
  downloadedBytes: number
  totalBytes: number
  message?: string | null
}

export type SessionState =
  'idle' | 'connecting' | 'streaming' | 'finalizing' | 'completed' | 'failed' | 'cancelled'

export type Readiness =
  | 'not-enabled'
  | 'not-configured'
  | 'missing-credentials'
  | 'clock-unavailable'
  | 'ready'
  | 'last-failed'

export interface ChannelProbe {
  channel: 'local' | 'remote'
  available: boolean
  reason?: string | null
  provider?: Provider
  readiness?: Readiness
  credentials?: { appId: boolean; apiKey: boolean }
  clockOk?: boolean
  lastError?: string | null
}

export interface JobView {
  jobId: string
  state: 'running' | 'completed' | 'failed' | 'cancelled'
  channel: 'local' | 'remote'
  provider?: Provider | null
  modelId: string
  language?: string | null
  text?: string | null
  partialText?: string | null
  committedText?: string | null
  tentativeText?: string | null
  seq?: number
  droppedInterimSegments?: number
  ownerKey?: string | null
  retryable?: boolean
  replayAvailable?: boolean
  noSpeech?: boolean
  sessionState?: SessionState | null
  segments?: Array<{ text: string; startMs: number; endMs: number; isFinal: boolean }>
  error?: { kind: string; message: string } | null
  elapsedMs: number
  audioBytes?: number
}

/** 桌面端生成的移动共享视图 */
export interface RemoteShareView {
  uri: string
  provider: 'openai-compatible' | 'xfyun-rtasr'
  endpoint: string
  model: string
  language: string
  insecureHttp: boolean
  generatedAt: number
}

export interface RecordEntry {
  id: string
  createdAt: number
  channel: 'local' | 'remote'
  provider?: Provider | null
  modelId: string
  language?: string | null
  audioBytes: number
  textChars: number
  elapsedMs: number
  errorKind?: string | null
  callerTag?: string | null
}

export interface CaptureView extends Partial<Omit<JobView, 'jobId'>> {
  offset: number
  bytes: number
  level: { rms: number; peak: number; windowSamples: number } | null
  truncated: boolean
  autoFinished?: boolean
  jobId?: string
}

export interface CaptureState {
  bytes: number
  level: number | null
  truncated: boolean
  provider: Provider | null
  sessionState: SessionState
  partialText: string
  committedText: string
  tentativeText: string
  seq: number
  noSpeech: boolean
  error: { kind: string; message: string } | null
}

/** 录音中的拉取周期：首字可见目标 800 ms，100 ms 周期留出网络往返余量。 */
export const PULL_INTERVAL_MS = 100

export type SettingsFocus = 'endpoint' | 'credentials' | 'readiness' | null

function errorText(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.message
  return JSON.stringify(value)
}

/** 开始录音失败时按错误 kind 选择需要聚焦的设置区域。 */
export function focusTargetForError(value: unknown): SettingsFocus {
  const message = errorText(value)
  if (message.includes('capture-already-running')) return null
  if (message.includes('clock-unavailable')) return 'readiness'
  if (message.includes('auth-failed')) return 'credentials'
  if (message.includes('provider-not-configured')) {
    return /(appid|apikey|api key|credential)/i.test(message) ? 'credentials' : 'endpoint'
  }
  return null
}

export function useSpeechService(env: AppMountEnv) {
  const settings = ref<SpeechSettings | null>(null)
  const hasKey = ref(false)
  const hasAppId = ref(false)
  const hasApiKey = ref(false)
  const models = ref<ModelInfo[]>([])
  const channels = ref<ChannelProbe[]>([])
  const records = ref<RecordEntry[]>([])
  const job = ref<JobView | null>(null)
  const remoteShare = ref<RemoteShareView | null>(null)
  const shareBusy = ref(false)
  const shareError = ref<string | null>(null)
  const error = ref<string | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const saved = ref(false)
  const formError = ref<FormError | null>(null)
  const recording = ref(false)
  const captureToken = ref<string | null>(null)
  const settingsFocus = ref<SettingsFocus>(null)
  const capture = reactive<CaptureState>({
    bytes: 0,
    level: null,
    truncated: false,
    provider: null,
    sessionState: 'idle',
    partialText: '',
    committedText: '',
    tentativeText: '',
    seq: 0,
    noSpeech: false,
    error: null,
  })
  const modelStatuses = reactive<Record<string, ModelStatus>>({})
  const form = reactive<SettingsForm>(formFromSettings(defaultSettings()))

  const modelTimers = new Map<string, number>()
  let captureTimer: number | null = null
  let jobTimer: number | null = null
  let capturePullPromise: Promise<void> | null = null
  let startCapturePromise: Promise<void> | null = null
  let captureGeneration = 0
  let disposed = false
  let lastCaptureSeq = 0

  function defaultSettings(): SpeechSettings {
    return {
      mode: 'auto',
      local: { enabled: true, modelId: 'small', language: 'auto' },
      remote: {
        enabled: false,
        provider: 'xfyun-rtasr',
        endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
        adapter: 'openai-compatible',
        model: 'rtasr',
        xfyun: { language: 'auto' },
      },
    }
  }

  function syncForm(next: SpeechSettings | null): void {
    const source = next ?? defaultSettings()
    Object.assign(form, formFromSettings(source))
  }

  function storedCredentials(): { appId: boolean; apiKey: boolean } {
    return {
      appId: hasAppId.value,
      apiKey: hasApiKey.value,
    }
  }

  function setError(value: unknown): void {
    error.value =
      typeof value === 'string'
        ? value
        : value instanceof Error
          ? value.message
          : JSON.stringify(value)
  }

  async function loadAll(): Promise<void> {
    loading.value = true
    error.value = null
    try {
      const [settingsView, modelView, channelView, recordView] = await Promise.all([
        env.appInvoke<{
          settings: SpeechSettings
          hasKey: boolean
          hasAppId?: boolean
          hasApiKey?: boolean
        }>('speech.settings-get'),
        env.appInvoke<{ models: ModelInfo[] }>('speech.models-list'),
        env.appInvoke<{ channels: ChannelProbe[] }>('speech.channels-probe'),
        env.appInvoke<RecordEntry[]>('speech.records-list', { limit: 50 }),
      ])
      settings.value = settingsView.settings
      hasKey.value = settingsView.hasKey
      hasAppId.value = settingsView.hasAppId ?? false
      hasApiKey.value = settingsView.hasApiKey ?? false
      syncForm(settingsView.settings)
      models.value = modelView.models
      channels.value = channelView.channels
      records.value = recordView
    } catch (value) {
      setError(value)
    } finally {
      loading.value = false
    }
  }

  async function loadModels(): Promise<void> {
    try {
      const view = await env.appInvoke<{ models: ModelInfo[] }>('speech.models-list')
      models.value = view.models
    } catch (value) {
      setError(value)
    }
  }

  async function loadRecords(): Promise<void> {
    try {
      records.value = await env.appInvoke<RecordEntry[]>('speech.records-list', { limit: 50 })
    } catch (value) {
      setError(value)
    }
  }

  async function probeChannels(): Promise<void> {
    try {
      const view = await env.appInvoke<{ channels: ChannelProbe[] }>('speech.channels-probe')
      channels.value = view.channels
    } catch (value) {
      setError(value)
    }
  }

  function setProvider(provider: Provider): void {
    applyProviderChange(form, provider)
    formError.value = null
    saved.value = false
    clearShare()
  }

  /** 生成移动端共享二维码载荷；清除旧结果，失败时保留可读错误 */
  async function createShare(): Promise<boolean> {
    shareBusy.value = true
    shareError.value = null
    remoteShare.value = null
    try {
      remoteShare.value = await env.appInvoke<RemoteShareView>('speech.share-create')
      return true
    } catch (value) {
      shareError.value = errorText(value)
      return false
    } finally {
      shareBusy.value = false
    }
  }

  function clearShare(): void {
    remoteShare.value = null
    shareError.value = null
  }

  async function save(): Promise<boolean> {
    busy.value = true
    error.value = null
    saved.value = false
    formError.value = validateForm(form, hasKey.value, storedCredentials())
    if (formError.value) {
      busy.value = false
      return false
    }
    try {
      const view = await env.appInvoke<{
        settings: SpeechSettings
        hasKey: boolean
        hasAppId?: boolean
        hasApiKey?: boolean
      }>('speech.settings-set', buildPatch(form))
      settings.value = view.settings
      hasKey.value = view.hasKey
      hasAppId.value = view.hasAppId ?? hasAppId.value
      hasApiKey.value = view.hasApiKey ?? hasApiKey.value
      form.apiKey = ''
      form.clearKey = false
      form.xfyunAppId = ''
      form.xfyunApiKey = ''
      form.clearXfyunAppId = false
      form.clearXfyunApiKey = false
      syncForm(view.settings)
      saved.value = true
      await probeChannels()
      return true
    } catch (value) {
      setError(value)
      return false
    } finally {
      busy.value = false
    }
  }

  async function downloadModel(modelId: string): Promise<void> {
    error.value = null
    try {
      const status = await env.appInvoke<ModelStatus>('speech.model-download', { modelId })
      modelStatuses[modelId] = status
      await loadModels()
      startModelPolling(modelId)
    } catch (value) {
      setError(value)
    }
  }

  function startModelPolling(modelId: string): void {
    if (modelTimers.has(modelId)) return
    const timer = window.setInterval(async () => {
      try {
        const status = await env.appInvoke<ModelStatus>('speech.model-status', { modelId })
        modelStatuses[modelId] = status
        if (status.state === 'installed' || status.state === 'error') {
          stopModelTimer(modelId)
          await loadModels()
        }
      } catch (value) {
        stopModelTimer(modelId)
        setError(value)
      }
    }, 800)
    modelTimers.set(modelId, timer)
  }

  function stopModelTimer(modelId: string): void {
    const timer = modelTimers.get(modelId)
    if (timer === undefined) return
    window.clearInterval(timer)
    modelTimers.delete(modelId)
  }

  async function removeModel(modelId: string): Promise<void> {
    error.value = null
    try {
      await env.appInvoke('speech.model-remove', { modelId })
      await loadModels()
      await probeChannels()
    } catch (value) {
      setError(value)
    }
  }

  function resetCaptureView(): void {
    capture.bytes = 0
    capture.level = null
    capture.truncated = false
    capture.provider = null
    capture.sessionState = 'idle'
    capture.partialText = ''
    capture.committedText = ''
    capture.tentativeText = ''
    capture.seq = 0
    capture.noSpeech = false
    capture.error = null
    lastCaptureSeq = 0
  }

  function startCapture(): Promise<void> {
    if (startCapturePromise) return startCapturePromise
    error.value = null
    settingsFocus.value = null
    resetCaptureView()
    const generation = ++captureGeneration
    const operation = (async () => {
      try {
        const view = await env.appInvoke<{
          provider?: Provider
          sessionState?: SessionState
          sessionId?: string
        }>('speech.capture-start')
        if (disposed || generation !== captureGeneration) {
          await env.appInvoke('speech.capture-abort').catch(() => undefined)
          return
        }
        captureToken.value = view?.sessionId ?? null
        capture.provider = view?.provider ?? null
        capture.sessionState = view?.sessionState ?? 'idle'
        recording.value = true
        captureTimer = window.setInterval(() => {
          void pullCapture()
        }, PULL_INTERVAL_MS)
      } catch (value) {
        if (!disposed && generation === captureGeneration) {
          recording.value = false
          setError(value)
          settingsFocus.value = focusTargetForError(value)
        }
      } finally {
        startCapturePromise = null
      }
    })()
    startCapturePromise = operation
    return operation
  }

  function applyCaptureView(view: CaptureView): void {
    capture.bytes = view.bytes
    capture.level = view.level ? view.level.rms : null
    capture.truncated = capture.truncated || view.truncated
    if (!view.provider) return
    capture.provider = view.provider
    capture.sessionState = view.sessionState ?? 'streaming'
    capture.error = view.error ?? null
    capture.noSpeech = view.noSpeech === true
    const seq = view.seq ?? 0
    if (seq > lastCaptureSeq) {
      lastCaptureSeq = seq
      capture.partialText = view.partialText ?? ''
      capture.committedText = view.committedText ?? ''
      capture.tentativeText = view.tentativeText ?? ''
      capture.seq = seq
    }
  }

  function pullCapture(): Promise<void> {
    if (capturePullPromise) return capturePullPromise
    if (!recording.value) return Promise.resolve()
    const generation = captureGeneration
    const operation = (async () => {
      try {
        const view = await env.appInvoke<CaptureView>('speech.capture-pull')
        if (disposed || generation !== captureGeneration || !recording.value) return
        applyCaptureView(view)
        if (view.autoFinished && view.jobId) {
          const { channel, modelId, state, elapsedMs } = view
          if (!channel || !modelId || !state || elapsedMs === undefined) {
            recording.value = false
            clearCaptureTimer()
            setError('auto-finished capture returned incomplete job metadata')
            return
          }
          // 软上限到点：宿主侧已按用户停止同路径收尾并建任务，切到任务轮询
          recording.value = false
          clearCaptureTimer()
          job.value = { ...view, jobId: view.jobId, channel, modelId, state, elapsedMs }
          startJobPolling(view.jobId)
          await loadRecords()
          return
        }
        if (view.sessionState === 'failed' || view.sessionState === 'cancelled') {
          recording.value = false
          clearCaptureTimer()
          void finishFailedCapture(generation)
        }
      } catch (value) {
        if (!disposed && generation === captureGeneration && recording.value) {
          recording.value = false
          setError(value)
          await abortCapture()
        }
      } finally {
        capturePullPromise = null
      }
    })()
    capturePullPromise = operation
    return operation
  }

  async function finishFailedCapture(generation: number): Promise<void> {
    try {
      const view = await env.appInvoke<JobView & { audioBytes?: number }>('speech.capture-stop')
      if (disposed || generation !== captureGeneration) return
      if (view?.jobId) {
        job.value = { ...view, state: view.state ?? 'running' }
        startJobPolling(view.jobId)
        await loadRecords()
      }
    } catch (value) {
      if (errorText(value).includes('capture-not-running')) return
      if (!disposed) setError(value)
    }
  }

  async function retryJob(): Promise<void> {
    const sessionId = captureToken.value
    if (!sessionId || job.value?.retryable !== true) return
    try {
      const view = await env.appInvoke<JobView>('speech.replay-retry', { sessionId })
      if (disposed) return
      job.value = view
      if (view.jobId) startJobPolling(view.jobId)
    } catch (value) {
      if (!disposed) setError(value)
    }
  }

  async function clearReplay(): Promise<void> {
    try {
      await env.appInvoke(
        'speech.replay-clear',
        captureToken.value ? { sessionId: captureToken.value } : {},
      )
      if (job.value) {
        job.value = { ...job.value, retryable: false, replayAvailable: false }
      }
    } catch (value) {
      if (!disposed) setError(value)
    }
  }

  async function stopCapture(): Promise<void> {
    if (!recording.value) return
    recording.value = false
    captureGeneration += 1
    clearCaptureTimer()
    try {
      const view = await env.appInvoke<JobView & { audioBytes?: number }>('speech.capture-stop')
      if (disposed) return
      job.value = { ...view, state: view.state ?? 'running' }
      startJobPolling(view.jobId)
      await loadRecords()
    } catch (value) {
      if (!disposed) setError(value)
    }
  }

  async function abortCapture(): Promise<void> {
    recording.value = false
    captureGeneration += 1
    clearCaptureTimer()
    try {
      await env.appInvoke('speech.capture-abort')
    } catch (value) {
      if (!disposed) setError(value)
    }
  }

  function startJobPolling(jobId: string): void {
    if (jobTimer !== null) {
      window.clearInterval(jobTimer)
      jobTimer = null
    }
    const poll = async () => {
      try {
        const view = await env.appInvoke<JobView>('speech.job-result', { jobId })
        job.value = view
        if (view.state !== 'running') {
          if (jobTimer !== null) {
            window.clearInterval(jobTimer)
            jobTimer = null
          }
          await loadRecords()
        }
      } catch (value) {
        if (jobTimer !== null) {
          window.clearInterval(jobTimer)
          jobTimer = null
        }
        setError(value)
      }
    }
    void poll()
    jobTimer = window.setInterval(() => {
      void poll()
    }, 600)
  }

  async function cancelJob(): Promise<void> {
    const id = job.value?.jobId
    if (!id) return
    try {
      await env.appInvoke('speech.job-cancel', { jobId: id })
      const view = await env.appInvoke<JobView>('speech.job-result', { jobId: id })
      job.value = view
    } catch (value) {
      setError(value)
    }
  }

  function clearCaptureTimer(): void {
    if (captureTimer !== null) {
      window.clearInterval(captureTimer)
      captureTimer = null
    }
  }

  function clearTimers(): void {
    clearCaptureTimer()
    for (const timer of modelTimers.values()) {
      window.clearInterval(timer)
    }
    modelTimers.clear()
    if (jobTimer !== null) {
      window.clearInterval(jobTimer)
      jobTimer = null
    }
  }

  onBeforeUnmount(() => {
    disposed = true
    captureGeneration += 1
    clearTimers()
    if (recording.value) {
      void abortCapture()
    }
  })

  const localChannel = computed(() => channels.value.find((channel) => channel.channel === 'local'))
  const remoteChannel = computed(() =>
    channels.value.find((channel) => channel.channel === 'remote'),
  )
  const installedModels = computed(() => models.value.filter((model) => model.installed))
  const selectedModelInstalled = computed(() =>
    models.value.some((model) => model.id === form.localModel && model.installed),
  )

  return {
    settings,
    hasKey,
    hasAppId,
    hasApiKey,
    models,
    channels,
    records,
    job,
    remoteShare,
    shareBusy,
    shareError,
    error,
    loading,
    busy,
    saved,
    formError,
    recording,
    settingsFocus,
    capture,
    modelStatuses,
    form,
    localChannel,
    remoteChannel,
    installedModels,
    selectedModelInstalled,
    loadAll,
    loadModels,
    loadRecords,
    probeChannels,
    setProvider,
    save,
    createShare,
    clearShare,
    downloadModel,
    removeModel,
    startCapture,
    stopCapture,
    retryJob,
    clearReplay,
    abortCapture,
    cancelJob,
  }
}

/** 字节数 → 人类可读（服务页诊断用） */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}
