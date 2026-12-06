/**
 * 移动端语音服务页面内测试录音
 *
 * 前端只负责 WebView 麦克风采集与把 Float32 样本送到语音服务；供应商选择、
 * 重采样、PCM16 / WAV 编码、分帧、实时文本合并与超时判定全部在 Rust 层完成。
 * 页面按后端返回的会话视图展示实时文字与最终结果。
 */
import { onScopeDispose, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { float32ToBase64, mergeFloat32 } from '../utils/pcm'

/** 单次测试录音上限 */
export const TEST_MAX_RECORDING_MS = 60_000

/** 录音中把采集样本推给后端的周期 */
const PUSH_INTERVAL_MS = 200

/** 结束后轮询识别状态的周期 */
const STATUS_POLL_MS = 500
const RESULT_TIMEOUT_MS = 60_000

/** 测试阶段 */
export type SpeechTestPhase = 'idle' | 'recording' | 'transcribing' | 'completed' | 'failed'

/** 测试错误：录音错误使用 `mic-*`，识别错误沿用服务稳定分类 */
export interface SpeechTestError {
  kind: string
  message: string
}

/** 测试依赖（测试可注入替身） */
export interface SpeechTestDeps {
  mediaDevices?: Pick<MediaDevices, 'getUserMedia'>
  createAudioContext?: (options?: AudioContextOptions) => AudioContext
  now?: () => number
  setInterval?: (handler: () => void, ms: number) => number
  clearInterval?: (id: number) => void
  sleep?: (ms: number) => Promise<void>
  statusPollMs?: number
  resultTimeoutMs?: number
  pushIntervalMs?: number
}

/** 采集会话视图（Rust 层返回） */
interface CaptureView {
  ok?: boolean
  sessionId?: string | null
  state?: string | null
  mode?: string | null
  provider?: string | null
  text?: string | null
  committedText?: string | null
  tentativeText?: string | null
  elapsedMs?: number | null
  error?: { kind?: string; message?: string } | null
  code?: string
  message?: string
}

/** 把 `getUserMedia` 失败归为页面可解释的分类 */
export function classifyMicError(error: unknown): SpeechTestError {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return { kind: 'mic-permission', message }
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { kind: 'mic-unavailable', message }
  }
  if (name === 'NotSupportedError') {
    return { kind: 'mic-unsupported', message }
  }
  return { kind: 'mic-failed', message }
}

function defaultAudioContext(options?: AudioContextOptions): AudioContext {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext
  if (!Ctor) throw new DOMException('AudioContext is unavailable', 'NotSupportedError')
  return new Ctor(options)
}

/** 等待 AudioContext 恢复；挂起超过时限视为录音不可用 */
function resumeWithin(context: AudioContext, timeoutMs: number): Promise<boolean> {
  if (typeof context.resume !== 'function') return Promise.resolve(true)
  return new Promise((resolve) => {
    let settled = false
    const timer = window.setTimeout(() => {
      if (settled) return
      settled = true
      resolve(false)
    }, timeoutMs)
    context.resume().then(
      () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve(true)
      },
      () => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve(false)
      },
    )
  })
}

function viewError(view: CaptureView | null): SpeechTestError | null {
  if (!view) return { kind: 'internal', message: 'command returned no data' }
  if (view.ok === false) {
    return {
      kind: view.error?.kind ?? 'internal',
      message: view.error?.message ?? view.message ?? view.code ?? 'transcription failed',
    }
  }
  if (view.state === 'failed' || view.state === 'cancelled') {
    return {
      kind: view.error?.kind ?? 'internal',
      message: view.error?.message ?? view.code ?? view.message ?? 'transcription failed',
    }
  }
  return null
}

function asCaptureView(value: unknown): CaptureView | null {
  return value && typeof value === 'object' ? (value as CaptureView) : null
}

export function useSpeechTest(context: Pick<PluginContext, 'commands'>, deps: SpeechTestDeps = {}) {
  const phase = ref<SpeechTestPhase>('idle')
  const elapsedSeconds = ref(0)
  const level = ref(0)
  const text = ref('')
  const committedText = ref('')
  const tentativeText = ref('')
  const error = ref<SpeechTestError | null>(null)
  const elapsedMs = ref<number | null>(null)
  const autoStopped = ref(false)

  const now = deps.now ?? (() => Date.now())
  const startTimer = deps.setInterval ?? ((handler, ms) => window.setInterval(handler, ms))
  const stopTimer = deps.clearInterval ?? ((id) => window.clearInterval(id))
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)))
  const statusPollMs = deps.statusPollMs ?? STATUS_POLL_MS
  const resultTimeoutMs = deps.resultTimeoutMs ?? RESULT_TIMEOUT_MS
  const pushIntervalMs = deps.pushIntervalMs ?? PUSH_INTERVAL_MS

  let stream: MediaStream | null = null
  let audioContext: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let processor: ScriptProcessorNode | null = null
  let silentGain: GainNode | null = null
  let pendingSamples: Float32Array[] = []
  let captureSampleRate = 48_000
  let ticker: number | null = null
  let pushTicker: number | null = null
  let pushInFlight: Promise<void> | null = null
  let startedAt = 0
  let session = 0
  let captureId: string | null = null
  let disposed = false
  let stopping = false
  let starting = false

  function stopTicker(): void {
    if (ticker !== null) {
      stopTimer(ticker)
      ticker = null
    }
  }

  function clearPushTicker(): void {
    if (pushTicker !== null) {
      stopTimer(pushTicker)
      pushTicker = null
    }
  }

  function releaseCapture(): void {
    if (processor) {
      processor.onaudioprocess = null
      processor.disconnect()
      processor = null
    }
    if (source) {
      source.disconnect()
      source = null
    }
    if (silentGain) {
      silentGain.disconnect()
      silentGain = null
    }
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    const closing = audioContext
    audioContext = null
    if (closing && typeof closing.close === 'function') {
      void closing.close().catch(() => undefined)
    }
  }

  function resetFeedback(): void {
    elapsedSeconds.value = 0
    level.value = 0
    text.value = ''
    committedText.value = ''
    tentativeText.value = ''
    error.value = null
    elapsedMs.value = null
    autoStopped.value = false
  }

  function fail(next: SpeechTestError): void {
    stopTicker()
    clearPushTicker()
    releaseCapture()
    phase.value = 'failed'
    elapsedSeconds.value = 0
    level.value = 0
    error.value = next
    stopping = false
  }

  function applyView(view: CaptureView | null): void {
    if (!view) return
    if (view.text !== undefined) text.value = view.text ?? ''
    if (view.committedText !== undefined) committedText.value = view.committedText ?? ''
    if (view.tentativeText !== undefined) tentativeText.value = view.tentativeText ?? ''
  }

  function cancelCaptureSession(): void {
    const id = captureId
    captureId = null
    if (id) {
      void context.commands.execute('speech.capture-cancel', { sessionId: id }).catch(() => undefined)
    }
  }

  async function flushSamples(current: number, drain = false): Promise<void> {
    if (!captureId) return
    if (pushInFlight) {
      if (!drain) return
      await pushInFlight
    }
    while (pendingSamples.length > 0 && current === session && !disposed) {
      const samples = mergeFloat32(pendingSamples)
      pendingSamples = []
      const sampleRate = captureSampleRate
      const id = captureId
      const operation = (async () => {
        const view = asCaptureView(
          await context.commands.execute('speech.capture-push', {
            sessionId: id,
            samples: {
              sampleRate,
              dataF32Base64: float32ToBase64(samples),
            },
          }),
        )
        if (current !== session || disposed) return
        const failure = viewError(view)
        if (failure) throw failure
        applyView(view)
      })()
      pushInFlight = operation
      try {
        await operation
      } catch (cause) {
        if (current === session && !disposed) {
          fail(cause as SpeechTestError)
          cancelCaptureSession()
        }
        return
      } finally {
        if (pushInFlight === operation) pushInFlight = null
      }
      if (!drain) return
    }
  }

  async function waitForResult(view: CaptureView | null, current: number): Promise<void> {
    const deadline = now() + resultTimeoutMs
    let currentView = view
    while (
      currentView?.state === 'running' &&
      current === session &&
      !disposed
    ) {
      if (now() >= deadline) {
        fail({ kind: 'test-timeout', message: 'transcription timed out' })
        return
      }
      if (!captureId) {
        fail({ kind: 'internal', message: 'capture session id missing' })
        return
      }
      await sleep(statusPollMs)
      if (current !== session || disposed) return
      currentView = asCaptureView(
        await context.commands.execute('speech.capture-status', { sessionId: captureId }),
      )
      if (current !== session || disposed) return
      const failure = viewError(currentView)
      if (failure) {
        fail(failure)
        return
      }
      applyView(currentView)
    }
    if (current !== session || disposed) return
    if (currentView?.state === 'completed') {
      text.value = (currentView.text ?? '').trim()
      elapsedMs.value = typeof currentView.elapsedMs === 'number' ? currentView.elapsedMs : null
      phase.value = 'completed'
      return
    }
    fail({
      kind: 'internal',
      message: `unexpected state: ${currentView?.state ?? 'none'}`,
    })
  }

  async function start(): Promise<void> {
    if (starting || phase.value === 'recording' || phase.value === 'transcribing' || stopping) {
      return
    }
    starting = true
    const current = ++session
    resetFeedback()
    const media =
      deps.mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined)

    try {
      if (!media?.getUserMedia) {
        fail({ kind: 'mic-unsupported', message: 'mediaDevices.getUserMedia is unavailable' })
        return
      }

      const view = asCaptureView(
        await context.commands.execute('speech.capture-start', { callerTag: 'mobile-speech-test' }),
      )
      if (current !== session || disposed) {
        if (view?.sessionId) {
          void context.commands
            .execute('speech.capture-cancel', { sessionId: view.sessionId })
            .catch(() => undefined)
        }
        return
      }
      const failure = viewError(view)
      if (failure) {
        fail(failure)
        return
      }
      if (!view?.sessionId) {
        fail({ kind: 'internal', message: 'capture session id missing' })
        return
      }
      captureId = view.sessionId

      const factory = deps.createAudioContext ?? defaultAudioContext
      try {
        audioContext = factory({ sampleRate: 48_000 })
      } catch {
        audioContext = factory()
      }
      captureSampleRate = audioContext.sampleRate || 48_000
      const resumed = resumeWithin(audioContext, 2_000)

      stream = await media.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (current !== session || disposed) {
        releaseCapture()
        cancelCaptureSession()
        return
      }
      if (!(await resumed)) {
        releaseCapture()
        cancelCaptureSession()
        fail({ kind: 'mic-failed', message: 'AudioContext did not start' })
        return
      }

      source = audioContext.createMediaStreamSource(stream)
      processor = audioContext.createScriptProcessor(4096, 1, 1)
      pendingSamples = []
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (phase.value !== 'recording') return
        const input = event.inputBuffer.getChannelData(0)
        let sum = 0
        for (let index = 0; index < input.length; index += 1) {
          sum += input[index] * input[index]
        }
        level.value = Math.min(1, Math.sqrt(sum / input.length) * 3)
        pendingSamples.push(new Float32Array(input))
      }
      silentGain = audioContext.createGain()
      silentGain.gain.value = 0
      source.connect(processor)
      processor.connect(silentGain)
      silentGain.connect(audioContext.destination)

      phase.value = 'recording'
      startedAt = now()
      ticker = startTimer(() => {
        const elapsed = now() - startedAt
        elapsedSeconds.value = Math.floor(elapsed / 1000)
        if (elapsed >= TEST_MAX_RECORDING_MS) {
          autoStopped.value = true
          void stop()
        }
      }, 250)
      pushTicker = startTimer(() => {
        void flushSamples(current)
      }, pushIntervalMs)
    } catch (cause) {
      releaseCapture()
      pendingSamples = []
      cancelCaptureSession()
      fail(classifyMicError(cause))
    } finally {
      starting = false
    }
  }

  async function stop(): Promise<void> {
    if (phase.value !== 'recording' || stopping) return
    stopping = true
    stopTicker()
    clearPushTicker()
    phase.value = 'transcribing'
    const current = session
    releaseCapture()
    try {
      await flushSamples(current, true)
      if (current !== session || disposed || error.value) return
      if (!captureId) {
        fail({ kind: 'internal', message: 'capture session id missing' })
        return
      }
      const view = asCaptureView(
        await context.commands.execute('speech.capture-stop', { sessionId: captureId }),
      )
      if (current !== session || disposed) return
      const failure = viewError(view)
      if (failure) {
        fail(failure)
        return
      }
      applyView(view)
      await waitForResult(view, current)
    } catch (cause) {
      if (current === session && !disposed) {
        fail({
          kind: 'internal',
          message: cause instanceof Error ? cause.message : String(cause ?? ''),
        })
      }
    } finally {
      if (current === session) stopping = false
    }
  }

  function cancel(): void {
    session += 1
    stopTicker()
    clearPushTicker()
    releaseCapture()
    pendingSamples = []
    cancelCaptureSession()
    stopping = false
    phase.value = 'idle'
    elapsedSeconds.value = 0
    level.value = 0
    error.value = null
    autoStopped.value = false
  }

  onScopeDispose(() => {
    disposed = true
    session += 1
    stopTicker()
    clearPushTicker()
    releaseCapture()
    cancelCaptureSession()
  })

  return {
    phase,
    elapsedSeconds,
    level,
    text,
    committedText,
    tentativeText,
    error,
    elapsedMs,
    autoStopped,
    start,
    stop,
    cancel,
  }
}

export type SpeechTestController = ReturnType<typeof useSpeechTest>
