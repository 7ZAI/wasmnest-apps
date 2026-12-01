import { describe, expect, it } from 'vitest'
import { easeInOutCubic, scrollDuration } from '../utils/scroll'

describe('回到顶部滚动曲线', () => {
  it('前半程加速、后半程减速，端点固定', () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5)
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375)
    expect(easeInOutCubic(1)).toBe(1)
  })

  it('时长随距离增加但收在 320–560ms', () => {
    expect(scrollDuration(0)).toBe(320)
    expect(scrollDuration(900)).toBeGreaterThan(scrollDuration(200))
    expect(scrollDuration(100_000)).toBe(560)
  })
})
