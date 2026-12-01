/**
 * useVoiceInput 行为契约（桌面终端语音输入）
 *
 * 前端只发命令、按固定周期拉取实时文本、消费后端状态事件，并把终态文本放进
 * 草稿确认浮层；只有用户确认后才回填。录音上限、自动收尾、识别等待与终态判定
 * 由插件 Rust + 语音服务判定，测试不建业务计时器。
 */

import { describe, it, expect, vi } from 'vitest'
import { effectScope } from 'vue'
import {
  useVoiceInput,
  PREVIEW_INTERVAL_MS,
  VOICE_STATE_EVENT,
  type VoiceInputOptions,
  type VoiceView,
} from '@/composables/useVoiceInput'

interface Invocation {
  command: string
  args: unknown
}

function idleView(): VoiceView {
  return { ok: true, phase: 'idle', sessionId: null, elapsedMs: 0, audioBytes: 0 }
}

function recordingView(): VoiceView {
  return {
    ok: true,
    phase: 'recording',
    sessionId: 's1',
    elapsedMs: 0,
    audioBytes: 0,
    startedAtMs: 1_000,
  }
}

function makeHarness(
  overrides: Record<string, (args?: unknown) => unknown> = {},
  extra: Partial<VoiceInputOptions> = {},
) {
  const invocations: Invocation[] = []
  const handlers = new Map<string, Set<(payload: unknown) => void>>()

  const emit = (event: string, payload: unknown): void => {
    handlers.get(event)?.forEach((handler) => handler(payload))
  }

  const events = {
    on(event: string, handler: (payload: unknown) => void) {
      let set = handlers.get(event)
      if (!set) {
        set = new Set()
        handlers.set(event, set)
      }
      set.add(handler)
      return {
        dispose() {
          handlers.get(event)?.delete(handler)
        },
      }
    },
  }

  const env = {
    appInvoke: vi.fn(async (command: string, ...args: unknown[]) => {
      invocations.push({ command, args: args[0] })
      const handler = overrides[command]
      if (handler) return handler(args[0])
      if (command === 'session.voice.status') return idleView()
      if (command === 'session.voice.start') return recordingView()
      if (command === 'session.voice.preview') return recordingView()
      if (command === 'session.voice.stop') {
        return {
          ok: true,
          phase: 'completed',
          sessionId: 's1',
          elapsedMs: 1_500,
          audioBytes: 48_000,
          text: ' hello ',
        }
      }
      if (command === 'session.voice.cancel') {
        return { ok: true, phase: 'idle', cancelled: true }
      }
      return { ok: true }
    }),
  }
  const onText = vi.fn()
  const onError = vi.fn()
  const onNoSpeech = vi.fn()
  const scope = effectScope()
  const voice = scope.run(() =>
    useVoiceInput({
      env: env as never,
      events,
      sessionId: 's1',
      onText,
      onError,
      onNoSpeech,
      ...extra,
    }),
  )!
  return { env, onText, onError, onNoSpeech, voice, scope, invocations, emit }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('useVoiceInput', () => {
  it('挂载时取一次权威状态，开始只发一条命令并启动实时文本拉取', async () => {
    const harness = makeHarness()
    await flush()
    expect(harness.invocations.map((item) => item.command)).toEqual(['session.voice.status'])

    await harness.voice.toggle()
    expect(harness.voice.phase.value).toBe('recording')
    expect(harness.invocations.map((item) => item.command)).toEqual([
      'session.voice.status',
      'session.voice.start',
    ])
    expect(harness.invocations[1].args).toEqual({ sessionId: 's1' })
    harness.scope.stop()
  })

  it('完成文本先进草稿浮层，用户确认后才回填一次', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()

    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'transcribing',
      sessionId: 's1',
      elapsedMs: 2_000,
      audioBytes: 64_000,
    })
    expect(harness.voice.phase.value).toBe('transcribing')

    const completed = {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      elapsedMs: 2_000,
      audioBytes: 64_000,
      text: ' hello ',
    }
    harness.emit(VOICE_STATE_EVENT, completed)
    harness.emit(VOICE_STATE_EVENT, completed)

    expect(harness.voice.phase.value).toBe('completed')
    // LAND-01：未确认不写执行面
    expect(harness.onText).not.toHaveBeenCalled()
    expect(harness.voice.draftVisible.value).toBe(true)
    expect(harness.voice.draft.value?.text).toBe('hello')

    harness.voice.confirmDraft()
    expect(harness.onText).toHaveBeenCalledTimes(1)
    expect(harness.onText).toHaveBeenCalledWith('hello', 's1')
    expect(harness.voice.draftVisible.value).toBe(false)
    expect(harness.onError).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('草稿可编辑，确认时插入修改后的文本', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '原始识别',
    })

    harness.voice.updateDraft('  修改后的命令  ')
    harness.voice.confirmDraft()

    expect(harness.onText).toHaveBeenCalledWith('修改后的命令', 's1')
    expect(harness.voice.draftVisible.value).toBe(false)
    harness.scope.stop()
  })

  it('草稿清空后确认不写入终端', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '原始识别',
    })

    harness.voice.updateDraft('   ')
    harness.voice.confirmDraft()

    expect(harness.onText).not.toHaveBeenCalled()
    expect(harness.voice.draftVisible.value).toBe(true)
    harness.scope.stop()
  })

  it('自动输入开启时成功识别立即回填且重复终态事件不重复写入', async () => {
    const harness = makeHarness({}, { autoInsert: () => true })
    await flush()
    await harness.voice.toggle()
    const completed = {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: ' 自动输入 ',
    }

    harness.emit(VOICE_STATE_EVENT, completed)
    harness.emit(VOICE_STATE_EVENT, completed)

    expect(harness.onText).toHaveBeenCalledTimes(1)
    expect(harness.onText).toHaveBeenCalledWith('自动输入', 's1')
    expect(harness.voice.draftVisible.value).toBe(false)
    harness.scope.stop()
  })

  it('自动输入开启时失败结果仍保留草稿等待用户处理', async () => {
    const harness = makeHarness({}, { autoInsert: () => true })
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'failed',
      sessionId: 's1',
      partialText: '已识别的话',
      code: 'voice-job-failed',
      message: 'upstream reset',
    })

    expect(harness.onText).not.toHaveBeenCalled()
    expect(harness.voice.draftVisible.value).toBe(true)
    expect(harness.voice.draft.value?.text).toBe('已识别的话')
    harness.scope.stop()
  })

  it('自动输入遇到终端输入冲突时不写入并保留可编辑草稿', async () => {
    let revision = 0
    const harness = makeHarness({}, { autoInsert: () => true, getDraftRevision: () => revision })
    await flush()
    await harness.voice.toggle()
    revision += 1
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '识别文本',
    })

    expect(harness.onText).not.toHaveBeenCalled()
    expect(harness.voice.draftConflict.value).toBe(true)
    expect(harness.voice.draftVisible.value).toBe(true)
    harness.scope.stop()
  })

  it('丢弃草稿不写入任何文本', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '不要了',
    })
    expect(harness.voice.draftVisible.value).toBe(true)

    harness.voice.discardDraft()
    expect(harness.voice.draftVisible.value).toBe(false)
    expect(harness.voice.draft.value).toBeNull()
    expect(harness.onText).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('静音完成不弹草稿，只给出未识别到语音', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '',
      noSpeech: true,
    })
    expect(harness.voice.phase.value).toBe('completed')
    expect(harness.voice.draftVisible.value).toBe(false)
    expect(harness.onNoSpeech).toHaveBeenCalledTimes(1)
    expect(harness.onText).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('失败事件把稳定错误码交给调用方，并保留可插入文本', async () => {
    const harness = makeHarness()
    await flush()

    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'failed',
      sessionId: 's1',
      partialText: '已识别的话',
      code: 'voice-job-failed',
      errorKind: 'network',
      message: 'upstream reset',
    })

    expect(harness.voice.phase.value).toBe('failed')
    expect(harness.onError).toHaveBeenCalledWith('voice-job-failed', 'upstream reset', 'network')
    expect(harness.voice.draftVisible.value).toBe(true)
    expect(harness.voice.draft.value?.text).toBe('已识别的话')
    expect(harness.voice.draft.value?.failed).toBe(true)
    harness.scope.stop()
  })

  it('停止只发一次命令，不等前端自建超时', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    await harness.voice.toggle()

    expect(harness.voice.phase.value).toBe('completed')
    expect(harness.voice.draftVisible.value).toBe(true)
    const stopCalls = harness.invocations.filter((item) => item.command === 'session.voice.stop')
    expect(stopCalls).toHaveLength(1)
    expect(harness.invocations.some((item) => item.command === 'session.voice.result')).toBe(false)
    harness.scope.stop()
  })

  it('业务失败信封按 code 上抛且状态回到 idle', async () => {
    const harness = makeHarness({
      'session.voice.start': () => ({
        ok: false,
        code: 'voice-service-not-ready',
        message: 'voice-service-not-ready: model not installed',
      }),
    })
    await flush()
    await harness.voice.toggle()

    expect(harness.voice.phase.value).toBe('idle')
    expect(harness.onError).toHaveBeenCalledWith(
      'voice-service-not-ready',
      'voice-service-not-ready: model not installed',
      null,
    )
    harness.scope.stop()
  })

  it('只接受属于本终端的会话视图', async () => {
    const harness = makeHarness()
    await flush()

    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'recording',
      sessionId: 'other-session',
      elapsedMs: 1_000,
      audioBytes: 32_000,
    })

    expect(harness.voice.phase.value).toBe('idle')
    harness.scope.stop()
  })

  it('卸载时仍在录音会请求取消并清理拉取定时器', async () => {
    vi.useFakeTimers()
    try {
      const harness = makeHarness()
      await flush()
      await harness.voice.toggle()
      expect(harness.voice.phase.value).toBe('recording')
      expect(vi.getTimerCount()).toBe(1)

      harness.scope.stop()
      await flush()
      expect(harness.invocations.some((item) => item.command === 'session.voice.cancel')).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('录音中按固定周期拉取实时文本且只更新展示', async () => {
    vi.useFakeTimers()
    try {
      const harness = makeHarness({
        'session.voice.preview': () => ({
          ok: true,
          phase: 'recording',
          sessionId: 's1',
          partialText: '今天天气不错',
          committedText: '今天天气',
          tentativeText: '不错',
          seq: 3,
          bytes: 6_400,
        }),
      })
      await flush()
      await harness.voice.toggle()
      await vi.advanceTimersByTimeAsync(PREVIEW_INTERVAL_MS)
      await flush()

      expect(harness.voice.partialText.value).toBe('今天天气不错')
      expect(harness.voice.committedText.value).toBe('今天天气')
      expect(harness.voice.tentativeText.value).toBe('不错')
      expect(harness.voice.draftVisible.value).toBe(false)
      expect(harness.invocations.some((item) => item.command === 'session.voice.stop')).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('丢弃 seq 回退的快照，实时文本不回退', async () => {
    vi.useFakeTimers()
    try {
      let seq = 3
      let text = '新文本'
      const harness = makeHarness({
        'session.voice.preview': () => ({
          ok: true,
          phase: 'recording',
          sessionId: 's1',
          partialText: text,
          committedText: '',
          tentativeText: text,
          seq,
          bytes: 6_400,
        }),
      })
      await flush()
      await harness.voice.toggle()
      await vi.advanceTimersByTimeAsync(PREVIEW_INTERVAL_MS)
      await flush()
      expect(harness.voice.partialText.value).toBe('新文本')

      seq = 2
      text = '旧文本'
      await vi.advanceTimersByTimeAsync(PREVIEW_INTERVAL_MS)
      await flush()
      expect(harness.voice.partialText.value).toBe('新文本')
      expect(harness.voice.tentativeText.value).toBe('新文本')
    } finally {
      vi.useRealTimers()
    }
  })

  it('事件晚于 preview 回复时也不回退版本', async () => {
    const harness = makeHarness()
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'recording',
      sessionId: 's1',
      partialText: '版本五',
      seq: 5,
    })
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'recording',
      sessionId: 's1',
      partialText: '版本四',
      seq: 4,
    })
    expect(harness.voice.partialText.value).toBe('版本五')
    harness.scope.stop()
  })

  it('失败且可重试时才发重试命令，重试不写草稿', async () => {
    const harness = makeHarness({
      'session.voice.retry': () => ({
        ok: true,
        phase: 'transcribing',
        sessionId: 's1',
        jobId: 'sp-retry',
      }),
    })
    await flush()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'failed',
      sessionId: 's1',
      partialText: '今天天气',
      retryable: true,
      replayAvailable: true,
      code: 'voice-job-failed',
      errorKind: 'network',
      message: 'upstream reset',
    })

    await harness.voice.retry()

    expect(harness.voice.phase.value).toBe('transcribing')
    expect(harness.invocations.some((item) => item.command === 'session.voice.retry')).toBe(true)
    expect(harness.onText).not.toHaveBeenCalled()
    harness.scope.stop()
  })

  it('不可重试时忽略重试动作', async () => {
    const harness = makeHarness()
    await flush()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'failed',
      sessionId: 's1',
      partialText: '今天天气',
      retryable: false,
      code: 'voice-job-failed',
      errorKind: 'network',
      message: 'upstream reset',
    })

    await harness.voice.retry()

    expect(harness.invocations.some((item) => item.command === 'session.voice.retry')).toBe(false)
    expect(harness.voice.phase.value).toBe('failed')
    harness.scope.stop()
  })

  it('录音期间手动编辑草稿后确认只提示冲突，不写入', async () => {
    let revision = 0
    const harness = makeHarness({}, { getDraftRevision: () => revision })
    await flush()
    await harness.voice.toggle()
    harness.emit(VOICE_STATE_EVENT, {
      ok: true,
      phase: 'completed',
      sessionId: 's1',
      text: '识别文本',
    })
    expect(harness.voice.draftVisible.value).toBe(true)

    revision += 1
    harness.voice.confirmDraft()

    expect(harness.onText).not.toHaveBeenCalled()
    expect(harness.voice.draftConflict.value).toBe(true)
    expect(harness.voice.draftVisible.value).toBe(true)

    harness.voice.discardDraft()
    expect(harness.voice.draftConflict.value).toBe(false)
    harness.scope.stop()
  })
})
