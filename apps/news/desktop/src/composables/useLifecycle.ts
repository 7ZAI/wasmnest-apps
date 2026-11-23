/**
 * 挂载实例级失活令牌。
 *
 * 只在当前挂载实例内有效：关闭后重新打开会创建新 guard。失活只置位，不发起
 * 命令、不新增轮询、不重试；在飞结果由各 composable 在 await 后丢弃。
 */

export type DeactivateReason = 'unmount' | 'command-rejected'

export interface LifecycleGuard {
  /** 当前实例是否仍可写状态 / 发命令。 */
  isActive(): boolean
  /** 置为失活（幂等）。 */
  deactivate(reason: DeactivateReason): void
  /** await 之后的校验入口：失活则返回 false。 */
  assertActive(): boolean
}

export function createLifecycleGuard(): LifecycleGuard {
  let active = true
  return {
    isActive: () => active,
    deactivate() {
      active = false
    },
    assertActive: () => active,
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * 命令是否因插件已停用 / 通道令牌被回收而失败。
 *
 * 结构化判据（`host.internal` 且无业务 params）与宿主实测文案二者任一命中即认；
 * 带 params 的内部错误仍按普通失败处理。
 */
export function isDeactivatedRejection(error: unknown): boolean {
  if (isRecord(error) && error.code === 'host.internal' && !error.params) return true
  const text =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : JSON.stringify(error ?? '')
  return /is not running|channel token refused/i.test(text)
}
