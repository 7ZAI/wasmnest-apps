/**
 * 附件挑选与语音输入 composable（注入式，纯前端逻辑）
 */
import { describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useAttachments, describeRejections } from '@nest-shared/composables/useAttachments'
import {
  asVoiceView,
  formatVoiceError,
  useVoiceInput,
} from '@nest-shared/composables/useVoiceInput'
import type { AssistantInvoke, AttachPickResult, VoiceView } from '@nest-shared/types'

const t = (key: string): string => key

describe('useAttachments', () => {
  function makeInvoke(result: AttachPickResult | Error): AssistantInvoke {
    return vi.fn(async () => {
      if (result instanceof Error) throw result
      return result
    }) as AssistantInvoke
  }

  it('挑选结果入列并生成 id；同路径去重', async () => {
    const ctrl = useAttachments(
      makeInvoke({
        attachments: [
          { path: '/tmp/a.md', name: 'a.md', size: 3, content: 'AAA' },
          { path: '/tmp/b.md', name: 'b.md', size: 3, content: 'BBB' },
        ],
        rejected: [],
      }),
    )
    await ctrl.pick()
    await ctrl.pick()
    expect(ctrl.items.value.map((item) => item.name)).toEqual(['a.md', 'b.md'])
    expect(ctrl.items.value.every((item) => item.id.length > 0)).toBe(true)

    ctrl.remove(ctrl.items.value[0].id)
    expect(ctrl.items.value.map((item) => item.name)).toEqual(['b.md'])
  })

  it('逐文件拒绝原样透传给调用方', async () => {
    const ctrl = useAttachments(
      makeInvoke({
        attachments: [],
        rejected: [{ path: '/tmp/a.png', name: 'a.png', reason: 'unreadable' }],
      }),
    )
    const rejected = await ctrl.pick()
    expect(rejected).toEqual([{ path: '/tmp/a.png', name: 'a.png', reason: 'unreadable' }])
  })

  it('命令失败上抛（调用方负责展示），不吞错', async () => {
    const ctrl = useAttachments(makeInvoke(new Error('attach-failed: boom')))
    await expect(ctrl.pick()).rejects.toThrow('boom')
  })

  it('拒绝文案逐文件点名（i18n 键 + 文件名）', () => {
    const text = describeRejections(
      [
        { path: '/tmp/a.png', name: 'a.png', reason: 'unreadable' },
        { path: '/tmp/big.log', name: 'big.log', reason: 'too-large' },
      ],
      t,
    )
    expect(text).toBe(
      'a.png：assistant.chat.attachRejectUnreadable；big.log：assistant.chat.attachRejectTooLarge',
    )
  })
})

describe('useVoiceInput', () => {
  interface Env {
    invoke: AssistantInvoke
    events: { on: (event: string, handler: (payload: unknown) => void) => () => void }
    handlers: Map<string, (payload: unknown) => void>
  }

  function makeEnv(view: VoiceView | Error): Env {
    const handlers = new Map<string, (payload: unknown) => void>()
    const invoke = vi.fn(async (command: string) => {
      if (command === 'assistant.voice.status') {
        if (view instanceof Error) throw view
        return view
      }
      if (view instanceof Error) throw view
      return view
    }) as AssistantInvoke
    const events = {
      on: (event: string, handler: (payload: unknown) => void) => {
        handlers.set(event, handler)
        return () => handlers.delete(event)
      },
    }
    return { invoke, events, handlers }
  }

  it('未知形状的 status 回复不会进入会话（弱契约按 idle 处理）', () => {
    const env = makeEnv({})
    const ctrl = useVoiceInput({ invoke: env.invoke, onError: () => {} })
    expect(ctrl.phase.value).toBe('idle')
  })

  it('事件推送 recording 快照更新实时文本与秒数', () => {
    const env = makeEnv({ phase: 'idle' })
    const ctrl = useVoiceInput({ invoke: env.invoke, events: env.events, onError: () => {} })
    const handler = env.handlers.get('voice:state')
    expect(handler).toBeDefined()
    handler?.({
      phase: 'recording',
      seq: 1,
      elapsedMs: 2000,
      audioBytes: 64000,
      partialText: '你好',
      committedText: '你好',
      tentativeText: '',
    })
    expect(ctrl.phase.value).toBe('recording')
    expect(ctrl.partialText.value).toBe('你好')
    expect(ctrl.elapsedSeconds.value).toBe(2)
  })

  it('completed 终态写入 resultText；failed 保留已识别文本并上报错误', () => {
    const env = makeEnv({ phase: 'idle' })
    const onError = vi.fn()
    const ctrl = useVoiceInput({ invoke: env.invoke, events: env.events, onError })
    const handler = env.handlers.get('voice:state')!

    handler?.({ phase: 'recording', seq: 1, partialText: '半句', committedText: '半句' })
    handler?.({
      phase: 'completed',
      seq: 2,
      text: '完整句子',
    })
    expect(ctrl.phase.value).toBe('completed')
    expect(ctrl.resultText.value).toBe('完整句子')

    // 失败快照与真实后端同形：partialText 保留已识别文本（不先清空再报失败）
    handler?.({
      phase: 'failed',
      seq: 3,
      code: 'voice-job-failed',
      errorKind: 'network',
      message: 'reset',
      partialText: '半句',
      committedText: '半句',
    })
    expect(ctrl.phase.value).toBe('failed')
    expect(ctrl.resultText.value).toBe('半句')
    expect(onError).toHaveBeenCalledWith('voice-job-failed', 'reset', 'network')
  })

  it('toggle 驱动 start→recording；stop 走命令并落终态', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'assistant.voice.start') return { phase: 'recording', seq: 1 }
      if (command === 'assistant.voice.stop') return { phase: 'completed', text: 'done' }
      return { phase: 'idle' }
    }) as AssistantInvoke
    const ctrl = useVoiceInput({ invoke, onError: () => {} })
    await ctrl.toggle()
    expect(ctrl.phase.value).toBe('recording')
    await ctrl.toggle()
    expect(ctrl.phase.value).toBe('completed')
    expect(ctrl.resultText.value).toBe('done')
    expect(invoke).toHaveBeenCalledWith('assistant.voice.stop', {})
  })

  it('stop 返回 transcribing 时轮询 status，终态后回填结果并停止轮询', async () => {
    vi.useFakeTimers()
    try {
      let stopped = false
      const invoke = vi.fn(async (command: string) => {
        if (command === 'assistant.voice.start') return { phase: 'recording', seq: 1 }
        if (command === 'assistant.voice.stop') {
          stopped = true
          return { phase: 'transcribing', seq: 2 }
        }
        if (command === 'assistant.voice.status') {
          return stopped ? { phase: 'completed', seq: 3, text: '识别完成' } : { phase: 'idle' }
        }
        return { phase: 'idle' }
      }) as AssistantInvoke
      const ctrl = useVoiceInput({ invoke, onError: () => {} })
      await ctrl.toggle()
      await ctrl.toggle()
      expect(ctrl.phase.value).toBe('transcribing')

      await vi.advanceTimersByTimeAsync(300)
      expect(ctrl.phase.value).toBe('completed')
      expect(ctrl.resultText.value).toBe('识别完成')

      const statusCalls = (
        invoke as unknown as { mock: { calls: Array<[string]> } }
      ).mock.calls.filter(([command]) => command === 'assistant.voice.status').length
      await vi.advanceTimersByTimeAsync(1200)
      expect(
        (invoke as unknown as { mock: { calls: Array<[string]> } }).mock.calls.filter(
          ([command]) => command === 'assistant.voice.status',
        ).length,
      ).toBe(statusCalls)
    } finally {
      vi.useRealTimers()
    }
  })

  it('starting / transcribing 阶段再次点击麦克风 = 取消语音输入', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'assistant.voice.start') return { phase: 'recording', seq: 1 }
      if (command === 'assistant.voice.stop') return { phase: 'transcribing', seq: 2 }
      if (command === 'assistant.voice.cancel') return { phase: 'cancelled' }
      return { phase: 'idle' }
    }) as AssistantInvoke
    const ctrl = useVoiceInput({ invoke, onError: () => {} })
    await ctrl.toggle()
    await ctrl.toggle()
    expect(ctrl.phase.value).toBe('transcribing')

    await ctrl.toggle()
    expect(invoke).toHaveBeenCalledWith('assistant.voice.cancel', {})
    expect(ctrl.phase.value).toBe('idle')
  })

  it('voice:state 订阅句柄为函数时销毁阶段可正常退订', () => {
    const dispose = vi.fn()
    const events = { on: vi.fn(() => dispose) }
    const scope = effectScope()
    scope.run(() => {
      useVoiceInput({
        invoke: vi.fn(async () => ({ phase: 'idle' })) as AssistantInvoke,
        events,
        onError: () => {},
      })
    })
    scope.stop()
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})

describe('错误文案映射', () => {
  it('服务分类优先，其次错误码，兜底通用语', () => {
    expect(formatVoiceError('voice-job-failed', 'x', 'auth-failed', t)).toBe(
      'assistant.voice.error.kind.authFailed',
    )
    expect(formatVoiceError('voice-service-not-ready', 'x', null, t)).toBe(
      'assistant.voice.error.serviceNotReady',
    )
    expect(formatVoiceError('voice-mystery', 'detail', null, t)).toBe(
      'assistant.voice.error.fallback：detail',
    )
  })

  it('asVoiceView：缺相位拒收；未知相位串降级 idle（与 bedcode 弱契约同口径）', () => {
    expect(asVoiceView({ phase: 'recording' })).not.toBeNull()
    expect(asVoiceView({ phase: 'nonsense' })).not.toBeNull()
    expect(asVoiceView({ phase: 'nonsense' })?.phase).toBe('idle')
    expect(asVoiceView({})).toBeNull()
    expect(asVoiceView(null)).toBeNull()
  })
})
