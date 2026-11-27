/**
 * useVoiceInput 行为契约（桌面终端语音输入）
 *
 * 覆盖：探测失败不进录音、正常录音到识别完成、本地异步任务轮询、60 秒自动
 * 停止、卸载期取消。所有命令经注入 env 调用，测试不触碰宿主。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope } from 'vue'
import { useVoiceInput, MAX_RECORDING_MS } from '@/composables/useVoiceInput'

interface Invocation {
  command: string
  args: unknown
}

function makeHarness(overrides: Record<string, (args?: unknown) => unknown> = {}) {
  const invocations: Invocation[] = []
  const env = {
    appInvoke: vi.fn(async (command: string, ...args: unknown[]) => {
      invocations.push({ command, args: args[0] })
      const handler = overrides[command]
      if (handler) return handler(args[0])
      if (command === 'session.voice.probe') return { ok: true, available: true }
      if (command === 'session.voice.start') return { ok: true, recording: true }
      if (command === 'session.voice.stop') {
        return { ok: true, jobId: 'sp-1', state: 'running', text: null }
      }
      if (command === 'session.voice.result') {
        return { ok: true, jobId: 'sp-1', state: 'completed', text: ' hello ' }
      }
      return { ok: true }
    }),
  }
  const onText = vi.fn()
  const onError = vi.fn()
  const scope = effectScope()
  const voice = scope.run(() =>
    useVoiceInput({ env: env as never, onText, onError }),
  )!
  return { env, onText, onError, voice, scope, invocations }
}

describe('useVoiceInput', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-27T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('探测未就绪时直接失败，不打开麦克风', async () => {
    const harness = makeHarness({
      'session.voice.probe': () => ({
        ok: false,
        code: 'voice-service-not-ready',
        message: 'voice-service-not-ready: model not installed',
      }),
    })
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(
      expect.stringContaining('voice-service-not-ready'),
    )
    expect(harness.invocations.map((i) => i.command)).toEqual(['session.voice.probe'])
    harness.scope.stop()
  })

  it('录音 → 停止 → 轮询到完成，文本 trim 后交给 onText', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')

    const stopping = harness.voice.toggle()
    await vi.advanceTimersByTimeAsync(800)
    await stopping

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('hello')
    expect(harness.onError).not.toHaveBeenCalled()
    expect(harness.invocations.map((i) => i.command)).toEqual([
      'session.voice.probe',
      'session.voice.start',
      'session.voice.stop',
      'session.voice.result',
    ])
    harness.scope.stop()
  })

  it('60 秒自动停止并走同一识别回填路径', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')

    await vi.advanceTimersByTimeAsync(MAX_RECORDING_MS)
    await vi.advanceTimersByTimeAsync(800)

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onText).toHaveBeenCalledWith('hello')
    expect(harness.invocations.some((i) => i.command === 'session.voice.stop')).toBe(true)
    harness.scope.stop()
  })

  it('任务失败时回调错误并回到 idle', async () => {
    const harness = makeHarness({
      'session.voice.stop': () => ({
        ok: false,
        code: 'voice-empty-audio',
        message: 'voice-empty-audio: no audio captured',
      }),
    })
    await harness.voice.toggle()
    await harness.voice.toggle()

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(expect.stringContaining('voice-empty-audio'))
    expect(harness.onText).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('卸载时仍在录音会请求取消', async () => {
    const harness = makeHarness()
    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')

    harness.scope.stop()
    await Promise.resolve()
    expect(
      harness.invocations.some((i) => i.command === 'session.voice.cancel'),
    ).toBe(true)
  })
})