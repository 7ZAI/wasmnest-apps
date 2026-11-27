/**
 * 移动端终端语音输入状态机
 *
 * 录音在 WebView 内用 `navigator.mediaDevices.getUserMedia` + MediaRecorder
 * 完成；音频以 base64 经 `/api/voice/transcribe` 交给桌面识别，再轮询
 * `/api/voice/result`。识别的模型 / 供应商配置仍只在桌面侧 Speech 服务里。
 *
 * 失败一律回调 `onError` 并回到 idle；组件卸载时停轨并忽略迟到结果。
 */

import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import { fetchVoiceResult, submitVoiceAudio, type VoiceJobView } from '../voiceApi'

/** 单次录音上限（音频约 240 KB / 60 秒，远低于服务端 8 MiB 限制） */
export const MAX_RECORDING_MS = 60_000

const RESULT_POLL_MS = 800
const RESULT_TIMEOUT_MS = 60_000

export type MobileVoicePhase = 'idle' | 'recording' | 'transcribing'

export interface MobileVoiceOptions {
  onText: (text: string) => void
  onError: (message: string) => void
}

export interface MobileVoiceController {
  phase: Ref<MobileVoicePhase>
  elapsedSeconds: Ref<number>
  toggle: () => Promise<void>
  cancel: () => Promise<void>
}

interface RecorderFormat {
  mimeType: string
  container: string
}

/** MediaRecorder 优先级：WebView（Chromium）优先 webm/opus，Safari 内核回退 mp4 */
const RECORDER_CANDIDATES: RecorderFormat[] = [
  { mimeType: 'audio/webm;codecs=opus', container: 'webm' },
  { mimeType: 'audio/webm', container: 'webm' },
  { mimeType: 'audio/ogg;codecs=opus', container: 'ogg' },
  { mimeType: 'audio/mp4', container: 'm4a' },
]

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

/** 实际 MIME → speech 容器词表 */
export function containerFromMime(mime: string): string | null {
  const normalized = mime.toLowerCase()
  if (normalized.includes('webm')) return 'webm'
  if (normalized.includes('ogg')) return 'ogg'
  if (normalized.includes('mp4') || normalized.includes('m4a') || normalized.includes('aac')) {
    return 'm4a'
  }
  if (normalized.includes('mpeg')) return 'mp3'
  if (normalized.includes('wav')) return 'wav'
  return null
}

function pickRecorderFormat(): RecorderFormat | null {
  if (typeof MediaRecorder === 'undefined') return null
  for (const candidate of RECORDER_CANDIDATES) {
    if (typeof MediaRecorder.isTypeSupported !== 'function') {
      return RECORDER_CANDIDATES[0]
    }
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) return candidate
  }
  return null
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

function jobFailure(view: VoiceJobView): string | null {
  if (view.state === 'failed' || view.state === 'cancelled') {
    return view.error?.message
      ? `voice-job-${view.state}: ${view.error.message}`
      : `voice-job-${view.state}`
  }
  return null
}

export function useVoiceInput(options: MobileVoiceOptions): MobileVoiceController {
  const phase = ref<MobileVoicePhase>('idle')
  const elapsedSeconds = ref(0)

  let stream: MediaStream | null = null
  let recorder: MediaRecorder | null = null
  let chunks: BlobPart[] = []
  let recorderMime = ''
  let container: string | null = null
  let stopResolve: ((blob: Blob) => void) | null = null
  let stopReject: ((reason: Error) => void) | null = null
  let starting = false
  let startedAt = 0
  let tickTimer: number | null = null
  let disposed = false
  let generation = 0
  let finishing: Promise<void> | null = null
  let finishingGeneration: number | null = null

  function stopTicker(): void {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer)
      tickTimer = null
    }
  }

  function releaseStream(): void {
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    recorder = null
    chunks = []
    stopResolve = null
    stopReject = null
  }

  function fail(error: unknown): void {
    phase.value = 'idle'
    elapsedSeconds.value = 0
    options.onError(error instanceof Error ? error.message : String(error))
  }

  async function start(): Promise<void> {
    if (phase.value !== 'idle' || starting) return
    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!media?.getUserMedia) {
      fail(new Error('mobile-voice-unsupported: mediaDevices.getUserMedia is unavailable'))
      return
    }
    const format = pickRecorderFormat()
    if (!format && typeof MediaRecorder === 'undefined') {
      fail(new Error('mobile-voice-unsupported: MediaRecorder is unavailable'))
      return
    }

    starting = true
    try {
      const acquired = await media.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      })
      if (disposed) {
        acquired.getTracks().forEach((track) => track.stop())
        return
      }
      stream = acquired
      recorderMime = format?.mimeType ?? ''
      container = format?.container ?? null
      chunks = []

      const created = new MediaRecorder(
        acquired,
        format ? { mimeType: format.mimeType, audioBitsPerSecond: 32_000 } : undefined,
      )
      recorder = created
      if (!container) {
        container = containerFromMime(created.mimeType || '')
      }
      if (!container) {
        releaseStream()
        fail(new Error(`mobile-voice-unsupported: unsupported recorder mime ${created.mimeType}`))
        return
      }
      recorderMime = created.mimeType || recorderMime

      created.ondataavailable = (event: BlobEvent) => {
        if (recorder === created && event.data && event.data.size > 0) chunks.push(event.data)
      }
      created.onstop = () => {
        if (recorder !== created) return
        const blob = new Blob(chunks, { type: recorderMime || format?.mimeType || '' })
        const resolve = stopResolve
        releaseStream()
        resolve?.(blob)
      }
      created.onerror = () => {
        if (recorder !== created) return
        const reject = stopReject
        releaseStream()
        fail(new Error('mobile-voice-record-failed: recorder error'))
        reject?.(new Error('mobile-voice-record-failed: recorder error'))
      }

      created.start(250)
      phase.value = 'recording'
      startedAt = Date.now()
      elapsedSeconds.value = 0
      tickTimer = window.setInterval(() => {
        elapsedSeconds.value = Math.floor((Date.now() - startedAt) / 1000)
        if (Date.now() - startedAt >= MAX_RECORDING_MS) {
          void finish()
        }
      }, 250)
    } catch (error) {
      releaseStream()
      const name = error instanceof Error ? error.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        fail(new Error('mobile-voice-permission: microphone permission denied'))
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        fail(new Error('mobile-voice-unavailable: no microphone available'))
      } else {
        fail(error)
      }
    } finally {
      starting = false
    }
  }

  function stopRecorder(): Promise<Blob> {
    if (!recorder) {
      return Promise.reject(new Error('mobile-voice-not-recording: recorder missing'))
    }
    if (recorder.state === 'inactive') {
      return Promise.reject(new Error('mobile-voice-not-recording: recorder inactive'))
    }
    const promise = new Promise<Blob>((resolve, reject) => {
      stopResolve = resolve
      stopReject = reject
    })
    try {
      recorder.stop()
    } catch (error) {
      rejectPendingStop(error instanceof Error ? error : new Error(String(error)))
    }
    return promise
  }

  async function waitForText(job: VoiceJobView): Promise<string> {
    const immediateFailure = jobFailure(job)
    if (immediateFailure) throw new Error(immediateFailure)
    if (job.state === 'completed') return (job.text ?? '').trim()
    if (!job.jobId) throw new Error('voice-job-missing: job id missing')

    const deadline = Date.now() + RESULT_TIMEOUT_MS
    while (Date.now() < deadline) {
      await sleep(RESULT_POLL_MS)
      if (disposed) break
      const view = await fetchVoiceResult(job.jobId)
      const failure = jobFailure(view)
      if (failure) throw new Error(failure)
      if (view.state === 'completed') return (view.text ?? '').trim()
    }
    throw new Error('voice-result-timeout: recognition timed out')
  }

  async function finish(): Promise<void> {
    if (phase.value !== 'recording' || finishingGeneration !== null) return
    stopTicker()
    phase.value = 'transcribing'
    const current = ++generation
    finishingGeneration = current
    finishing = (async () => {
      try {
        const blob = await stopRecorder()
        if (current !== generation || disposed) return
        if (!blob || blob.size === 0) {
          throw new Error('mobile-voice-empty: no audio captured')
        }
        const dataBase64 = await blobToBase64(blob)
        if (current !== generation || disposed) return
        const job = await submitVoiceAudio({
          container: container ?? 'webm',
          dataBase64,
        })
        const text = await waitForText(job)
        if (!text) throw new Error('mobile-voice-empty: no text recognized')
        if (current === generation && !disposed) options.onText(text)
      } catch (error) {
        if (current === generation && !disposed) fail(error)
      } finally {
        if (current === generation) {
          phase.value = 'idle'
          elapsedSeconds.value = 0
          finishing = null
          finishingGeneration = null
        }
      }
    })()
    await finishing
  }

  async function toggle(): Promise<void> {
    if (phase.value === 'idle') {
      await start()
    } else if (phase.value === 'recording') {
      await finish()
    }
  }

  function rejectPendingStop(reason: Error): void {
    const reject = stopReject
    stopResolve = null
    stopReject = null
    reject?.(reason)
  }

  async function cancel(): Promise<void> {
    generation += 1
    finishing = null
    finishingGeneration = null
    stopTicker()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    rejectPendingStop(new Error('mobile-voice-cancelled: recording cancelled'))
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop()
    } catch {
      // 取消不阻断：下面统一停轨
    }
    releaseStream()
  }

  onScopeDispose(() => {
    disposed = true
    generation += 1
    finishing = null
    finishingGeneration = null
    stopTicker()
    rejectPendingStop(new Error('mobile-voice-cancelled: voice input disposed'))
    try {
      if (recorder && recorder.state !== 'inactive') recorder.stop()
    } catch {
      // 卸载期尽力而为
    }
    releaseStream()
  })

  return { phase, elapsedSeconds, toggle, cancel }
}