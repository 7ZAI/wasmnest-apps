/**
 * 运行提醒：任务完成 / 等待用户输入时投递系统通知
 *
 * 信号来自本插件 wasm 侧广播的 `task:status-changed`：`taskStatus` 的
 * `asking` 表示 agent 正在等待用户确认或回答问题，`completed` 表示这一轮任务
 * 已结束。`in_progress` / `retrying` / `idle` / `interrupted` 都不弹通知。
 *
 * 投递约束：
 * - 窗口在前台（可见且有焦点）时不打扰，用户本来就在看终端；
 * - 同一运行的同类事件在冷却窗口内只弹一次，避免 hook 重放造成刷屏；
 * - 通知是旁路，权限申请或投递失败只记日志，不影响任务状态链路。
 */

import type { Disposable, PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification'
import { logger } from './utils/frontendLogger'

/** 需要提醒的运行状态 */
export type RunNotificationKind = 'waiting' | 'completed'

/** `task:status-changed` 的桌面载荷（兼容 camelCase / snake_case 两种键） */
export interface TaskStatusEventPayload {
  session_id?: string
  sessionId?: string
  taskStatus?: string
  task_status?: string
  taskReason?: string
  task_reason?: string
}

/** 同一运行同类事件的默认冷却窗口（毫秒） */
export const NOTIFICATION_COOLDOWN_MS = 5_000

/** 通知正文里原因文本的最大长度（避免把整段工具输出塞进系统通知） */
const MAX_DETAIL_CHARS = 160

/** 判定一条状态广播是否需要提醒 */
export function runNotificationKind(
  payload: TaskStatusEventPayload | null | undefined,
): RunNotificationKind | null {
  const status = payload?.taskStatus ?? payload?.task_status ?? ''
  if (status === 'asking') return 'waiting'
  if (status === 'completed') return 'completed'
  return null
}

/**
 * 冷却窗口（可注入时钟便于测试）。
 *
 * `allow` 只读、命中后由调用方 `mark` 占位；`clear` 在订阅释放时复位。
 */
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

/** 窗口是否处于后台：最小化 / 被其它应用盖住时不打扰 */
function defaultIsBackground(): boolean {
  if (typeof document === 'undefined') return true
  return document.hidden || !document.hasFocus()
}

/** 默认投递面：权限申请由订阅入口统一处理，这里只投递 */
async function defaultSendNotification(title: string, body: string): Promise<void> {
  await sendNotification({ title, body })
}

export interface TaskNotificationDeps {
  /** 覆盖后台判定（测试 / 特殊窗口形态） */
  isBackground?: () => boolean
  /** 覆盖投递面（测试） */
  send?: (title: string, body: string) => Promise<void>
  /** 覆盖时钟（测试） */
  now?: () => number
  /** 覆盖冷却窗口（测试） */
  cooldownMs?: number
}

/**
 * 在应用挂载期常驻订阅运行提醒；返回 dispose 句柄。
 *
 * 订阅挂在入口而不是终端组件：工作台与独立终端窗口共用同一套事件，挂在组件上
 * 会随窗口数量重复弹通知。
 */
export function startTaskNotifications(
  context: PluginContext,
  deps: TaskNotificationDeps = {},
): Disposable {
  const isBackground = deps.isBackground ?? defaultIsBackground
  const send = deps.send ?? defaultSendNotification
  const cooldown = createNotificationCooldown(deps.cooldownMs, deps.now)
  let permissionChecked = false

  // 注入 send 时不走默认权限申请（测试替身不应被 Tauri API 污染）
  const dispatch = deps.send
    ? send
    : async (title: string, body: string) => {
        if (!permissionChecked) {
          permissionChecked = true
          if (!(await isPermissionGranted())) await requestPermission()
        }
        await send(title, body)
      }

  const subscription = context.events.on(
    'task:status-changed',
    (payload: TaskStatusEventPayload) => {
      const kind = runNotificationKind(payload)
      if (!kind || !isBackground()) return

      const sessionId = payload?.session_id || payload?.sessionId || 'unknown'
      const key = `${sessionId}:${kind}`
      if (!cooldown.allow(key)) return
      cooldown.mark(key)

      const reason = (payload?.taskReason ?? payload?.task_reason ?? '')
        .trim()
        .slice(0, MAX_DETAIL_CHARS)
      const detail = reason || context.i18n.t('task.notification.noDetail')
      const title = context.i18n.t(
        kind === 'waiting' ? 'task.notification.waitingTitle' : 'task.notification.completedTitle',
      )
      const body = context.i18n.t(
        kind === 'waiting' ? 'task.notification.waitingBody' : 'task.notification.completedBody',
        { detail },
      )
      void dispatch(title, body).catch((e: unknown) => {
        logger.warn('[TaskNotifications] delivery failed:', e)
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
