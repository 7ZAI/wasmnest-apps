import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import type { AppControlAPI } from '@binblink/wasmnest-plugin-sdk-mobile'
import { MAX_RECORDING_MS, useVoiceInput } from '../composables/useVoiceInput'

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

class FakeProcessor {
  onaudioprocess: ((event: AudioProcessingEvent) => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeGain {
  gain = { value: 1 }
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeSource {
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeAudioContext {
  destination = {}
  processor = new FakeProcessor()
  gain = new FakeGain()
  source = new FakeSource()
  resume = vi.fn(async () => undefined)
  close = vi.fn(async () => undefined)
  sampleRate = 48_000

  createMediaStreamSource() {
    return this.source
  }

  createScriptProcessor() {
    return this.processor
  }

  createGain() {
    return this.gain
  }
}

interface HarnessOptions {
  mode?: 'stream' | 'batch'
  streamTexts?: string[]
  finalText?: string
  start?: unknown
  invoke?: (command: string, args?: unknown) => unknown
}

function makeHarness(options: HarnessOptions = {}) {
  const streamTexts = [...(options.streamTexts ?? [])]
  const invoke = vi.fn(async (appId: string, command: string, args?: unknown) => {
    if (appId !== 'com.wasmnest.speech') return undefined
    if (options.invoke) {
      const result = options.invoke(command, args)
      if (result !== undefined) return result
    }
    switch (command) {
      case 'speech.capture-start':
        return (
          options.start ?? {
            ok: true,
            sessionId: 'cap-1',
            state: 'recording',
            mode: options.mode ?? 'stream',
          }
        )
      case 'speech.capture-push': {
        const text = streamTexts.shift() ?? options.finalText ?? '你好'
        return {
          ok: true,
          sessionId: 'cap-1',
          state: 'recording',
          text,
          committedText: text,
          tentativeText: '',
        }
      }
      case 'speech.capture-stop':
        return {
          ok: true,
          sessionId: 'cap-1',
          state: options.mode === 'batch' ? 'completed' : 'running',
          text: options.finalText ?? '你好',
          elapsedMs: 900,
        }
      case 'speech.capture-status':
        return {
          ok: true,
          sessionId: 'cap-1',
          state: 'completed',
          text: options.finalText ?? '你好',
          elapsedMs: 1200,
        }
      case 'speech.capture-cancel':
        return { ok: true }
      default:
        return undefined
    }
  })
  const apps = { invoke } as unknown as AppControlAPI
  const onText = vi.fn()
  const onPartialText = vi.fn()
  const onError = vi.fn()
  const contexts: FakeAudioContext[] = []
  const getUserMedia = vi.fn(async () => new FakeStream() as unknown as MediaStream)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  })
  vi.stubGlobal(
    'AudioContext',
    class extends FakeAudioContext {
      constructor() {
        super()
        contexts.push(this)
      }
    },
  )
  const scope = effectScope()
  const voice = scope.run(() => useVoiceInput({ apps, onPartialText, onText, onError }))!
  return { voice, onText, onPartialText, onError, invoke, contexts, getUserMedia, scope }
}

function feed(context: FakeAudioContext, samples: Float32Array): void {
  context.processor.onaudioprocess?.({
    inputBuffer: { getChannelData: () => samples },
  } as unknown as AudioProcessingEvent)
}

describe('useVoiceInput（移动端）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-04T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('讯飞通道：录音中实时回填文本，停止后交最终文本', async () => {
    const harness = makeHarness({
      mode: 'stream',
      streamTexts: ['今天', '今天天气'],
      finalText: '今天天气',
    })
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')

    feed(harness.contexts[0], new Float32Array(4096).fill(0.25))
    await vi.advanceTimersByTimeAsync(210)
    expect(harness.onPartialText).toHaveBeenCalledWith('今天')

    feed(harness.contexts[0], new Float32Array(4096).fill(0.25))
    await vi.advanceTimersByTimeAsync(210)
    expect(harness.onPartialText).toHaveBeenCalledWith('今天天气')

    const stopping = harness.voice.toggle()
    await vi.advanceTimersByTimeAsync(600)
    await stopping

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('今天天气')
    expect(harness.onError).not.toHaveBeenCalled()
    expect(harness.invoke).toHaveBeenCalledWith(
      'com.wasmnest.speech',
      'speech.capture-start',
      expect.objectContaining({ callerTag: 'bedcode-mobile' }),
    )
    expect(harness.invoke).toHaveBeenCalledWith(
      'com.wasmnest.speech',
      'speech.capture-push',
      expect.objectContaining({ sessionId: 'cap-1' }),
    )
    expect(harness.invoke).toHaveBeenCalledWith('com.wasmnest.speech', 'speech.capture-stop', {
      sessionId: 'cap-1',
    })
    harness.scope.stop()
  })

  it('OpenAI 兼容通道：由后端在 capture-stop 返回终态', async () => {
    const harness = makeHarness({ mode: 'batch', finalText: '批量结果' })
    await harness.voice.toggle()
    feed(harness.contexts[0], new Float32Array(1024).fill(0.1))

    await harness.voice.toggle()

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('批量结果')
    expect(harness.invoke).not.toHaveBeenCalledWith(
      'com.wasmnest.speech',
      'speech.settings-get',
      expect.anything(),
    )
    expect(harness.invoke).not.toHaveBeenCalledWith(
      'com.wasmnest.speech',
      'speech.transcribe-remote',
      expect.anything(),
    )
    const call = harness.invoke.mock.calls.find(
      ([, command]) => command === 'speech.capture-push',
    )
    const payload = call?.[2] as {
      samples: { sampleRate: number; dataF32Base64: string }
    }
    expect(payload.samples.sampleRate).toBe(48_000)
    expect(typeof payload.samples.dataF32Base64).toBe('string')
    harness.scope.stop()
  })

  it('通道未就绪时不开麦并提示先配置服务', async () => {
    const harness = makeHarness({
      start: {
        ok: false,
        error: { kind: 'provider-not-configured', message: 'not-enabled, no-credential' },
      },
    })
    await harness.voice.toggle()
    expect(harness.getUserMedia).not.toHaveBeenCalled()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('voice-service-not-ready'))
    harness.scope.stop()
  })

  it('语音服务未运行时给出可行动错误', async () => {
    const harness = makeHarness({
      invoke: () => {
        throw Object.assign(new Error('target not running'), { code: 'app.not_running' })
      },
    })
    await harness.voice.toggle()
    expect(harness.getUserMedia).not.toHaveBeenCalled()
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('voice-service-not-ready'))
    harness.scope.stop()
  })

  it('没有 apps:control 调用桥时显性不可用', async () => {
    const scope = effectScope()
    const onError = vi.fn()
    const voice = scope.run(() => useVoiceInput({ apps: null, onText: vi.fn(), onError }))!
    await voice.toggle()
    expect(voice.phase.value).toBe('idle')
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('voice-service-unavailable'))
    scope.stop()
  })

  it('权限拒绝给出可分类错误，不进入录音态并关闭采集会话', async () => {
    const harness = makeHarness()
    harness.getUserMedia.mockRejectedValueOnce(
      Object.assign(new Error('denied'), { name: 'NotAllowedError' }),
    )
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('mobile-voice-permission'))
    expect(harness.invoke).toHaveBeenCalledWith('com.wasmnest.speech', 'speech.capture-cancel', {
      sessionId: 'cap-1',
    })
    harness.scope.stop()
  })

  it('无 getUserMedia 时显性报不支持', async () => {
    const harness = makeHarness()
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined })
    await harness.voice.toggle()
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('mobile-voice-unsupported'))
    harness.scope.stop()
  })

  it('60 秒自动停止并继续识别', async () => {
    const harness = makeHarness({ mode: 'batch', finalText: '自动停止' })
    await harness.voice.toggle()
    feed(harness.contexts[0], new Float32Array(1024).fill(0.1))
    await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS + 20)
    expect(harness.onText).toHaveBeenCalledWith('自动停止')
    expect(harness.voice.phase.value).toBe('idle')
    harness.scope.stop()
  })

  it('卸载时停轨（不把麦克风留在占用状态）', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    const stream = harness.getUserMedia.mock.results[0].value as Promise<FakeStream>
    const tracks = (await stream).tracks
    harness.scope.stop()
    expect(tracks[0].stopped).toBe(true)
  })

  it('取消录音会关闭采集会话', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    await harness.voice.cancel()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.invoke).toHaveBeenCalledWith('com.wasmnest.speech', 'speech.capture-cancel', {
      sessionId: 'cap-1',
    })
    harness.scope.stop()
  })
})
