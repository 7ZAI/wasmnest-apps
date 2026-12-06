/**
 * 移动端语音输入：WebView 录音 → 语音服务转写 → 结果回填信号
 */
import { describe, expect, it, vi, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { useMobileVoiceInput } from '../composables/useMobileVoiceInput'

interface FakeProcessor {
  onaudioprocess: ((event: AudioProcessingEvent) => void) | null
  connect: () => void
  disconnect: () => void
}

function installAudioMocks() {
  const processor: FakeProcessor = {
    onaudioprocess: null,
    connect: vi.fn(),
    disconnect: vi.fn(),
  }
  const track = { stop: vi.fn() }
  const source = { connect: vi.fn(), disconnect: vi.fn() }
  const gain = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }
  const context = {
    state: 'running',
    sampleRate: 16_000,
    destination: {},
    createMediaStreamSource: vi.fn(() => source),
    createScriptProcessor: vi.fn(() => processor),
    createGain: vi.fn(() => gain),
    close: vi.fn(async () => undefined),
  }
  class FakeAudioContext {
    constructor() {
      return context as unknown as AudioContext
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext)
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [track] }))
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })
  return { processor, getUserMedia, track }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useMobileVoiceInput', () => {
  it('无应用调用桥时显性报服务不可用', async () => {
    const errors: Array<{ code: string; message: string }> = []
    const scope = effectScope()
    const controller = scope.run(() =>
      useMobileVoiceInput({
        apps: null,
        onError: (code, message) => errors.push({ code, message }),
      }),
    )!
    await controller.toggle()
    expect(errors[0]?.code).toBe('voice-service-unavailable')
    scope.stop()
  })

  it('录音结束后调用语音服务并把识别结果写入 resultText', async () => {
    const audio = installAudioMocks()
    const invoke = vi.fn(async (_appId: string, command: string) => {
      if (command === 'speech.transcribe-remote') {
        return { ok: true, state: 'completed', text: ' 你好，Nest ' }
      }
      return { ok: true }
    })
    const errors: unknown[] = []
    const scope = effectScope()
    const controller = scope.run(() =>
      useMobileVoiceInput({
        apps: { list: vi.fn(), invoke, open: vi.fn() },
        onError: (code) => errors.push(code),
      }),
    )!

    await controller.toggle()
    expect(controller.phase.value).toBe('recording')

    audio.processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(1600) },
    } as unknown as AudioProcessingEvent)

    await controller.toggle()
    expect(invoke).toHaveBeenCalledWith(
      'com.wasmnest.speech',
      'speech.transcribe-remote',
      expect.objectContaining({
        audio: expect.objectContaining({ container: 'wav', channels: 1 }),
        callerTag: 'assistant-mobile-voice',
      }),
    )
    expect(controller.phase.value).toBe('completed')
    expect(controller.resultText.value).toBe('你好，Nest')
    expect(errors).toEqual([])
    scope.stop()
  })

  it('语音服务失败时上报稳定错误码与分类', async () => {
    const audio = installAudioMocks()
    const invoke = vi.fn(async () => ({
      ok: false,
      code: 'provider-error',
      message: 'boom',
      error: { kind: 'auth-failed', message: 'bad key' },
    }))
    const errors: Array<{ code: string; message: string; kind?: string | null }> = []
    const scope = effectScope()
    const controller = scope.run(() =>
      useMobileVoiceInput({
        apps: { list: vi.fn(), invoke, open: vi.fn() },
        onError: (code, message, kind) => errors.push({ code, message, kind }),
      }),
    )!

    await controller.toggle()
    audio.processor.onaudioprocess?.({
      inputBuffer: { getChannelData: () => new Float32Array(1600) },
    } as unknown as AudioProcessingEvent)
    await controller.toggle()

    expect(errors[0]).toEqual({ code: 'voice-job-failed', message: 'bad key', kind: 'auth-failed' })
    expect(controller.phase.value).toBe('failed')
    scope.stop()
  })
})
