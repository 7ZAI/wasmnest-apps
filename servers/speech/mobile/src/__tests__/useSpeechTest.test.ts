import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import {
  classifyMicError,
  TEST_MAX_RECORDING_MS,
  useSpeechTest,
  type SpeechTestDeps,
} from '../composables/useSpeechTest'
import { float32ToBase64, mergeFloat32 } from '../utils/pcm'

class FakeTrack {
  stop = vi.fn()
}

class FakeStream {
  tracks = [new FakeTrack(), new FakeTrack()]
  getTracks() {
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
  execute?: (command: string, args?: unknown) => Promise<unknown> | unknown
  getUserMedia?: () => Promise<MediaStream>
  deps?: SpeechTestDeps
}

function harness(options: HarnessOptions = {}) {
  const stream = new FakeStream()
  const execute = vi.fn(async (command: string, args?: unknown) => {
    if (options.execute) return options.execute(command, args)
    if (command === 'speech.capture-start') {
      return { ok: true, sessionId: 'cap-1', state: 'recording', mode: 'stream' }
    }
    if (command === 'speech.capture-push') {
      return { ok: true, sessionId: 'cap-1', state: 'recording', text: '你好' }
    }
    if (command === 'speech.capture-stop') {
      return { ok: true, sessionId: 'cap-1', state: 'completed', text: '你好世界' }
    }
    if (command === 'speech.capture-status') {
      return { ok: true, sessionId: 'cap-1', state: 'completed', text: '你好世界' }
    }
    return undefined
  })
  const context = { commands: { execute } } as never
  const getUserMedia = options.getUserMedia ?? vi.fn(async () => stream as unknown as MediaStream)
  const deps: SpeechTestDeps = {
    mediaDevices: { getUserMedia },
    createAudioContext: () => new FakeAudioContext() as unknown as AudioContext,
    statusPollMs: 1,
    sleep: async () => undefined,
    now: () => Date.now(),
    ...options.deps,
  }
  const scope = effectScope()
  const controller = scope.run(() => useSpeechTest(context, deps))!
  return { controller, execute, stream, scope }
}

function feed(context: FakeAudioContext, samples: Float32Array): void {
  context.processor.onaudioprocess?.({
    inputBuffer: { getChannelData: () => samples },
  } as unknown as AudioProcessingEvent)
}

function capturePushCalls(execute: ReturnType<typeof vi.fn>): unknown[][] {
  return execute.mock.calls.filter(([command]) => command === 'speech.capture-push')
}

describe('音频传输编码', () => {
  it('merge 与 Float32 base64 保持原始样本', () => {
    const merged = mergeFloat32([new Float32Array([0, 0.5]), new Float32Array([-0.5, 1])])
    expect(Array.from(merged)).toEqual([0, 0.5, -0.5, 1])
    const encoded = float32ToBase64(new Float32Array([0.25, -0.25]))
    const binary = atob(encoded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    expect(bytes.length).toBe(8)
  })
})

describe('classifyMicError', () => {
  it('区分权限、设备与不支持', () => {
    expect(classifyMicError(new DOMException('denied', 'NotAllowedError')).kind).toBe(
      'mic-permission',
    )
    expect(classifyMicError(new DOMException('none', 'NotFoundError')).kind).toBe('mic-unavailable')
    expect(classifyMicError(new DOMException('bad', 'NotSupportedError')).kind).toBe(
      'mic-unsupported',
    )
    expect(classifyMicError(new Error('boom')).kind).toBe('mic-failed')
  })
})

describe('useSpeechTest', () => {

  it('录音中的实时文本通过 capture-push 返回', async () => {
    vi.useFakeTimers()
    const texts = ['今天', '今天天气']
    let context: FakeAudioContext | null = null
    const { controller, execute } = harness({
      execute: async (command) => {
        if (command === 'speech.capture-start') {
          return { ok: true, sessionId: 'cap-stream', state: 'recording', mode: 'stream' }
        }
        if (command === 'speech.capture-push') {
          const text = texts.shift() ?? '今天天气'
          return {
            ok: true,
            sessionId: 'cap-stream',
            state: 'recording',
            text,
            committedText: text,
            tentativeText: '',
          }
        }
        if (command === 'speech.capture-stop') {
          return { ok: true, sessionId: 'cap-stream', state: 'running', text: '今天天气' }
        }
        if (command === 'speech.capture-status') {
          return {
            ok: true,
            sessionId: 'cap-stream',
            state: 'completed',
            text: '今天天气',
            elapsedMs: 1200,
          }
        }
        return undefined
      },
      deps: {
        pushIntervalMs: 100,
        createAudioContext: () => {
          context = new FakeAudioContext()
          return context as unknown as AudioContext
        },
      },
    })

    await controller.start()
    expect(controller.phase.value).toBe('recording')
    feed(context!, new Float32Array(4096).fill(0.25))
    await vi.advanceTimersByTimeAsync(110)
    expect(controller.text.value).toBe('今天')

    feed(context!, new Float32Array(4096).fill(0.25))
    await vi.advanceTimersByTimeAsync(110)
    expect(controller.text.value).toBe('今天天气')

    await controller.stop()
    expect(controller.phase.value).toBe('completed')
    expect(controller.text.value).toBe('今天天气')
    expect(controller.elapsedMs.value).toBe(1200)
    expect(execute).toHaveBeenCalledWith('speech.capture-stop', { sessionId: 'cap-stream' })
    vi.useRealTimers()
  })

  it('OpenAI 兼容通道由后端在 capture-stop 返回终态', async () => {
    let context: FakeAudioContext | null = null
    const { controller, execute } = harness({
      execute: async (command) => {
        if (command === 'speech.capture-start') {
          return { ok: true, sessionId: 'cap-batch', state: 'recording', mode: 'batch' }
        }
        if (command === 'speech.capture-push') {
          return { ok: true, sessionId: 'cap-batch', state: 'recording', bytes: 16384 }
        }
        if (command === 'speech.capture-stop') {
          return { ok: true, sessionId: 'cap-batch', state: 'completed', text: '批量结果' }
        }
        return undefined
      },
      deps: {
        createAudioContext: () => {
          context = new FakeAudioContext()
          return context as unknown as AudioContext
        },
      },
    })
    await controller.start()
    feed(context!, new Float32Array(1024).fill(0.1))
    await controller.stop()

    expect(controller.phase.value).toBe('completed')
    expect(controller.text.value).toBe('批量结果')
    const pushCall = capturePushCalls(execute)[0] as [string, Record<string, any>]
    expect(pushCall[1].samples.sampleRate).toBe(48_000)
    expect(typeof pushCall[1].samples.dataF32Base64).toBe('string')
  })

  it('通道未就绪时不开麦并透出服务分类', async () => {
    const getUserMedia = vi.fn()
    const { controller } = harness({
      execute: async (command) => {
        if (command === 'speech.capture-start') {
          return {
            ok: false,
            error: { kind: 'provider-not-configured', message: 'no-credential' },
          }
        }
        return undefined
      },
      getUserMedia,
    })
    await controller.start()
    expect(getUserMedia).not.toHaveBeenCalled()
    expect(controller.phase.value).toBe('failed')
    expect(controller.error.value?.kind).toBe('provider-not-configured')
  })

  it('权限被拒时取消已建立的采集会话', async () => {
    const { controller, execute } = harness({
      getUserMedia: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      },
    })
    await controller.start()
    expect(controller.phase.value).toBe('failed')
    expect(controller.error.value?.kind).toBe('mic-permission')
    expect(execute).toHaveBeenCalledWith('speech.capture-cancel', { sessionId: 'cap-1' })
  })

  it('取消录音释放麦克风且关闭采集会话', async () => {
    const { controller, execute, stream } = harness()
    await controller.start()
    controller.cancel()
    expect(controller.phase.value).toBe('idle')
    expect(stream.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true)
    expect(execute).toHaveBeenCalledWith('speech.capture-cancel', { sessionId: 'cap-1' })
  })

  it('录音上限为 60 秒', () => {
    expect(TEST_MAX_RECORDING_MS).toBe(60_000)
  })
})
