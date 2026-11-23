import { describe, expect, it } from 'vitest'
import { createSwipeTracker } from '../composables/useSwipe'

describe('横向翻页手势判定', () => {
  it('左滑 / 右滑超过阈值给出方向', () => {
    const left = createSwipeTracker()
    left.start(200, 100)
    expect(left.move(120, 100)).toBe('horizontal')
    expect(left.end(110, 100)).toBe('left')

    const right = createSwipeTracker()
    right.start(100, 100)
    right.move(200, 102)
    expect(right.end(220, 102)).toBe('right')
  })

  it('纵向位移占优时锁定为 vertical，不产生翻页', () => {
    const tracker = createSwipeTracker()
    tracker.start(100, 100)
    expect(tracker.move(120, 260)).toBe('vertical')
    expect(tracker.end(130, 320)).toBeNull()
  })

  it('位移不足阈值或斜向偏纵向都不翻页', () => {
    const short = createSwipeTracker()
    short.start(100, 100)
    short.move(140, 100)
    expect(short.end(140, 100)).toBeNull()

    const diagonal = createSwipeTracker()
    diagonal.start(100, 100)
    expect(diagonal.move(180, 240)).toBe('vertical')
    expect(diagonal.end(260, 260)).toBeNull()
  })

  it('方向一旦锁定不被后续位移改判', () => {
    const tracker = createSwipeTracker()
    tracker.start(100, 100)
    tracker.move(120, 100)
    expect(tracker.axis).toBe('horizontal')
    // 锁定后即使纵向追平也不再改判
    expect(tracker.move(140, 400)).toBe('horizontal')
  })

  it('end 与 reset 都复位轴位，一次手势只触发一次', () => {
    const tracker = createSwipeTracker()
    tracker.start(100, 100)
    tracker.move(180, 100)
    expect(tracker.end(180, 100)).toBe('right')
    expect(tracker.axis).toBe('none')
    expect(tracker.end(180, 100)).toBeNull()

    tracker.start(100, 100)
    tracker.move(180, 100)
    tracker.reset()
    expect(tracker.axis).toBe('none')
    expect(tracker.end(180, 100)).toBeNull()
  })
})
