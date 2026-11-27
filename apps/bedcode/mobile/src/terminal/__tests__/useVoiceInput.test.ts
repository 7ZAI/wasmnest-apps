/**
 * 移动端语音输入状态机契约
 *
 * 用可控的 MediaRecorder / getUserMedia 替身走完整链路：录音 → 停录 → 上传 →
 * 轮询 → 文本回填；另覆盖权限拒绝、无媒体 API、60 秒自动停止与卸载停轨。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { installMockMobileApi, uninstallMockMobileApi } from './testKit'
import { MAX_RECORDING_MS, containerFromMime, useVoiceInput } from '../composables/useVoiceInput'

class FakeTrack {
  stopped = false
  stop(): void {
    this.stopped = true
  }
}

class FakeStream {
  tracks = [new FakeTrack()]
  getTracks(): FakeTrack[] {
    return this.tracks
  }
}

class FakeMediaRecorder {
  static isTypeSupported = (mime: string) => mime.startsWith('audio/webm')
  static instances: FakeMediaRecorder[] = []
  static deferStop = false
  static stopError: Error | null = null
  private static pendingStops: FakeMediaRecorder[] = []

  state: 'inactive' | 'recording' = 'inactive'
  mimeType: string
  ondataavailable: ((event: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(
    readonly stream: FakeStream,
    options?: { mimeType?: string },
  ) {
    this.mimeType = options?.mimeType ?? 'audio/webm;codecs=opus'
    FakeMediaRecorder.instances.push(this)
  }

  start(): void {
    this.state = 'recording'
  }

  stop(): void {
    this.state = 'inactive'
    if (FakeMediaRecorder.stopError) throw FakeMediaRecorder.stopError
    if (FakeMediaRecorder.deferStop) {
      FakeMediaRecorder.pendingStops.push(this)
      return
    }
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) })
    queueMicrotask(() => this.onstop?.())
  }

  static flushStops(): void {
    const pending = FakeMediaRecorder.pendingStops.splice(0)
    for (const recorder of pending) {
      recorder.ondataavailable?.({
        data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: recorder.mimeType }),
      })
      recorder.onstop?.()
    }
  }
}

interface HttpStep {
  code?: number
  message?: string
  data?: unknown
}

function makeHarness(options: { steps?: HttpStep[] } = {}) {
  const steps = [...(options.steps ?? [])]
  const httpRequest = vi.fn(async () => {
    const step = steps.shift()
    if (!step) return { code: 0, message: 'ok', data: { ok: true } }
    return { code: step.code ?? 0, message: step.message ?? 'ok', data: step.data }
  })
  installMockMobileApi({ httpRequest: httpRequest as never })
  const onText = vi.fn()
  const onError = vi.fn()
  const scope = effectScope()
  const voice = scope.run(() => useVoiceInput({ onText, onError }))!
  return { voice, onText, onError, httpRequest, scope }
}

describe('useVoiceInput（移动端）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T00:00:00Z'))
    FakeMediaRecorder.instances = []
    FakeMediaRecorder.deferStop = false
    FakeMediaRecorder.stopError = null
    FakeMediaRecorder.flushStops()
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => new FakeStream()) },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    uninstallMockMobileApi()
  })

  it('录音 → 停止 → 上传 → 轮询完成，文本交给 onText', async () => {
    const harness = makeHarness({
      steps: [
        { data: { ok: true, jobId: 'sp-1', state: 'running' } },
        { data: { ok: true, jobId: 'sp-1', state: 'completed', text: ' 你好 ' } },
      ],
    })

    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')
    expect(FakeMediaRecorder.instances).toHaveLength(1)

    const stopping = harness.voice.toggle()
    await vi.advanceTimersByTimeAsync(800)
    await stopping

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('你好')
    expect(harness.onError).not.toHaveBeenCalled()
    expect(harness.httpRequest).toHaveBeenNthCalledWith(1, '/api/voice/transcribe', {
      method: 'POST',
      body: {
        audio: { container: 'webm', dataBase64: expect.any(String) },
        language: 'auto',
      },
    })
    expect(harness.httpRequest).toHaveBeenNthCalledWith(2, '/api/voice/result', {
      method: 'POST',
      body: { jobId: 'sp-1' },
    })
    harness.scope.stop()
  })

  it('权限拒绝给出可分类错误，不进入录音态', async () => {
    const error = new Error('denied')
    error.name = 'NotAllowedError'
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => Promise.reject(error)) },
    })
    const harness = makeHarness()
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('mobile-voice-permission'))
    harness.scope.stop()
  })

  it('无 getUserMedia 时显性报不支持', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    const harness = makeHarness()
    await harness.voice.toggle()
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('mobile-voice-unsupported'))
    harness.scope.stop()
  })

  it('60 秒自动停止并继续识别', async () => {
    const harness = makeHarness({
      steps: [
        { data: { ok: true, jobId: 'sp-2', state: 'completed', text: '自动停止' } },
      ],
    })
    await harness.voice.toggle()
    await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS)
    await vi.advanceTimersByTimeAsync(10)
    expect(harness.onText).toHaveBeenCalledWith('自动停止')
    expect(harness.voice.phase.value).toBe('idle')
    harness.scope.stop()
  })

  it('卸载时停轨（不把麦克风留在占用状态）', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    const stream = FakeMediaRecorder.instances[0].stream
    harness.scope.stop()
    expect(stream.tracks[0].stopped).toBe(true)
  })

  it('stop 同步抛错时结束识别流程并上报错误', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    FakeMediaRecorder.stopError = new Error('recorder stop failed')

    await harness.voice.toggle()

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith('recorder stop failed')
    expect(harness.httpRequest).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('停止中取消会结束旧流程，且迟到停止事件不破坏下一次录音', async () => {
    FakeMediaRecorder.deferStop = true
    const harness = makeHarness({
      steps: [{ data: { ok: true, jobId: 'sp-cancel', state: 'completed', text: '第二次录音' } }],
    })

    await harness.voice.toggle()
    const stopping = harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('transcribing')

    await harness.voice.cancel()
    await stopping
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).not.toHaveBeenCalled()
    expect(harness.httpRequest).not.toHaveBeenCalled()

    await harness.voice.toggle()
    const currentRecorder = FakeMediaRecorder.instances[1]
    FakeMediaRecorder.flushStops()
    expect(harness.voice.phase.value).toBe('recording')
    expect(currentRecorder.stream.tracks[0].stopped).toBe(false)

    FakeMediaRecorder.deferStop = false
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('第二次录音')
    expect(harness.onError).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('containerFromMime 覆盖 MediaRecorder 常见输出', () => {
    expect(containerFromMime('audio/webm;codecs=opus')).toBe('webm')
    expect(containerFromMime('audio/ogg;codecs=opus')).toBe('ogg')
    expect(containerFromMime('audio/mp4')).toBe('m4a')
    expect(containerFromMime('audio/mpeg')).toBe('mp3')
    expect(containerFromMime('video/unknown')).toBeNull()
  })
})