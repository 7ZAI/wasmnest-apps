/**
 * Nest 移动端语音输入（WebView 录音 → 语音服务转写 → 回填输入框）
 *
 * 移动宿主没有桌面语音服务的 capture-stream 流式链路，这里按语音服务移动端
 * 测试录音的同一口径采集 16 kHz 单声道 16-bit PCM WAV，经跨应用调用面交给
 * `speech.transcribe-remote`，讯飞任务再轮询 `speech.job-result`。
 * 识别结果只回填输入框，不自动发送；音频与识别文本不落日志。
 */
import { onScopeDispose, ref } from 'vue'
import type { AppInvokeBridge, VoicePhase, VoiceView } from '@nest-shared/types'
import type { VoiceInputController } from '@nest-shared/composables/useVoiceInput'

/** 单次录音上限（与语音服务移动端测试录音一致） */
export const MOBILE_VOICE_MAX_RECORDING_MS = 60_000

const TARGET_SAMPLE_RATE = 16_000
const RESULT_POLL_MS = 800
const RESULT_TIMEOUT_MS = 60_000
const SPEECH_PLUGIN_ID = 'com.wasmnest.speech'

export interface MobileVoiceInputOptions {
  apps: AppInvokeBridge | null
  onError: (code: string, message: string, errorKind?: string | null) => void
  onNoSpeech?: () => void
}

interface SpeechView {
  ok?: boolean
  state?: string | null
  jobId?: string | null
  text?: string | null
  code?: string
  message?: string
  error?: { kind?: string; message?: string } | null
}

function mergeFloat32(chunks: readonly Float32Array[]): Float32Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const merged = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

function resampleLinear(input: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (sourceRate === targetRate || input.length === 0) return input
  if (sourceRate <= 0 || targetRate <= 0) return input
  const ratio = sourceRate / targetRate
  const length = Math.max(1, Math.round(input.length / ratio))
  const output = new Float32Array(length)
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio
    const left = Math.floor(position)
    const right = Math.min(left + 1, input.length - 1)
    const weight = position - left
    output[index] = input[left] * (1 - weight) + input[right] * weight
  }
  return output
}

function encodeWavPcm16(samples: Float32Array, sampleRate: number): Uint8Array {
  const pcm = new Int16Array(samples.length)
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index]))
    pcm[index] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff)
  }
  const dataLength = pcm.length * 2
  const buffer = new ArrayBuffer(44 + dataLength)
  const view = new DataView(buffer)
  const writeText = (offset: number, text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index))
    }
  }
  writeText(0, 'RIFF')
  view.setUint32(4, 36 + dataLength, true)
  writeText(8, 'WAVE')
  writeText(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeText(36, 'data')
  view.setUint32(40, dataLength, true)
  for (let index = 0; index < pcm.length; index += 1) {
    view.setInt16(44 + index * 2, pcm[index], true)
  }
  return new Uint8Array(buffer)
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

function classifyMicError(error: unknown): { code: string; message: string } {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return { code: 'voice-mic-permission', message }
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return { code: 'voice-mic-unavailable', message }
  }
  if (name === 'NotSupportedError') {
    return { code: 'voice-mic-unsupported', message }
  }
  return { code: 'voice-mic-failed', message }
}

function asSpeechView(value: unknown): SpeechView | null {
  return value && typeof value === 'object' ? (value as SpeechView) : null
}

function speechFailure(view: SpeechView | null): { message: string; kind?: string } | null {
  if (!view) return { message: 'command returned no data' }
  if (view.ok === false) {
    return {
      message: view.error?.message ?? view.message ?? view.code ?? 'transcription failed',
      kind: view.error?.kind,
    }
  }
  if (view.state === 'failed' || view.state === 'cancelled') {
    return {
      message: view.error?.message ?? view.code ?? view.message ?? 'transcription failed',
      kind: view.error?.kind,
    }
  }
  return null
}

function defaultAudioContext(options?: AudioContextOptions): AudioContext {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext
  if (!Ctor) throw new DOMException('AudioContext is unavailable', 'NotSupportedError')
  return new Ctor(options)
}

export function useMobileVoiceInput(options: MobileVoiceInputOptions): VoiceInputController {
  const phase = ref<VoicePhase>('idle')
  const elapsedSeconds = ref(0)
  const audioBytes = ref(0)
  const view = ref<VoiceView | null>(null)
  const partialText = ref('')
  const resultText = ref('')
  const retryable = ref(false)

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
      window.clearInterval(ticker)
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

  function fail(code: string, message: string, kind?: string | null): void {
    stopTicker()
    releaseCapture()
    chunks = []
    phase.value = 'failed'
    elapsedSeconds.value = 0
    options.onError(code, message, kind ?? null)
  }

  function resetResult(): void {
    resultText.value = ''
    retryable.value = false
    view.value = null
  }

  async function start(): Promise<void> {
    if (starting || phase.value === 'recording' || phase.value === 'transcribing' || stopping) {
      return
    }
    if (!options.apps) {
      fail('voice-service-unavailable', 'app invoke bridge is unavailable')
      return
    }
    starting = true
    const current = ++generation
    resetResult()
    partialText.value = ''
    elapsedSeconds.value = 0
    audioBytes.value = 0
    phase.value = 'starting'

    const media =
      typeof navigator !== 'undefined' ? (navigator.mediaDevices as MediaDevices | undefined) : null
    if (!media?.getUserMedia) {
      starting = false
      fail('voice-mic-unsupported', 'mediaDevices.getUserMedia is unavailable')
      return
    }

    try {
      try {
        audioContext = defaultAudioContext({ sampleRate: TARGET_SAMPLE_RATE })
      } catch {
        audioContext = defaultAudioContext()
      }
      const context = audioContext
      if (context.state === 'suspended' && typeof context.resume === 'function') {
        void context.resume().catch(() => undefined)
      }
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
      source = context.createMediaStreamSource(stream)
      processor = context.createScriptProcessor(4096, 1, 1)
      chunks = []
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (phase.value !== 'recording') return
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)))
      }
      silentGain = context.createGain()
      silentGain.gain.value = 0
      source.connect(processor)
      processor.connect(silentGain)
      silentGain.connect(context.destination)

      phase.value = 'recording'
      startedAt = Date.now()
      ticker = window.setInterval(() => {
        const elapsed = Date.now() - startedAt
        elapsedSeconds.value = Math.floor(elapsed / 1000)
        if (elapsed >= MOBILE_VOICE_MAX_RECORDING_MS) {
          void stop()
        }
      }, 250)
    } catch (cause) {
      const classified = classifyMicError(cause)
      fail(classified.code, classified.message)
    } finally {
      starting = false
    }
  }

  async function pollResult(jobId: string, current: number): Promise<void> {
    const deadline = Date.now() + RESULT_TIMEOUT_MS
    while (current === generation && !disposed) {
      if (Date.now() >= deadline) {
        fail('voice-result-timeout', 'transcription timed out')
        return
      }
      await new Promise<void>((resolve) => window.setTimeout(resolve, RESULT_POLL_MS))
      if (current !== generation || disposed) return
      const next = asSpeechView(
        await options.apps!.invoke(SPEECH_PLUGIN_ID, 'speech.job-result', { jobId }),
      )
      if (current !== generation || disposed) return
      const failure = speechFailure(next)
      if (failure) {
        fail('voice-job-failed', failure.message, failure.kind)
        return
      }
      if (next?.state === 'completed') {
        const text = (next.text ?? '').trim()
        if (!text) {
          phase.value = 'completed'
          options.onNoSpeech?.()
          return
        }
        resultText.value = text
        phase.value = 'completed'
        return
      }
    }
  }

  async function transcribe(wav: Uint8Array, current: number): Promise<void> {
    audioBytes.value = wav.byteLength
    const first = asSpeechView(
      await options.apps!.invoke(SPEECH_PLUGIN_ID, 'speech.transcribe-remote', {
        audio: {
          container: 'wav',
          dataBase64: bytesToBase64(wav),
          sampleRate: TARGET_SAMPLE_RATE,
          channels: 1,
        },
        language: 'auto',
        channel: 'remote',
        callerTag: 'assistant-mobile-voice',
      }),
    )
    if (current !== generation || disposed) return
    const failure = speechFailure(first)
    if (failure) {
      fail('voice-job-failed', failure.message, failure.kind)
      return
    }
    if (first?.state === 'completed') {
      const text = (first.text ?? '').trim()
      if (!text) {
        phase.value = 'completed'
        options.onNoSpeech?.()
        return
      }
      resultText.value = text
      phase.value = 'completed'
      return
    }
    if (first?.state === 'running' && first.jobId) {
      phase.value = 'transcribing'
      await pollResult(first.jobId, current)
      return
    }
    fail('voice-job-failed', `unexpected state: ${first?.state ?? 'none'}`)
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
      stopping = false
      fail('voice-no-audio', 'no audio captured')
      return
    }
    try {
      const resampled = resampleLinear(samples, sampleRate, TARGET_SAMPLE_RATE)
      const wav = encodeWavPcm16(resampled, TARGET_SAMPLE_RATE)
      await transcribe(wav, current)
    } catch (cause) {
      if (current === generation && !disposed) {
        fail('voice-job-failed', cause instanceof Error ? cause.message : String(cause ?? ''))
      }
    } finally {
      if (current === generation) stopping = false
    }
  }

  async function cancel(): Promise<void> {
    generation += 1
    stopTicker()
    releaseCapture()
    chunks = []
    stopping = false
    starting = false
    phase.value = 'idle'
    elapsedSeconds.value = 0
    audioBytes.value = 0
    partialText.value = ''
    resetResult()
  }

  async function toggle(): Promise<void> {
    if (phase.value === 'recording') {
      await stop()
      return
    }
    if (phase.value === 'starting' || phase.value === 'transcribing') {
      await cancel()
      return
    }
    if (phase.value === 'idle' || phase.value === 'completed' || phase.value === 'failed') {
      await start()
    }
  }

  async function refresh(): Promise<void> {
    // 移动端语音任务由本控制器内部推进，没有需要对齐的后端权威状态
  }

  async function retry(): Promise<void> {
    // 移动端一次性上传没有服务侧录音缓存，失败后重新录音
    retryable.value = false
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
    audioBytes,
    view,
    partialText,
    resultText,
    retryable,
    toggle,
    cancel,
    refresh,
    retry,
  }
}
