/**
 * 运行提醒行为契约：桌面端系统通知
 *
 * 只断言外部可见行为：哪些状态触发、哪些被抑制、冷却去重、文案键与订阅回收。
 * 系统通知投递与 Tauri 权限 API 用替身，不触真实宿主。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(async () => true),
  requestPermission: vi.fn(async () => 'granted'),
  sendNotification: vi.fn(async () => undefined),
}))

import {
  NOTIFICATION_COOLDOWN_MS,
  createNotificationCooldown,
  runNotificationKind,
  startTaskNotifications,
  type TaskStatusEventPayload,
} from '../taskNotifications'

type Handler = (payload: TaskStatusEventPayload) => void

function makeContext() {
  const handlers = new Map<string, Handler>()
  const disposed: string[] = []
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
            disposed.push(event)
          },
        }
      },
    },
    i18n: { t },
  } as unknown as PluginContext
  return { context, handlers, disposed, t }
}

describe('状态判定', () => {
  it('only asking and completed trigger a reminder', () => {
    for (const status of ['idle', 'in_progress', 'retrying', 'interrupted', 'unknown']) {
      expect(runNotificationKind({ taskStatus: status })).toBeNull()
    }
    expect(runNotificationKind({ taskStatus: 'asking' })).toBe('waiting')
    expect(runNotificationKind({ taskStatus: 'completed' })).toBe('completed')
    expect(runNotificationKind({ task_status: 'asking' })).toBe('waiting')
    expect(runNotificationKind(undefined)).toBeNull()
  })
})

describe('冷却窗口', () => {
  it('suppresses repeated events inside the window and releases after it', () => {
    let now = 1_000
    const clock = { now: () => now }
    const cooldown = createNotificationCooldown(1_000, clock.now)

    expect(cooldown.allow('run-1:waiting')).toBe(true)
    cooldown.mark('run-1:waiting')
    expect(cooldown.allow('run-1:waiting')).toBe(false)
    now += 999
    expect(cooldown.allow('run-1:waiting')).toBe(false)
    now += 1
    expect(cooldown.allow('run-1:waiting')).toBe(true)
    expect(cooldown.allow('run-2:waiting')).toBe(true)
    expect(NOTIFICATION_COOLDOWN_MS).toBe(5_000)
  })

  it('clear resets every key on dispose', () => {
    const cooldown = createNotificationCooldown(5_000, () => 10)
    expect(cooldown.allow('run:completed')).toBe(true)
    cooldown.mark('run:completed')
    expect(cooldown.allow('run:completed')).toBe(false)
    cooldown.clear()
    expect(cooldown.allow('run:completed')).toBe(true)
  })
})

describe('订阅投递', () => {
  let now: number

  beforeEach(() => {
    now = 1_000
  })

  function start(background = true) {
    const ctx = makeContext()
    const send = vi.fn(async () => undefined)
    const disposable = startTaskNotifications(ctx.context, {
      isBackground: () => background,
      send,
      now: () => now,
    })
    return { ...ctx, send, disposable }
  }

  it('sends a notification with the right i18n keys and detail', async () => {
    const { handlers, send, t } = start()
    handlers.get('task:status-changed')?.({
      session_id: 'run-1',
      taskStatus: 'asking',
      taskReason: 'Need approval',
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0][0]).toBe('task.notification.waitingTitle')
    expect(send.mock.calls[0][1]).toBe('task.notification.waitingBody|Need approval')
    expect(t).toHaveBeenCalledWith('task.notification.waitingBody', { detail: 'Need approval' })
  })

  it('falls back to a generic detail when no reason is provided', async () => {
    const { handlers, send } = start()
    handlers.get('task:status-changed')?.({ session_id: 'run-2', taskStatus: 'completed' })
    await Promise.resolve()
    await Promise.resolve()

    expect(send.mock.calls[0][1]).toBe('task.notification.completedBody|task.notification.noDetail')
  })

  it('does not notify while the window is focused', async () => {
    const { handlers, send } = start(false)
    handlers.get('task:status-changed')?.({ session_id: 'run-3', taskStatus: 'asking' })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
  })

  it('dedupes repeated status of the same run but keeps different runs/kinds', async () => {
    const { handlers, send } = start()
    const emit = (payload: TaskStatusEventPayload) => handlers.get('task:status-changed')?.(payload)

    emit({ session_id: 'run-4', taskStatus: 'completed' })
    emit({ session_id: 'run-4', taskStatus: 'completed' })
    emit({ session_id: 'run-5', taskStatus: 'completed' })
    emit({ session_id: 'run-4', taskStatus: 'asking' })
    await Promise.resolve()
    await Promise.resolve()

    expect(send).toHaveBeenCalledTimes(3)
  })

  it('stops listening and clears the cooldown on dispose', async () => {
    const { handlers, send, disposable } = start()
    disposable.dispose()
    expect(handlers.size).toBe(0)
    handlers.get('task:status-changed')?.({ session_id: 'run-6', taskStatus: 'asking' })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
  })
})
