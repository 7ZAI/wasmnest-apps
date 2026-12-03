import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import {
  classifyMicError,
  TEST_MAX_RECORDING_MS,
  useSpeechTest,
  type SpeechTestDeps,
} from '../composables/useSpeechTest'
import {
  bytesToBase64,
  encodeWavPcm16,
  mergeFloat32,
  resampleLinear,
  TARGET_SAMPLE_RATE,
} from '../utils/pcm'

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

  constructor(public sampleRate: number) {}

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

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length))
}

interface HarnessOptions {
  execute?: (command: string) => Promise<unknown> | unknown
  getUserMedia?: () => Promise<MediaStream>
  deps?: SpeechTestDeps
}

function harness(options: HarnessOptions = {}) {
  const stream = new FakeStream()
  const contexts: FakeAudioContext[] = []
  const execute = vi.fn(async (command: string) => {
    if (command === 'speech.transcribe-remote') {
      return options.execute ? await options.execute(command) : { state: 'completed', text: '你好' }
    }
    if (command === 'speech.job-result') {
      return options.execute ? await options.execute(command) : { state: 'completed', text: '你好' }
    }
    return undefined
  })
  const context = { commands: { execute } } as never
  const getUserMedia = options.getUserMedia ?? vi.fn(async () => stream as unknown as MediaStream)
  const deps: SpeechTestDeps = {
    mediaDevices: { getUserMedia },
    createAudioContext: (config) => {
      const created = new FakeAudioContext(config?.sampleRate ?? 48_000)
      contexts.push(created)
      return created as unknown as AudioContext
    },
    pollIntervalMs: 1,
    sleep: async () => undefined,
    now: () => Date.now(),
    ...options.deps,
  }
  const scope = effectScope()
  const controller = scope.run(() => useSpeechTest(context, deps))!
  return { controller, execute, stream, contexts, scope }
}

function feed(context: FakeAudioContext, samples: Float32Array): void {
  context.processor.onaudioprocess?.({
    inputBuffer: { getChannelData: () => samples },
  } as unknown as AudioProcessingEvent)
}

describe('PCM 编码', () => {
  it('合并与重采样保持目标长度', () => {
    const merged = mergeFloat32([new Float32Array([0, 0.5]), new Float32Array([-0.5, 1])])
    expect(Array.from(merged)).toEqual([0, 0.5, -0.5, 1])
    const resampled = resampleLinear(new Float32Array(4800), 48_000, TARGET_SAMPLE_RATE)
    expect(resampled.length).toBe(1600)
    expect(resampleLinear(new Float32Array([1, 2]), 16_000, 16_000).length).toBe(2)
  })

  it('输出 16 kHz 单声道 16-bit WAV', () => {
    const wav = encodeWavPcm16(new Float32Array([0, 0.5, -0.5]), 16_000)
    expect(readAscii(wav, 0, 4)).toBe('RIFF')
    expect(readAscii(wav, 8, 4)).toBe('WAVE')
    expect(readAscii(wav, 12, 4)).toBe('fmt ')
    expect(readAscii(wav, 36, 4)).toBe('data')
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getUint16(20, true)).toBe(1)
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(16_000)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(6)
    expect(bytesToBase64(wav).length).toBeGreaterThan(0)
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
  it('录音后提交 16 kHz WAV 并展示识别结果', async () => {
    const { controller, execute, contexts, stream } = harness()
    await controller.start()
    expect(controller.phase.value).toBe('recording')
    feed(contexts[0], new Float32Array(4096).fill(0.25))

    await controller.stop()

    expect(stream.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true)
    expect(contexts[0].close).toHaveBeenCalled()
    expect(controller.phase.value).toBe('completed')
    expect(controller.text.value).toBe('你好')

    const [, payload] = execute.mock.calls[0] as unknown as [string, Record<string, any>]
    expect(payload.audio.container).toBe('wav')
    expect(payload.audio.sampleRate).toBe(TARGET_SAMPLE_RATE)
    expect(payload.audio.channels).toBe(1)
    expect(payload.channel).toBe('remote')
    expect(payload.callerTag).toBe('mobile-speech-test')
    const wav = decodeBase64(payload.audio.dataBase64)
    expect(readAscii(wav, 0, 4)).toBe('RIFF')
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
    expect(view.getUint32(24, true)).toBe(TARGET_SAMPLE_RATE)
    expect(view.getUint32(40, true)).toBe(4096 * 2)
  })

  it('讯飞 running 任务轮询到 completed', async () => {
    let polls = 0
    const { controller, execute, contexts } = harness({
      execute: async (command) => {
        if (command === 'speech.transcribe-remote') {
          return { state: 'running', jobId: 'job-1' }
        }
        polls += 1
        return polls < 2
          ? { state: 'running', jobId: 'job-1' }
          : { state: 'completed', text: '实时文本', elapsedMs: 900 }
      },
    })
    await controller.start()
    feed(contexts[0], new Float32Array(1024).fill(0.1))
    await controller.stop()

    expect(controller.phase.value).toBe('completed')
    expect(controller.text.value).toBe('实时文本')
    expect(controller.elapsedMs.value).toBe(900)
    expect(execute).toHaveBeenCalledWith('speech.job-result', { jobId: 'job-1' })
    expect(polls).toBe(2)
  })

  it('权限被拒时给出麦克风权限分类', async () => {
    const { controller } = harness({
      getUserMedia: async () => {
        throw new DOMException('denied', 'NotAllowedError')
      },
    })
    await controller.start()
    expect(controller.phase.value).toBe('failed')
    expect(controller.error.value?.kind).toBe('mic-permission')
  })

  it('没有采集到音频时不发请求', async () => {
    const { controller, execute, contexts } = harness()
    await controller.start()
    await controller.stop()
    expect(controller.phase.value).toBe('failed')
    expect(controller.error.value?.kind).toBe('no-audio')
    expect(execute).not.toHaveBeenCalled()
    expect(contexts[0].close).toHaveBeenCalled()
  })

  it('取消录音释放麦克风且不提交', async () => {
    const { controller, execute, stream } = harness()
    await controller.start()
    controller.cancel()
    expect(controller.phase.value).toBe('idle')
    expect(stream.tracks.every((track) => track.stop.mock.calls.length === 1)).toBe(true)
    expect(execute).not.toHaveBeenCalled()
  })

  it('识别失败沿用服务分类', async () => {
    const { controller, contexts } = harness({
      execute: async () => ({
        state: 'failed',
        error: { kind: 'auth-failed', message: 'bad key' },
      }),
    })
    await controller.start()
    feed(contexts[0], new Float32Array(1024).fill(0.1))
    await controller.stop()
    expect(controller.phase.value).toBe('failed')
    expect(controller.error.value).toEqual({ kind: 'auth-failed', message: 'bad key' })
  })

  it('录音上限为 60 秒', () => {
    expect(TEST_MAX_RECORDING_MS).toBe(60_000)
  })
})
