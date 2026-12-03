/**
 * 移动端语音服务页面内测试录音
 *
 * 页面在宿主 WebView 中请求麦克风，按 16 kHz 单声道 16-bit PCM WAV
 * 采集，再经 `speech.transcribe-remote` 交给当前配置的远端供应商。
 * 讯飞任务需要轮询 `speech.job-result`，OpenAI 兼容供应商同步返回终态。
 * 页面不保存音频；识别元数据由服务后端记录。
 */
import { onScopeDispose, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import {
  bytesToBase64,
  encodeWavPcm16,
  mergeFloat32,
  resampleLinear,
  TARGET_SAMPLE_RATE,
} from '../utils/pcm'

/** 单次测试录音上限 */
export const TEST_MAX_RECORDING_MS = 60_000

const DEFAULT_POLL_MS = 800
const DEFAULT_RESULT_TIMEOUT_MS = 60_000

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
  pollIntervalMs?: number
  resultTimeoutMs?: number
}

/** 远端任务视图（只取测试需要的字段） */
interface TranscriptView {
  ok?: boolean
  state?: string | null
  jobId?: string | null
  text?: string | null
  elapsedMs?: number | null
  code?: string
  message?: string
  error?: { kind?: string; message?: string } | null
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

function viewError(view: TranscriptView | null): SpeechTestError | null {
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

function asTranscriptView(value: unknown): TranscriptView | null {
  return value && typeof value === 'object' ? (value as TranscriptView) : null
}

export function useSpeechTest(context: Pick<PluginContext, 'commands'>, deps: SpeechTestDeps = {}) {
  const phase = ref<SpeechTestPhase>('idle')
  const elapsedSeconds = ref(0)
  const level = ref(0)
  const text = ref('')
  const error = ref<SpeechTestError | null>(null)
  const elapsedMs = ref<number | null>(null)
  const autoStopped = ref(false)

  const now = deps.now ?? (() => Date.now())
  const startTimer = deps.setInterval ?? ((handler, ms) => window.setInterval(handler, ms))
  const stopTimer = deps.clearInterval ?? ((id) => window.clearInterval(id))
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms)))
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_MS
  const resultTimeoutMs = deps.resultTimeoutMs ?? DEFAULT_RESULT_TIMEOUT_MS

  let stream: MediaStream | null = null
  let audioContext: AudioContext | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let processor: ScriptProcessorNode | null = null
  let silentGain: GainNode | null = null
  let chunks: Float32Array[] = []
  let ticker: number | null = null
  let startedAt = 0
  let generation = 0
  let disposed = false
  let stopping = false
  let starting = false

  function stopTicker(): void {
    if (ticker !== null) {
      stopTimer(ticker)
      ticker = null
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
    error.value = null
    elapsedMs.value = null
    autoStopped.value = false
  }

  function fail(next: SpeechTestError): void {
    phase.value = 'failed'
    elapsedSeconds.value = 0
    level.value = 0
    error.value = next
    stopping = false
  }

  async function start(): Promise<void> {
    if (starting || phase.value === 'recording' || phase.value === 'transcribing' || stopping) {
      return
    }
    starting = true
    const current = generation
    resetFeedback()
    const media =
      deps.mediaDevices ?? (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined)

    try {
      if (!media?.getUserMedia) {
        fail({
          kind: 'mic-unsupported',
          message: 'mediaDevices.getUserMedia is unavailable',
        })
        return
      }

      const factory = deps.createAudioContext ?? defaultAudioContext
      try {
        audioContext = factory({ sampleRate: TARGET_SAMPLE_RATE })
      } catch {
        audioContext = factory()
      }
      // 在手势调用栈内先触发 AudioContext 恢复，避免等待麦克风后
      // 自动播放策略让上下文停在 suspended。
      const resumed = resumeWithin(audioContext, 2_000)

      stream = await media.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (current !== generation || disposed) {
        releaseCapture()
        return
      }
      if (!(await resumed)) {
        releaseCapture()
        fail({ kind: 'mic-failed', message: 'AudioContext did not start' })
        return
      }

      source = audioContext.createMediaStreamSource(stream)
      processor = audioContext.createScriptProcessor(4096, 1, 1)
      chunks = []
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (phase.value !== 'recording') return
        const input = event.inputBuffer.getChannelData(0)
        chunks.push(new Float32Array(input))
        let sum = 0
        for (let index = 0; index < input.length; index += 1) {
          sum += input[index] * input[index]
        }
        const rms = Math.sqrt(sum / input.length)
        level.value = Math.min(1, rms * 3)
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
    } catch (cause) {
      releaseCapture()
      chunks = []
      fail(classifyMicError(cause))
    } finally {
      starting = false
    }
  }

  async function transcribe(wav: Uint8Array, sampleRate: number, current: number): Promise<void> {
    const dataBase64 = bytesToBase64(wav)
    let view = asTranscriptView(
      await context.commands.execute('speech.transcribe-remote', {
        audio: {
          container: 'wav',
          dataBase64,
          sampleRate,
          channels: 1,
        },
        language: 'auto',
        channel: 'remote',
        callerTag: 'mobile-speech-test',
      }),
    )
    if (current !== generation || disposed) return
    const failure = viewError(view)
    if (failure) {
      error.value = failure
      phase.value = 'failed'
      return
    }
    const deadline = now() + resultTimeoutMs
    while (view?.state === 'running' && current === generation && !disposed) {
      if (now() >= deadline) {
        error.value = { kind: 'test-timeout', message: 'transcription timed out' }
        phase.value = 'failed'
        return
      }
      if (!view.jobId) {
        error.value = { kind: 'internal', message: 'job id missing' }
        phase.value = 'failed'
        return
      }
      await sleep(pollIntervalMs)
      if (current !== generation || disposed) return
      view = asTranscriptView(
        await context.commands.execute('speech.job-result', {
          jobId: view.jobId,
        }),
      )
      if (current !== generation || disposed) return
      const polledFailure = viewError(view)
      if (polledFailure) {
        error.value = polledFailure
        phase.value = 'failed'
        return
      }
    }
    if (current !== generation || disposed) return
    if (view?.state === 'completed') {
      text.value = (view.text ?? '').trim()
      elapsedMs.value = typeof view.elapsedMs === 'number' ? view.elapsedMs : null
      phase.value = 'completed'
      return
    }
    error.value = {
      kind: 'internal',
      message: `unexpected state: ${view?.state ?? 'none'}`,
    }
    phase.value = 'failed'
  }

  async function stop(): Promise<void> {
    if (phase.value !== 'recording' || stopping) return
    stopping = true
    stopTicker()
    phase.value = 'transcribing'
    const current = ++generation
    const sampleRate = audioContext?.sampleRate || TARGET_SAMPLE_RATE
    const samples = mergeFloat32(chunks)
    chunks = []
    releaseCapture()
    if (samples.length === 0) {
      fail({ kind: 'no-audio', message: 'no audio captured' })
      return
    }
    const resampled = resampleLinear(samples, sampleRate, TARGET_SAMPLE_RATE)
    const wav = encodeWavPcm16(resampled, TARGET_SAMPLE_RATE)
    try {
      await transcribe(wav, TARGET_SAMPLE_RATE, current)
    } catch (cause) {
      if (current === generation && !disposed) {
        error.value = {
          kind: 'internal',
          message: cause instanceof Error ? cause.message : String(cause ?? ''),
        }
        phase.value = 'failed'
      }
    } finally {
      if (current === generation) stopping = false
    }
  }

  function cancel(): void {
    generation += 1
    stopTicker()
    releaseCapture()
    chunks = []
    stopping = false
    phase.value = 'idle'
    elapsedSeconds.value = 0
    level.value = 0
    error.value = null
    autoStopped.value = false
  }

  onScopeDispose(() => {
    disposed = true
    generation += 1
    stopTicker()
    releaseCapture()
  })

  return {
    phase,
    elapsedSeconds,
    level,
    text,
    error,
    elapsedMs,
    autoStopped,
    start,
    stop,
    cancel,
  }
}

export type SpeechTestController = ReturnType<typeof useSpeechTest>
