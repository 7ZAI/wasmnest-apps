import { describe, expect, it } from 'vitest'
import { createLifecycleGuard, isDeactivatedRejection } from '../composables/useLifecycle'

describe('lifecycle guard', () => {
  it('只对当前实例有效且幂等', () => {
    const guard = createLifecycleGuard()
    expect(guard.isActive()).toBe(true)
    expect(guard.assertActive()).toBe(true)

    guard.deactivate('unmount')
    expect(guard.isActive()).toBe(false)
    expect(guard.assertActive()).toBe(false)

    guard.deactivate('command-rejected')
    expect(guard.isActive()).toBe(false)

    const reopened = createLifecycleGuard()
    expect(reopened.isActive()).toBe(true)
  })
})

describe('isDeactivatedRejection', () => {
  it('识别通道令牌被拒的结构化信封', () => {
    expect(isDeactivatedRejection({ code: 'host.internal', request_id: 'r1' })).toBe(true)
  })

  it('识别宿主实测文案', () => {
    expect(isDeactivatedRejection(new Error('Plugin combo is not running'))).toBe(true)
    expect(isDeactivatedRejection('channel token refused')).toBe(true)
  })

  it('带业务 params 的内部错误与普通业务错误不判失活', () => {
    expect(
      isDeactivatedRejection({ code: 'host.internal', request_id: 'r1', params: { plugin: 'x' } }),
    ).toBe(false)
    expect(isDeactivatedRejection({ code: 'net.failed', request_id: 'r2' })).toBe(false)
    expect(isDeactivatedRejection(new Error('net.failed: connection reset'))).toBe(false)
  })
})
