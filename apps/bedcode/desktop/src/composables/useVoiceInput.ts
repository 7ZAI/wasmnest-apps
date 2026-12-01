/**
 * 终端语音输入前端适配（桌面）
 *
 * 采集、录音上限、实时文本与终态判定都在插件与语音服务的流式链路；本模块只发
 * 用户动作命令、按 100ms 周期拉取实时文本、订阅后端状态事件，并把识别结果放进
 * 可编辑草稿。自动输入关闭时只有用户点「插入」后才交给父组件写入终端输入行；
 * 自动输入开启时成功识别结果直接回填，任何路径都不自动回车或发送。
 */

import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import { COMMANDS } from '@/commands'

/** 后端状态事件名；载荷与 `session.voice.status` 同构。 */
export const VOICE_STATE_EVENT = 'voice:state'

/** 实时文本拉取周期：首字可见目标 ≤ 800 ms。 */
export const PREVIEW_INTERVAL_MS = 100

export type VoiceInputPhase =
  'idle' | 'starting' | 'recording' | 'transcribing' | 'completed' | 'failed' | 'cancelled'

/** 插件后端给出的会话视图（字段弱契约：缺字段按未知阶段处理）。 */
export interface VoiceView {
  ok?: boolean
  phase?: string | null
  sessionId?: string | null
  speechSessionId?: string | null
  elapsedMs?: number
  audioBytes?: number
  startedAtMs?: number | null
  jobId?: string | null
  channel?: string | null
  text?: string | null
  partialText?: string | null
  committedText?: string | null
  tentativeText?: string | null
  seq?: number
  retryable?: boolean
  replayAvailable?: boolean
  noSpeech?: boolean
  code?: string | null
  errorKind?: string | null
  message?: string | null
}

/** 待确认的语音草稿（浮层展示，不写入执行面）。 */
export interface VoiceDraft {
  /** 待插入文本（已 trim） */
  text: string
  /** 已定稿段（最终文本通常为整段） */
  committed: string
  /** 未定稿尾串（失败时可能为空） */
  tentative: string
  /** 识别失败但保留了已识别文本 */
  failed: boolean
  /** 服务错误分类（auth-failed / network / …） */
  errorKind: string | null
}

export interface VoiceEventSource {
  on(event: string, handler: (payload: unknown) => void): { dispose(): void }
}

export interface VoiceInputEnv {
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
}

export interface VoiceInputOptions {
  env: VoiceInputEnv
  /** 当前终端会话；后端按它回填录音所属会话 */
  sessionId?: string
  /** 读取终端输入修订计数；用于检测录音期间用户是否手动编辑过草稿 */
  getDraftRevision?: () => number
  /** 插件事件面（内存总线 + Tauri listen 桥） */
  events?: VoiceEventSource
  /** 用户在草稿浮层确认「插入」后的最终文本（已 trim；空文本不会回调） */
  onText: (text: string, sessionId: string) => void
  /** 成功识别后是否直接回填；读取模块级设置，避免每个终端实例各持一份 */
  autoInsert?: () => boolean
  /** 稳定错误码 + 后端技术明细（调用方负责本地化） */
  onError: (code: string, message: string, errorKind?: string | null) => void
  /** 正常收尾但没有识别到语音 */
  onNoSpeech?: () => void
}

export interface VoiceInputController {
  phase: Ref<VoiceInputPhase>
  /** 后端视图里的已录秒数（1 Hz 事件驱动，不做本地业务计时） */
  elapsedSeconds: Ref<number>
  audioBytes: Ref<number>
  view: Ref<VoiceView | null>
  /** 录音中的整段实时文本（已定稿 + 未定稿） */
  partialText: Ref<string>
  committedText: Ref<string>
  tentativeText: Ref<string>
  /** 待确认草稿；null 表示没有可插入的文本 */
  draft: Ref<VoiceDraft | null>
  draftVisible: Ref<boolean>
  /** 用户已手动编辑过草稿：需提示其手动处理，不自动写入 */
  draftConflict: Ref<boolean>
  toggle: () => Promise<void>
  stop: () => Promise<void>
  cancel: () => Promise<void>
  refresh: () => Promise<void>
  retry: () => Promise<void>
  updateDraft: (text: string) => void
  confirmDraft: () => void
  discardDraft: () => void
}

const TERMINAL_PHASES: ReadonlySet<VoiceInputPhase> = new Set(['completed', 'failed', 'cancelled'])

export class VoiceCommandError extends Error {
  code: string
  kind: string | null

  constructor(code: string, message: string, kind: string | null = null) {
    super(message)
    this.name = 'VoiceCommandError'
    this.code = code
    this.kind = kind
  }
}

function normalizePhase(value: unknown): VoiceInputPhase | null {
  if (typeof value !== 'string') return null
  if (
    value === 'idle' ||
    value === 'starting' ||
    value === 'recording' ||
    value === 'transcribing' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'cancelled'
  ) {
    return value
  }
  return 'idle'
}

export function asVoiceView(value: unknown): VoiceView | null {
  if (!value || typeof value !== 'object') return null
  const view = value as VoiceView
  const phase = normalizePhase(view.phase)
  if (!phase) return null
  return { ...view, phase }
}

function failureOf(error: unknown): VoiceCommandError {
  if (error instanceof VoiceCommandError) return error
  if (error instanceof Error) {
    const text = error.message || 'voice-failed'
    const separator = text.indexOf(':')
    const head = separator > 0 ? text.slice(0, separator).trim() : text
    if (head.startsWith('voice-')) {
      return new VoiceCommandError(head, text)
    }
    return new VoiceCommandError('voice-failed', text)
  }
  if (typeof error === 'string') {
    const separator = error.indexOf(':')
    const head = separator > 0 ? error.slice(0, separator).trim() : error
    return new VoiceCommandError(head.startsWith('voice-') ? head : 'voice-failed', error)
  }
  return new VoiceCommandError('voice-failed', String(error))
}

function assertVoiceOk<T extends { ok?: boolean; code?: string | null; message?: string | null }>(
  result: T,
): T {
  if (result && result.ok === false) {
    const code = result.code || 'voice-failed'
    throw new VoiceCommandError(code, result.message || code)
  }
  return result
}

function trimmed(value: string | null | undefined): string {
  return (value ?? '').trim()
}

export function useVoiceInput(options: VoiceInputOptions): VoiceInputController {
  const phase = ref<VoiceInputPhase>('idle')
  const elapsedSeconds = ref(0)
  const audioBytes = ref(0)
  const view = ref<VoiceView | null>(null)
  const partialText = ref('')
  const committedText = ref('')
  const tentativeText = ref('')
  const draft = ref<VoiceDraft | null>(null)
  const draftVisible = ref(false)
  const draftConflict = ref(false)

  let disposed = false
  let emittedErrorKey = ''
  let draftKey = ''
  let previewTimer: number | null = null
  let previewPending = false
  let lastSeq = 0
  let seqSessionId = ''
  let revisionBase = 0

  function owns(next: VoiceView): boolean {
    if (!options.sessionId || !next.sessionId) return true
    return next.sessionId === options.sessionId
  }

  function clearPreviewTimer(): void {
    if (previewTimer !== null) {
      window.clearInterval(previewTimer)
      previewTimer = null
    }
  }

  function openDraft(next: VoiceView, failed: boolean): void {
    const text = trimmed(next.text) || trimmed(next.partialText) || trimmed(committedText.value)
    if (!text) {
      if (!failed) options.onNoSpeech?.()
      return
    }
    draftConflict.value = false
    const key = `${next.sessionId ?? ''}|${next.seq ?? 0}|${text}|${failed}`
    if (key === draftKey) return
    draftKey = key
    committedText.value = trimmed(next.committedText) || (failed ? '' : text)
    tentativeText.value = trimmed(next.tentativeText)
    draft.value = {
      text,
      committed: committedText.value,
      tentative: tentativeText.value,
      failed,
      errorKind: next.errorKind ?? null,
    }
    draftVisible.value = true
    if (!failed && options.autoInsert?.()) confirmDraft()
  }

  function apply(next: VoiceView): void {
    if (!owns(next)) return
    const nextPhase = normalizePhase(next.phase)
    if (!nextPhase) return

    const sessionKey = next.sessionId ?? ''
    if (sessionKey !== seqSessionId) {
      seqSessionId = sessionKey
      lastSeq = 0
    }
    const seq = next.seq
    const seqExempt =
      nextPhase === 'idle' ||
      nextPhase === 'completed' ||
      nextPhase === 'failed' ||
      nextPhase === 'cancelled'
    if (!seqExempt && seq !== undefined && seq < lastSeq) return
    if (seq !== undefined) lastSeq = Math.max(lastSeq, seq)

    const previousPhase = phase.value
    view.value = next
    phase.value = nextPhase
    elapsedSeconds.value = Math.max(0, Math.floor((next.elapsedMs ?? 0) / 1000))
    audioBytes.value = Math.max(0, next.audioBytes ?? 0)

    if (next.partialText !== undefined) partialText.value = next.partialText ?? ''
    if (next.committedText !== undefined) committedText.value = next.committedText ?? ''
    if (next.tentativeText !== undefined) tentativeText.value = next.tentativeText ?? ''

    if (nextPhase === 'completed') {
      clearPreviewTimer()
      openDraft(next, false)
      return
    }

    if (nextPhase === 'failed') {
      clearPreviewTimer()
      const code = next.code || 'voice-failed'
      const message = next.message || code
      const key = `${next.sessionId ?? ''}|${code}|${message}`
      if (key !== emittedErrorKey) {
        emittedErrorKey = key
        options.onError(code, message, next.errorKind ?? null)
      }
      openDraft(next, true)
      return
    }

    if (nextPhase === 'cancelled' || nextPhase === 'idle') {
      if (previousPhase !== 'idle') {
        clearPreviewTimer()
        draft.value = null
        draftVisible.value = false
        partialText.value = ''
        committedText.value = ''
        tentativeText.value = ''
      }
    }
  }

  function fail(error: unknown): void {
    const failure = failureOf(error)
    clearPreviewTimer()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    audioBytes.value = 0
    options.onError(failure.code, failure.message, failure.kind)
  }

  async function preview(): Promise<void> {
    if (previewPending || phase.value !== 'recording') return
    previewPending = true
    try {
      const result = assertVoiceOk(
        await options.env.appInvoke<VoiceView>(COMMANDS.SESSION_VOICE_PREVIEW),
      )
      if (disposed) return
      apply(result)
    } catch {
      if (disposed) return
      clearPreviewTimer()
      await refresh()
    } finally {
      previewPending = false
    }
  }

  function startPreviewTimer(): void {
    clearPreviewTimer()
    previewTimer = window.setInterval(() => {
      void preview()
    }, PREVIEW_INTERVAL_MS)
  }

  async function start(): Promise<void> {
    if (phase.value !== 'idle' && !TERMINAL_PHASES.has(phase.value)) return
    phase.value = 'starting'
    draft.value = null
    draftVisible.value = false
    draftKey = ''
    lastSeq = 0
    seqSessionId = options.sessionId ?? ''
    revisionBase = options.getDraftRevision?.() ?? 0
    draftConflict.value = false
    partialText.value = ''
    committedText.value = ''
    tentativeText.value = ''
    try {
      const args = options.sessionId ? { sessionId: options.sessionId } : {}
      const result = assertVoiceOk(
        await options.env.appInvoke<VoiceView>(COMMANDS.SESSION_VOICE_START, args),
      )
      apply(result)
      if (view.value?.phase === 'recording') startPreviewTimer()
    } catch (error) {
      if (!disposed) fail(error)
    }
  }

  async function retry(): Promise<void> {
    if (phase.value !== 'failed' || view.value?.retryable !== true) return
    draft.value = null
    draftVisible.value = false
    draftKey = ''
    try {
      const result = assertVoiceOk(
        await options.env.appInvoke<VoiceView>(COMMANDS.SESSION_VOICE_RETRY),
      )
      if (disposed) return
      apply(result)
    } catch (error) {
      if (disposed) return
      const failure = failureOf(error)
      options.onError(failure.code, failure.message, failure.kind)
    }
  }

  async function stop(): Promise<void> {
    if (phase.value !== 'recording') return
    clearPreviewTimer()
    phase.value = 'transcribing'
    try {
      const result = assertVoiceOk(
        await options.env.appInvoke<VoiceView>(COMMANDS.SESSION_VOICE_STOP),
      )
      apply(result)
    } catch (error) {
      if (!disposed) fail(error)
    }
  }

  async function toggle(): Promise<void> {
    if (phase.value === 'recording') {
      await stop()
      return
    }
    if (phase.value === 'idle' || TERMINAL_PHASES.has(phase.value)) {
      await start()
    }
  }

  async function cancel(): Promise<void> {
    clearPreviewTimer()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    audioBytes.value = 0
    partialText.value = ''
    committedText.value = ''
    tentativeText.value = ''
    draft.value = null
    draftVisible.value = false
    try {
      await options.env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL)
    } catch {
      // 取消是清理路径：后端没有在录时无需打扰用户
    }
  }

  async function refresh(): Promise<void> {
    if (phase.value !== 'idle' && phase.value !== 'recording') return
    try {
      const result = assertVoiceOk(
        await options.env.appInvoke<VoiceView>(COMMANDS.SESSION_VOICE_STATUS),
      )
      const next = asVoiceView(result)
      if (!next) return
      if (phase.value === 'idle' || next.phase === 'failed') apply(next)
    } catch {
      // 挂载对齐失败不改变可用性；下一次用户动作会重新取权威状态
    }
  }

  function updateDraft(text: string): void {
    if (draft.value) draft.value = { ...draft.value, text }
  }

  function confirmDraft(): void {
    const pending = draft.value
    if (!pending) return
    const text = trimmed(pending.text)
    if (!text) return
    const revision = options.getDraftRevision?.()
    if (revision !== undefined && revision !== revisionBase) {
      draftConflict.value = true
      return
    }
    const owner = view.value?.sessionId ?? options.sessionId ?? ''
    draftVisible.value = false
    draft.value = null
    options.onText(text, owner)
  }

  function discardDraft(): void {
    draftVisible.value = false
    draft.value = null
    draftConflict.value = false
  }

  const subscription = options.events?.on(VOICE_STATE_EVENT, (payload) => {
    const next = asVoiceView(payload)
    if (next) apply(next)
  })
  void refresh()

  onScopeDispose(() => {
    disposed = true
    clearPreviewTimer()
    subscription?.dispose()
    if (phase.value === 'recording' || phase.value === 'starting') {
      void options.env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL).catch(() => undefined)
    }
  })

  return {
    phase,
    elapsedSeconds,
    audioBytes,
    view,
    partialText,
    committedText,
    tentativeText,
    draft,
    draftVisible,
    draftConflict,
    toggle,
    stop,
    cancel,
    refresh,
    retry,
    updateDraft,
    confirmDraft,
    discardDraft,
  }
}
