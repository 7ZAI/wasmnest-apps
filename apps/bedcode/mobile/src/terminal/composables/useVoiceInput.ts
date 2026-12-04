/**
 * 移动端终端语音输入状态机
 *
 * 前端只负责 WebView 麦克风采集并把 Float32 样本交给语音服务；供应商选择、
 * 重采样、PCM16 / WAV 编码、分帧、实时文本合并与超时判定全部在 Rust 层完成。
 * 讯飞通道录音中通过 `onPartialText` 回填实时文本；OpenAI 兼容通道由后端在
 * 停止时整段识别。识别结果不自动发送。
 */

import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import type { AppControlAPI } from '@binblink/wasmnest-plugin-sdk-mobile'
import {
  captureViewFailure,
  createSpeechServiceApi,
  SpeechCallError,
  type CaptureView,
  type SpeechServiceApi,
} from '../speechApi'
import { mergeFloat32 } from '../utils/voicePcm'

/** 单次录音上限 */
export const MAX_RECORDING_MS = 60_000

const PUSH_INTERVAL_MS = 200
const STATUS_POLL_MS = 500
const RESULT_TIMEOUT_MS = 60_000

export type MobileVoicePhase = 'idle' | 'recording' | 'transcribing'

export interface MobileVoiceOptions {
  /** 宿主通用应用调用桥；未注入时语音服务不可用 */
  apps?: AppControlAPI | null
  /** 录音中的实时文本（已 trim） */
  onPartialText?: (text: string) => void
  onText: (text: string) => void
  onError: (message: string) => void
}

export interface MobileVoiceController {
  phase: Ref<MobileVoicePhase>
  elapsedSeconds: Ref<number>
  toggle: () => Promise<void>
  cancel: () => Promise<void>
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function defaultAudioContext(options?: AudioContextOptions): AudioContext {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }
  const Ctor = scope.AudioContext ?? scope.webkitAudioContext
  if (!Ctor) throw new DOMException('AudioContext is unavailable', 'NotSupportedError')
  return new Ctor(options)
}

function serviceFailureText(error: unknown): string {
  if (error instanceof SpeechCallError) {
    if (
      error.kind === 'app.not_running' ||
      error.kind === 'app.not_installed' ||
      error.kind === 'provider-not-configured' ||
      error.kind === 'auth-failed' ||
      error.kind === 'clock-unavailable' ||
      error.kind === 'invalid-settings'
    ) {
      return `voice-service-not-ready: ${error.kind}: ${error.message}`
    }
    return `voice-service-unavailable: ${error.kind}: ${error.message}`
  }
  return error instanceof Error ? error.message : String(error ?? '')
}

export function useVoiceInput(options: MobileVoiceOptions): MobileVoiceController {
  const phase = ref<MobileVoicePhase>('idle')
  const elapsedSeconds = ref(0)

  let speechApi: SpeechServiceApi | null = null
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
  let starting = false
  let stopping = false
  let startedAt = 0
  let session = 0
  let disposed = false
  let captureId: string | null = null
  let captureError: SpeechCallError | null = null
  let lastPartial = ''

  function stopTicker(): void {
    if (ticker !== null) {
      window.clearInterval(ticker)
      ticker = null
    }
  }

  function clearPushTicker(): void {
    if (pushTicker !== null) {
      window.clearInterval(pushTicker)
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

  function fail(message: string): void {
    stopTicker()
    clearPushTicker()
    releaseCapture()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    options.onError(message)
  }

  function cancelCaptureSession(): void {
    const id = captureId
    const api = speechApi
    captureId = null
    if (id && api) {
      void api.captureCancel(id).catch(() => undefined)
    }
  }

  function applyView(view: CaptureView | null): void {
    if (!view) return
    if (view.text !== undefined) {
      lastPartial = (view.text ?? '').trim()
      options.onPartialText?.(lastPartial)
    }
  }

  async function flushSamples(current: number, drain = false): Promise<void> {
    if (!captureId || !speechApi) return
    if (pushInFlight) {
      if (!drain) return
      await pushInFlight
    }
    while (pendingSamples.length > 0 && current === session && !disposed) {
      const samples = mergeFloat32(pendingSamples)
      pendingSamples = []
      const sampleRate = captureSampleRate
      const id = captureId
      const api = speechApi
      const operation = (async () => {
        const view = await api.capturePush(id, sampleRate, samples)
        if (current !== session || disposed) return
        const failure = captureViewFailure(view)
        if (failure) throw failure
        applyView(view)
      })()
      pushInFlight = operation
      try {
        await operation
      } catch (error) {
        captureError =
          error instanceof SpeechCallError
            ? error
            : new SpeechCallError(
                'internal',
                error instanceof Error ? error.message : String(error),
              )
        cancelCaptureSession()
        fail(serviceFailureText(error))
        return
      } finally {
        if (pushInFlight === operation) pushInFlight = null
      }
      if (!drain) return
    }
  }

  async function waitForResult(
    api: SpeechServiceApi,
    initial: CaptureView | null,
    current: number,
  ): Promise<string> {
    let view = initial
    const deadline = Date.now() + RESULT_TIMEOUT_MS
    while (view?.state === 'running' && current === session && !disposed) {
      if (Date.now() >= deadline)
        throw new SpeechCallError('voice-result-timeout', 'recognition timed out')
      if (!captureId) throw new SpeechCallError('voice-job-missing', 'capture session missing')
      await sleep(STATUS_POLL_MS)
      if (current !== session || disposed) throw new SpeechCallError('voice-cancelled', 'cancelled')
      const next = await api.captureStatus(captureId)
      if (current !== session || disposed) throw new SpeechCallError('voice-cancelled', 'cancelled')
      const failure = captureViewFailure(next)
      if (failure) throw failure
      applyView(next)
      view = next
    }
    if (current !== session || disposed) throw new SpeechCallError('voice-cancelled', 'cancelled')
    if (view?.state !== 'completed') {
      throw new SpeechCallError('voice-job-failed', `unexpected state: ${view?.state ?? 'none'}`)
    }
    return (view.text ?? '').trim()
  }

  async function start(): Promise<void> {
    if (phase.value !== 'idle' || starting) return
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!media?.getUserMedia) {
      fail('mobile-voice-unsupported: mediaDevices.getUserMedia is unavailable')
      return
    }
    if (!options.apps) {
      fail('voice-service-unavailable: apps:control permission is unavailable')
      return
    }
    starting = true
    const current = ++session
    captureError = null
    lastPartial = ''
    try {
      const api = createSpeechServiceApi(options.apps)
      speechApi = api
      let view: CaptureView
      try {
        view = await api.captureStart({ callerTag: 'bedcode-mobile' })
      } catch (error) {
        if (current === session && !disposed) fail(serviceFailureText(error))
        return
      }
      if (current !== session || disposed) {
        if (view.sessionId) void api.captureCancel(view.sessionId).catch(() => undefined)
        return
      }
      const failure = captureViewFailure(view)
      if (failure) {
        fail(serviceFailureText(failure))
        return
      }
      if (!view.sessionId) {
        fail('voice-service-unavailable: capture session id missing')
        return
      }
      captureId = view.sessionId

      try {
        audioContext = defaultAudioContext()
      } catch {
        fail('mobile-voice-unsupported: audio capture is unsupported')
        cancelCaptureSession()
        return
      }
      captureSampleRate = audioContext.sampleRate || 48_000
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

      source = audioContext.createMediaStreamSource(stream)
      processor = audioContext.createScriptProcessor(4096, 1, 1)
      pendingSamples = []
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (phase.value !== 'recording') return
        const input = event.inputBuffer.getChannelData(0)
        if (input.length > 0) pendingSamples.push(new Float32Array(input))
      }
      silentGain = audioContext.createGain()
      silentGain.gain.value = 0
      source.connect(processor)
      processor.connect(silentGain)
      silentGain.connect(audioContext.destination)

      phase.value = 'recording'
      startedAt = Date.now()
      elapsedSeconds.value = 0
      ticker = window.setInterval(() => {
        elapsedSeconds.value = Math.floor((Date.now() - startedAt) / 1000)
        if (Date.now() - startedAt >= MAX_RECORDING_MS) {
          void finish()
        }
      }, 250)
      pushTicker = window.setInterval(() => {
        void flushSamples(session)
      }, PUSH_INTERVAL_MS)
    } catch (error) {
      releaseCapture()
      pendingSamples = []
      cancelCaptureSession()
      const name = error instanceof Error ? error.name : ''
      if (
        name === 'NotAllowedError' ||
        name === 'PermissionDeniedError' ||
        name === 'SecurityError'
      ) {
        fail('mobile-voice-permission: microphone permission denied')
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        fail('mobile-voice-unavailable: no microphone available')
      } else if (name === 'NotSupportedError') {
        fail('mobile-voice-unsupported: audio capture is unsupported')
      } else {
        fail(error instanceof Error ? error.message : String(error ?? ''))
      }
    } finally {
      starting = false
    }
  }

  async function finish(): Promise<void> {
    if (phase.value !== 'recording' || stopping) return
    stopping = true
    stopTicker()
    clearPushTicker()
    phase.value = 'transcribing'
    const current = session
    const api = speechApi
    releaseCapture()

    try {
      if (!api) throw new SpeechCallError('internal', 'speech client missing')
      await flushSamples(current, true)
      if (captureError) throw captureError
      if (current !== session || disposed) return
      const id = captureId
      if (!id) throw new SpeechCallError('internal', 'capture session id missing')
      const view = await api.captureStop(id)
      if (current !== session || disposed) return
      const failure = captureViewFailure(view)
      if (failure) throw failure
      applyView(view)
      const text = await waitForResult(api, view, current)
      if (!text) throw new Error('mobile-voice-empty: no text recognized')
      if (current === session && !disposed) options.onText(text)
    } catch (error) {
      if (current === session && !disposed && !captureError) {
        fail(serviceFailureText(error))
      }
    } finally {
      if (current === session) {
        phase.value = 'idle'
        elapsedSeconds.value = 0
        stopping = false
        captureError = null
      }
    }
  }

  async function toggle(): Promise<void> {
    if (phase.value === 'idle') {
      await start()
    } else if (phase.value === 'recording') {
      await finish()
    }
  }

  async function cancel(): Promise<void> {
    session += 1
    stopTicker()
    clearPushTicker()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    releaseCapture()
    pendingSamples = []
    cancelCaptureSession()
    stopping = false
    starting = false
  }

  onScopeDispose(() => {
    disposed = true
    session += 1
    stopTicker()
    clearPushTicker()
    releaseCapture()
    cancelCaptureSession()
  })

  return { phase, elapsedSeconds, toggle, cancel }
}
