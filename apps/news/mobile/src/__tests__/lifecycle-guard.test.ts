import { describe, expect, it } from 'vitest'
import { createLifecycleGuard, isDeactivatedRejection } from '../composables/useLifecycle'

describe('mobile lifecycle guard', () => {
  it('只对当前实例有效且幂等', () => {
    const guard = createLifecycleGuard()
    expect(guard.isActive()).toBe(true)
    guard.deactivate('unmount')
    expect(guard.assertActive()).toBe(false)
    guard.deactivate('command-rejected')
    expect(guard.isActive()).toBe(false)
    expect(createLifecycleGuard().isActive()).toBe(true)
  })
})

describe('mobile isDeactivatedRejection', () => {
  it('识别通道令牌被拒与宿主文案', () => {
    expect(isDeactivatedRejection({ code: 'host.internal', request_id: 'r1' })).toBe(true)
    expect(isDeactivatedRejection(new Error('Plugin is not running'))).toBe(true)
    expect(isDeactivatedRejection('channel token refused')).toBe(true)
  })

  it('普通业务错误不判失活', () => {
    expect(
      isDeactivatedRejection({ code: 'host.internal', request_id: 'r1', params: { plugin: 'x' } }),
    ).toBe(false)
    expect(isDeactivatedRejection({ code: 'net.failed', request_id: 'r2' })).toBe(false)
  })
})
