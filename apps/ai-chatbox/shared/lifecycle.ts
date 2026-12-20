/**
 * 挂载实例级失活令牌：dispose 后异步回来结果不再写状态。
 */
export type DeactivateReason = "unmount" | "command-rejected";

export interface LifecycleGuard {
  isActive(): boolean;
  deactivate(reason: DeactivateReason): void;
  assertActive(): boolean;
}

export function createLifecycleGuard(): LifecycleGuard {
  let active = true;
  return {
    isActive: () => active,
    deactivate() {
      active = false;
    },
    assertActive: () => active,
  };
}
