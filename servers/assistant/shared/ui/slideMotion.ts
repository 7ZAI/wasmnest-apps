/**
 * 设置抽屉侧滑动效 —— 逐帧写内联 transform，不挂 CSS transition / keyframes / WAAPI
 *
 * WebKitGTK 2.54 在合成器驱动的动画（CSS transition / @keyframes / WAAPI）结束那帧
 * 会把图层回放成动画第一帧：打开结束时抽屉瞬移回右侧画外（旧页面闪一下），
 * 关闭结束时抽屉瞬移回就位态（设置页在返回后的页面上闪一下）。逐帧写 transform
 * 没有「动画结束」回放，也就没有这一帧。
 *
 * 逐帧从当前进度续接：中途反向关闭 / 打开不跳变，位置保持连续；时长按剩余
 * 距离等比缩放，打断后的速度量级保持一致。动效被关闭时直接落到终态。
 */

export interface SlideMotionOptions {
  /** 目标状态对应时长（ms）：入/出可不同 */
  durationFor: (open: boolean) => number
  /** 是否禁用动效（系统减少动态 / 宿主总开关 / 应用动效开关） */
  disabled: () => boolean
  /** 写入当前进度：0 = 关闭（移出视口右侧），1 = 打开（就位） */
  apply: (progress: number) => void
  easing?: (x: number) => number
}

export interface SlideMotion {
  /** 切到目标状态；在途时从当前进度续接 */
  setOpen: (open: boolean) => void
  /** 停在当前画面（取消在途帧与兜底定时器） */
  stop: () => void
  /** 当前进度（0=关闭，1=打开） */
  progress: () => number
  /** 是否有在途帧 */
  animating: () => boolean
}

/** `cubic-bezier(x1, y1, x2, y2)` 的 y(x)：牛顿迭代，失败退二分 */
export function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): (x: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sx = (t: number): number => ((ax * t + bx) * t + cx) * t
  const sy = (t: number): number => ((ay * t + by) * t + cy) * t
  const dx = (t: number): number => (3 * ax * t + 2 * bx) * t + cx
  return (x: number): number => {
    if (!(x > 0)) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x
      if (Math.abs(err) < 1e-5) return sy(t)
      const d = dx(t)
      if (Math.abs(d) < 1e-6) break
      t -= err / d
    }
    let lo = 0
    let hi = 1
    t = x
    for (let i = 0; i < 24; i++) {
      const v = sx(t)
      if (Math.abs(v - x) < 1e-5) break
      if (v < x) lo = t
      else hi = t
      t = (lo + hi) / 2
    }
    return sy(t)
  }
}

/** 动效是否被环境禁用（系统减少动态或宿主「动画效果」总开关） */
export function isMotionDisabled(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return true
  }
  return document.documentElement.classList.contains('anim-disabled')
}

const FALLBACK_GRACE_MS = 120
const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export function createSlideMotion(options: SlideMotionOptions): SlideMotion {
  const ease = options.easing ?? cubicBezier(0.4, 0, 0.2, 1)
  let progress = 0
  let raf = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let from = 0
  let to = 0
  let duration = 0
  let start = 0

  function clearSchedule(): void {
    if (raf !== 0) {
      cancelAnimationFrame(raf)
      raf = 0
    }
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  function write(value: number): void {
    progress = value
    options.apply(value)
  }

  function finish(): void {
    clearSchedule()
    write(to)
  }

  function tick(): void {
    const p = duration > 0 ? Math.min(1, Math.max(0, (now() - start) / duration)) : 1
    if (p >= 1) {
      finish()
      return
    }
    write(from + (to - from) * ease(p))
    raf = requestAnimationFrame(tick)
  }

  return {
    setOpen(open) {
      const target = open ? 1 : 0
      clearSchedule()
      if (options.disabled()) {
        write(target)
        return
      }
      const distance = Math.abs(target - progress)
      if (distance < 1e-4) {
        write(target)
        return
      }
      from = progress
      to = target
      duration = Math.max(1, options.durationFor(open) * distance)
      start = now()
      write(from)
      if (typeof requestAnimationFrame !== 'function') {
        finish()
        return
      }
      timer = setTimeout(finish, duration + FALLBACK_GRACE_MS)
      raf = requestAnimationFrame(tick)
    },
    stop() {
      clearSchedule()
    },
    progress: () => progress,
    animating: () => raf !== 0,
  }
}
