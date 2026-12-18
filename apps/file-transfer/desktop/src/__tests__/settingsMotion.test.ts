/**
 * 设置面板侧滑守护：常驻合成层 + 逐帧写 transform，不挂 CSS 过渡 / 动画
 *
 * WebKitGTK 2.54 在合成器驱动的过渡 / 动画结束帧会回放第一帧（旧页闪一下），
 * 故面板滑入滑出必须由 utils/slideMotion 逐帧写内联 transform。
 */
import { describe, expect, it } from 'vitest'
import viewSource from '../components/FileTransferView.vue?raw'
import { cubicBezier, createSlideMotion } from '../utils/slideMotion'

describe('文件传输设置面板动效', () => {
  it('常驻合成层由脚本逐帧写 transform，不再用 Vue Transition 重插整层', () => {
    expect(viewSource).toContain("from '../utils/slideMotion'")
    expect(viewSource).toContain('createSlideMotion({')
    expect(viewSource).toContain('ref="settingsLayerRef"')
    expect(viewSource).not.toContain('<Transition name="ft-settings"')
  })

  it('动效禁用时直接落到目标进度', () => {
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

  it('缓动曲线首末到位且中途单调', () => {
    const ease = cubicBezier(0.4, 0, 0.2, 1)
    expect(ease(0)).toBe(0)
    expect(ease(1)).toBe(1)
    expect(ease(0.25)).toBeLessThan(ease(0.75))
  })
})
