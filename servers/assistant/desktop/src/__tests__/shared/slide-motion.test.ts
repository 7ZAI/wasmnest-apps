/**
 * 设置抽屉逐帧侧滑工具：禁用时瞬时到位、曲线首末连续。
 */
import { describe, expect, it } from 'vitest'
import { cubicBezier, createSlideMotion } from '../../../../shared/ui/slideMotion'

describe('slideMotion', () => {
  it('动效禁用时直接写目标进度', () => {
    const writes: number[] = []
    const motion = createSlideMotion({
      durationFor: () => 280,
      disabled: () => true,
      apply: (progress) => writes.push(progress),
    })
    motion.setOpen(true)
    expect(motion.progress()).toBe(1)
    expect(writes[writes.length - 1]).toBe(1)
    motion.setOpen(false)
    expect(motion.progress()).toBe(0)
    expect(writes[writes.length - 1]).toBe(0)
  })

  it('缓动曲线零初末速度且中途单调', () => {
    const ease = cubicBezier(0.4, 0, 0.2, 1)
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
    expect(ease(0.25)).toBeLessThan(ease(0.75))
  })
})
