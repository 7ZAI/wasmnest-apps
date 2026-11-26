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
  | 'idle'
  | 'connecting'
  | 'streaming'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled'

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
  seq?: number
  sessionState?: SessionState | null
  segments?: Array<{ text: string; startMs: number; endMs: number; isFinal: boolean }>
  error?: { kind: string; message: string } | null
  elapsedMs: number
  audioBytes?: number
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
  seq: number
  error: { kind: string; message: string } | null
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
  const error = ref<string | null>(null)
  const loading = ref(false)
  const busy = ref(false)
  const saved = ref(false)
  const formError = ref<FormError | null>(null)
  const recording = ref(false)
  const capture = reactive<CaptureState>({
    bytes: 0,
    level: null,
    truncated: false,
    provider: null,
    sessionState: 'idle',
    partialText: '',
    seq: 0,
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
        provider: 'openai',
        endpoint: '',
        adapter: 'openai-compatible',
        model: 'whisper-1',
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
    capture.seq = 0
    capture.error = null
    lastCaptureSeq = 0
  }

  function startCapture(): Promise<void> {
    if (startCapturePromise) return startCapturePromise
    error.value = null
    resetCaptureView()
    const generation = ++captureGeneration
    const operation = (async () => {
      try {
        const view = await env.appInvoke<{
          provider?: Provider
          sessionState?: SessionState
        }>('speech.capture-start')
        if (disposed || generation !== captureGeneration) {
          await env.appInvoke('speech.capture-abort').catch(() => undefined)
          return
        }
        capture.provider = view?.provider ?? null
        capture.sessionState = view?.sessionState ?? 'idle'
        recording.value = true
        captureTimer = window.setInterval(() => {
          void pullCapture()
        }, 250)
      } catch (value) {
        if (!disposed && generation === captureGeneration) {
          recording.value = false
          setError(value)
        }
      } finally {
        startCapturePromise = null
      }
    })()
    startCapturePromise = operation
    return operation
  }

  function pullCapture(): Promise<void> {
    if (capturePullPromise) return capturePullPromise
    if (!recording.value) return Promise.resolve()
    const generation = captureGeneration
    const operation = (async () => {
      try {
        const view = await env.appInvoke<CaptureView>('speech.capture-pull')
        if (disposed || generation !== captureGeneration || !recording.value) return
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
        capture.bytes = view.bytes
        capture.level = view.level ? view.level.rms : null
        capture.truncated = capture.truncated || view.truncated
        if (view.provider) {
          capture.provider = view.provider
          capture.sessionState = view.sessionState ?? 'streaming'
          capture.error = view.error ?? null
          const seq = view.seq ?? 0
          if (seq > lastCaptureSeq) {
            lastCaptureSeq = seq
            capture.partialText = view.partialText ?? ''
            capture.seq = seq
          }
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
    error,
    loading,
    busy,
    saved,
    formError,
    recording,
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
    downloadModel,
    removeModel,
    startCapture,
    stopCapture,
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