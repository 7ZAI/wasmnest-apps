/**
 * 运行提醒：桌面端同步过来的任务状态在移动端弹系统通知
 *
 * 信号来自宿主零解析透传的 `ws_plugin_event` 中的 `task:status-changed`
 * （桌面 wasm 广播的原始事件名与载荷由本应用消费）：
 * `asking` = agent 等待用户确认 / 回答问题，`completed` = 这一轮任务结束。
 * 其余状态不弹通知。
 *
 * 移动端默认只在后台通知；用户可在设置里分别关闭「等待输入」与「任务完成」
 * 两类提醒。通知投递失败只记日志，不影响任务页刷新。
 */

import type { Disposable, PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { useAppSettings } from '../settings/useAppSettings'

/** 需要提醒的运行状态 */
export type RunNotificationKind = 'waiting' | 'completed'

/** 移动端收到的任务状态广播载荷 */
export interface MobileTaskStatusPayload {
  session_id?: string
  task_status?: string
  task_reason?: string
  task_questions?: Array<{ header?: string; question?: string }>
}

/** 同一运行同类事件的默认冷却窗口（毫秒） */
export const NOTIFICATION_COOLDOWN_MS = 5_000

/** 通知正文里原因 / 问题的最大长度 */
const MAX_DETAIL_CHARS = 160

/** 判定一条状态广播是否需要提醒 */
export function runNotificationKind(status: string | null | undefined): RunNotificationKind | null {
  if (status === 'asking') return 'waiting'
  if (status === 'completed') return 'completed'
  return null
}

/** 取通知正文的补充信息：优先第一个提问，其次状态原因 */
export function notificationDetail(payload: MobileTaskStatusPayload | null | undefined): string {
  const first = payload?.task_questions?.[0]
  const question = first?.question?.trim() || first?.header?.trim() || ''
  const reason = payload?.task_reason?.trim() || ''
  return (question || reason).slice(0, MAX_DETAIL_CHARS)
}

/** 冷却窗口（可注入时钟便于测试）：`allow` 只读，`mark` 在投递前占位 */
export function createNotificationCooldown(
  windowMs = NOTIFICATION_COOLDOWN_MS,
  now: () => number = Date.now,
) {
  const lastSent = new Map<string, number>()

  return {
    allow(key: string): boolean {
      const previous = lastSent.get(key)
      return previous === undefined || now() - previous >= windowMs
    },
    mark(key: string): void {
      lastSent.set(key, now())
    },
    clear(): void {
      lastSent.clear()
    },
  }
}

/** 通知相关的业务设置（默认使用设置域的共享状态） */
export interface TaskNotificationSettings {
  notifyOnWaiting: boolean | number | string
  notifyOnComplete: boolean | number | string
  notifyInBackground: boolean | number | string
}

function enabled(value: boolean | number | string | undefined): boolean {
  return value === true || value === 'true' || value === 1 || value === '1'
}

export interface TaskNotificationDeps {
  /** 覆盖前后台判定（测试） */
  isBackground?: () => boolean
  /** 覆盖设置读取（测试） */
  settings?: () => TaskNotificationSettings
  /** 覆盖通知投递（测试） */
  notify?: (title: string, body: string) => Promise<void>
  /** 覆盖时钟（测试） */
  now?: () => number
  /** 覆盖冷却窗口（测试） */
  cooldownMs?: number
}

/**
 * 在任务域激活期常驻订阅运行提醒；返回 dispose 句柄。
 *
 * 订阅在插件入口建立而不是终端页面 onMounted：移动端切到任务页 / 设置页时
 * 终端组件已卸载，但后台运行的状态广播仍应能提醒用户。
 */
export function startTaskNotifications(
  context: PluginContext,
  deps: TaskNotificationDeps = {},
): Disposable {
  const isBackground = deps.isBackground ?? (() => document.visibilityState === 'hidden')
  const injectedSettings = deps.settings
  const settings =
    injectedSettings ??
    (() => {
      const values = useAppSettings(context).values
      return {
        notifyOnWaiting: values.notifyOnWaiting,
        notifyOnComplete: values.notifyOnComplete,
        notifyInBackground: values.notifyInBackground,
      }
    })
  const notify =
    deps.notify ?? ((title: string, body: string) => context.notifications.notify(title, body))
  const cooldown = createNotificationCooldown(deps.cooldownMs, deps.now)

  // 设置是异步加载的：首次事件可能早于 KV 回读，默认值（全开）即此处的共享状态初值
  if (!injectedSettings) void useAppSettings(context).load()

  const subscription = context.events.on(
    'ws_plugin_event',
    (envelope: { event?: string; payload?: MobileTaskStatusPayload }) => {
      if (envelope?.event !== 'task:status-changed') return
      const payload = envelope.payload
      const kind = runNotificationKind(payload?.task_status)
      if (!kind || !isBackground()) return

      const current = settings()
      if (!enabled(current.notifyInBackground)) return
      if (kind === 'waiting' && !enabled(current.notifyOnWaiting)) return
      if (kind === 'completed' && !enabled(current.notifyOnComplete)) return

      const sessionId = payload?.session_id || 'unknown'
      const key = `${sessionId}:${kind}`
      if (!cooldown.allow(key)) return
      cooldown.mark(key)

      const detail = notificationDetail(payload) || context.i18n.t('notify.noDetail')
      const title = context.i18n.t(
        kind === 'waiting' ? 'notify.waitingTitle' : 'notify.completedTitle',
      )
      const body = context.i18n.t(
        kind === 'waiting' ? 'notify.waitingBody' : 'notify.completedBody',
        { detail },
      )
      void notify(title, body).catch((e: unknown) => {
        context.logger.warn(`[TaskNotifications] delivery failed: ${String(e)}`)
      })
    },
  )

  return {
    dispose() {
      subscription.dispose()
      cooldown.clear()
    },
  }
}
