/**
 * 终端语音输入状态机（桌面）
 *
 * 录音在插件后端经 host-audio 完成，识别交给 `com.wasmnest.speech` 互调面；
 * 前端只负责「开始 / 停止 / 轮询 / 把文本交给调用方」与录音时长展示。
 *
 * 失败一律回调 `onError`（调用方决定 toast 文案），状态回到 idle——不把麦克风
 * 或任务留在半途。组件卸载时若仍在录音，会尝试取消并清理计时器。
 */

import { onScopeDispose, ref } from 'vue'
import type { Ref } from 'vue'
import { COMMANDS } from '@/commands'

/** 单次录音上限：3 MiB 采集环约 96 秒，前端 60 秒就停，留出调度余量 */
export const MAX_RECORDING_MS = 60_000

/** 本地识别异步任务轮询间隔 / 上限（远端同步通常直接返回终态） */
const RESULT_POLL_MS = 800
const RESULT_TIMEOUT_MS = 120_000

export type VoiceInputPhase = 'idle' | 'starting' | 'recording' | 'transcribing'

/** 语音服务任务视图（插件后端收敛后的字段） */
export interface VoiceJobView {
  ok?: boolean
  code?: string
  message?: string
  jobId?: string | null
  state?: string | null
  channel?: string | null
  text?: string | null
  error?: { kind?: string; message?: string } | null
}

/**
 * 语音命令的业务失败以 `{ok:false, code, message}` 成功信封返回（宿主会把
 * 命令 Err 的技术详情留在日志里，前端拿不到可操作原因）。这里统一抬成错误。
 */
function assertVoiceOk<T extends { ok?: boolean; code?: string; message?: string }>(result: T): T {
  if (result && result.ok === false) {
    const code = result.code || 'voice-failed'
    const message = result.message || code
    throw new Error(message.startsWith(code) ? message : `${code}: ${message}`)
  }
  return result
}

export interface VoiceInputEnv {
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
}

export interface VoiceInputOptions {
  env: VoiceInputEnv
  /** 识别成功后的最终文本（已 trim；空文本不会回调） */
  onText: (text: string) => void
  /** 失败原因（原始错误文本，调用方负责本地化） */
  onError: (message: string) => void
}

export interface VoiceInputController {
  phase: Ref<VoiceInputPhase>
  /** 录音已进行的整秒数（录音中每 250ms 刷新） */
  elapsedSeconds: Ref<number>
  toggle: () => Promise<void>
  cancel: () => Promise<void>
}

/** 命令失败可能抛出字符串 / Error / 宿主错误信封，统一提取可读文本 */
export function describeVoiceError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error && typeof error === 'object') {
    const message = (error as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
    try {
      return JSON.stringify(error)
    } catch {
      return String(error)
    }
  }
  return String(error)
}

function jobFailure(view: VoiceJobView): string | null {
  if (view.state === 'failed' || view.state === 'cancelled') {
    const message = view.error?.message
    return message ? `voice-job-${view.state}: ${message}` : `voice-job-${view.state}`
  }
  return null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export function useVoiceInput(options: VoiceInputOptions): VoiceInputController {
  const phase = ref<VoiceInputPhase>('idle')
  const elapsedSeconds = ref(0)

  let startedAt = 0
  let tickTimer: number | null = null
  let disposed = false
  let finishing: Promise<void> | null = null

  function stopTicker(): void {
    if (tickTimer !== null) {
      window.clearInterval(tickTimer)
      tickTimer = null
    }
  }

  function fail(error: unknown): void {
    phase.value = 'idle'
    elapsedSeconds.value = 0
    options.onError(describeVoiceError(error))
  }

  async function start(): Promise<void> {
    if (phase.value !== 'idle') return
    phase.value = 'starting'
    try {
      // 先探测语音服务：未配置 / 未启动时直接给出可操作提示，不白开麦克风
      assertVoiceOk(await options.env.appInvoke<VoiceJobView>(COMMANDS.SESSION_VOICE_PROBE))
      assertVoiceOk(await options.env.appInvoke<VoiceJobView>(COMMANDS.SESSION_VOICE_START))
      if (disposed) {
        await options.env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL).catch(() => undefined)
        return
      }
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
      fail(error)
    }
  }

  async function waitForText(job: VoiceJobView): Promise<string> {
    const immediateFailure = jobFailure(job)
    if (immediateFailure) throw new Error(immediateFailure)
    if (job.state === 'completed') return (job.text ?? '').trim()
    if (!job.jobId) throw new Error('voice-job-missing: job id missing')

    const deadline = Date.now() + RESULT_TIMEOUT_MS
    while (!disposed && Date.now() < deadline) {
      await sleep(RESULT_POLL_MS)
      if (disposed) break
      const view = assertVoiceOk(
        await options.env.appInvoke<VoiceJobView>(COMMANDS.SESSION_VOICE_RESULT, {
          jobId: job.jobId,
        }),
      )
      const failure = jobFailure(view)
      if (failure) throw new Error(failure)
      if (view.state === 'completed') return (view.text ?? '').trim()
    }
    throw new Error('voice-result-timeout: recognition timed out')
  }

  async function finish(): Promise<void> {
    if (phase.value !== 'recording' || finishing) return
    stopTicker()
    phase.value = 'transcribing'
    finishing = (async () => {
      try {
        const job = assertVoiceOk(
          await options.env.appInvoke<VoiceJobView>(COMMANDS.SESSION_VOICE_STOP),
        )
        const text = await waitForText(job)
        if (!text) throw new Error('voice-empty-result: no text recognized')
        if (!disposed) options.onText(text)
      } catch (error) {
        if (!disposed) fail(error)
      } finally {
        phase.value = 'idle'
        elapsedSeconds.value = 0
        finishing = null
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

  async function cancel(): Promise<void> {
    stopTicker()
    phase.value = 'idle'
    elapsedSeconds.value = 0
    try {
      await options.env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL)
    } catch {
      // 取消是尽力而为：后端没有在录时返回 false 也无需打扰用户
    }
  }

  onScopeDispose(() => {
    disposed = true
    stopTicker()
    if (phase.value === 'recording') {
      void options.env.appInvoke(COMMANDS.SESSION_VOICE_CANCEL).catch(() => undefined)
    }
  })

  return { phase, elapsedSeconds, toggle, cancel }
}