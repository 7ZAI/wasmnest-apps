/**
 * 运行提醒行为契约：移动端系统通知
 *
 * 信号来自宿主零解析透传的 `ws_plugin_event` 中的 `task:status-changed`。
 * 断言状态判定、设置门控、后台抑制、冷却去重与订阅回收；宿主通知 API 用替身，
 * 不触真实系统通知。
 */
import { describe, it, expect, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import {
  NOTIFICATION_COOLDOWN_MS,
  createNotificationCooldown,
  notificationDetail,
  runNotificationKind,
  startTaskNotifications,
  type MobileTaskStatusPayload,
  type TaskNotificationSettings,
} from '../taskNotifications'

type Handler = (payload: { event?: string; payload?: MobileTaskStatusPayload }) => void

const ALL_ON: TaskNotificationSettings = {
  notifyOnWaiting: true,
  notifyOnComplete: true,
  notifyInBackground: true,
}

function emitTask(handlers: Map<string, Handler>, payload: MobileTaskStatusPayload): void {
  handlers.get('ws_plugin_event')?.({ event: 'task:status-changed', payload })
}

function makeFixture(
  overrides: Partial<TaskNotificationSettings> = {},
  isBackground: () => boolean = () => true,
) {
  const handlers = new Map<string, Handler>()
  const settings: TaskNotificationSettings = { ...ALL_ON, ...overrides }
  const notify = vi.fn(async () => undefined)
  const t = vi.fn((key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${String(params.detail ?? '')}` : key,
  )
  const context = {
    events: {
      on(event: string, handler: Handler) {
        handlers.set(event, handler)
        return {
          dispose: () => {
            if (handlers.get(event) === handler) handlers.delete(event)
          },
        }
      },
    },
    notifications: { notify: vi.fn(async () => undefined) },
    i18n: { t },
    logger: { warn: vi.fn() },
  } as unknown as PluginContext

  const disposable = startTaskNotifications(context, {
    isBackground,
    settings: () => settings,
    notify,
    now: () => 1_000,
  })
  return { context, handlers, settings, notify, t, disposable }
}

describe('状态与正文判定', () => {
  it('maps only asking and completed to a reminder', () => {
    for (const status of ['idle', 'in_progress', 'retrying', 'interrupted', 'other']) {
      expect(runNotificationKind(status)).toBeNull()
    }
    expect(runNotificationKind('asking')).toBe('waiting')
    expect(runNotificationKind('completed')).toBe('completed')
    expect(runNotificationKind(undefined)).toBeNull()
  })

  it('prefers a question over the reason and truncates long text', () => {
    expect(notificationDetail({ task_reason: 'fallback' })).toBe('fallback')
    expect(
      notificationDetail({
        task_reason: 'fallback',
        task_questions: [{ header: 'Confirm', question: 'Deploy now?' }],
      }),
    ).toBe('Deploy now?')
    expect(notificationDetail({ task_questions: [{ header: 'Confirm' }] })).toBe('Confirm')
    expect(notificationDetail({ task_reason: 'x'.repeat(300) }).length).toBe(160)
    expect(notificationDetail(undefined)).toBe('')
  })
})

describe('冷却窗口', () => {
  it('keeps one reminder per run and kind inside the window', () => {
    let now = 10
    const cooldown = createNotificationCooldown(500, () => now)
    expect(cooldown.allow('r:waiting')).toBe(true)
    cooldown.mark('r:waiting')
    expect(cooldown.allow('r:waiting')).toBe(false)
    now += 500
    expect(cooldown.allow('r:waiting')).toBe(true)
    expect(NOTIFICATION_COOLDOWN_MS).toBe(5_000)
  })
})

describe('订阅投递', () => {
  it('sends waiting notification with question detail and i18n keys', async () => {
    const { handlers, notify, t } = makeFixture()
    emitTask(handlers, {
      session_id: 'run-1',
      task_status: 'asking',
      task_questions: [{ question: 'Approve the patch?' }],
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0]).toEqual([
      'notify.waitingTitle',
      'notify.waitingBody|Approve the patch?',
    ])
    expect(t).toHaveBeenCalledWith('notify.waitingBody', { detail: 'Approve the patch?' })
  })

  it('ignores non-task events and respects the waiting and completion settings independently', async () => {
    const waitingOff = makeFixture({ notifyOnWaiting: false })
    emitTask(waitingOff.handlers, { session_id: 'run-2', task_status: 'asking' })
    await Promise.resolve()
    expect(waitingOff.notify).not.toHaveBeenCalled()

    const completeOff = makeFixture({ notifyOnComplete: false })
    emitTask(completeOff.handlers, { session_id: 'run-2', task_status: 'completed' })
    await Promise.resolve()
    expect(completeOff.notify).not.toHaveBeenCalled()

    const other = makeFixture()
    other.handlers.get('ws_plugin_event')?.({ event: 'session:created', payload: {} })
    await Promise.resolve()
    expect(other.notify).not.toHaveBeenCalled()
  })

  it('suppresses notifications in the foreground and when background alerts are off', async () => {
    const foreground = makeFixture({}, () => false)
    emitTask(foreground.handlers, { session_id: 'run-3', task_status: 'completed' })
    await Promise.resolve()
    expect(foreground.notify).not.toHaveBeenCalled()

    const backgroundOff = makeFixture({ notifyInBackground: false })
    emitTask(backgroundOff.handlers, { session_id: 'run-3', task_status: 'completed' })
    await Promise.resolve()
    expect(backgroundOff.notify).not.toHaveBeenCalled()
  })

  it('dedupes repeated status and releases the listener on dispose', async () => {
    const { handlers, notify, disposable } = makeFixture()
    const emit = (payload: MobileTaskStatusPayload) => emitTask(handlers, payload)

    emit({ session_id: 'run-4', task_status: 'completed' })
    emit({ session_id: 'run-4', task_status: 'completed' })
    emit({ session_id: 'run-5', task_status: 'completed' })
    await Promise.resolve()
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)

    disposable.dispose()
    emit({ session_id: 'run-6', task_status: 'asking' })
    await Promise.resolve()
    expect(notify).toHaveBeenCalledTimes(2)
  })
})
