import { describe, expect, it, vi } from 'vitest'
import { registerAppBack, requestAppBack } from '../backRequest'

/**
 * 应用内返回分发契约（平台返回键的应用侧落点）
 *
 * 锁四件事：没有处理器时不消费（平台兜底）、后注册优先（深层视图先拿到返回）、
 * 注销后不再参与（组件卸载不残留）、单个处理器抛错不拖垮整个返回。
 */
describe('应用内返回分发', () => {
  it('没有处理器 / 全部未消费 → false（平台兜底回平台主页面）', () => {
    expect(requestAppBack()).toBe(false)

    const off = registerAppBack(() => false)
    expect(requestAppBack()).toBe(false)
    off()
    expect(requestAppBack()).toBe(false)
  })

  it('后注册者优先：深层视图先于根组件拿到返回', () => {
    const order: string[] = []
    const offRoot = registerAppBack(() => {
      order.push('root')
      return false
    })
    const offDeep = registerAppBack(() => {
      order.push('deep')
      return true
    })

    expect(requestAppBack()).toBe(true)
    expect(order, '深层消费后根组件不再收到').toEqual(['deep'])

    offDeep()
    expect(requestAppBack(), '深层注销后根组件仍可兜底').toBe(false)
    expect(order).toEqual(['deep', 'root'])

    offRoot()
  })

  it('注销后不再参与（组件卸载不残留旧处理器）', () => {
    const handler = vi.fn(() => true)
    const off = registerAppBack(handler)
    off()

    expect(requestAppBack()).toBe(false)
    expect(handler).not.toHaveBeenCalled()
  })

  it('单个处理器抛错不影响其余处理器', () => {
    const offThrow = registerAppBack(() => {
      throw new Error('boom')
    })
    const offOk = registerAppBack(() => true)

    expect(requestAppBack()).toBe(true)

    offOk()
    offThrow()
  })
})
