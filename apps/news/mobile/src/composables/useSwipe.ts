/**
 * 触摸手势的轴判定：横向翻页与纵向滚动 / 下拉刷新共用一条触摸链。
 *
 * 纯计算、不碰 DOM，运行面与设置页复用同一套判据；窄屏横向 chip 等自成滚动容器
 * 的区域由调用方在 touchstart 时排除，避免手势互相抢。
 */
export type SwipeAxis = 'none' | 'horizontal' | 'vertical'
export type SwipeDirection = 'left' | 'right' | null

export interface SwipeTracker {
  readonly axis: SwipeAxis
  start(x: number, y: number): void
  move(x: number, y: number): SwipeAxis
  end(x: number, y: number): SwipeDirection
  reset(): void
}

/**
 * @param threshold 认定为翻页的最小横向位移（CSS px）
 * @param slop 小于该位移不锁定方向，避免点击被误判
 * @param axisRatio 横向位移需显著大于纵向才算翻页，纵向优先让给滚动 / 下拉
 */
export function createSwipeTracker(
  threshold = 64,
  slop = 12,
  axisRatio = 1.2,
): SwipeTracker {
  let startX = 0
  let startY = 0
  let axis: SwipeAxis = 'none'

  return {
    get axis(): SwipeAxis {
      return axis
    },
    start(x: number, y: number): void {
      startX = x
      startY = y
      axis = 'none'
    },
    move(x: number, y: number): SwipeAxis {
      if (axis !== 'none') return axis
      const dx = Math.abs(x - startX)
      const dy = Math.abs(y - startY)
      if (dx < slop && dy < slop) return axis
      axis = dx > dy * axisRatio ? 'horizontal' : 'vertical'
      return axis
    },
    end(x: number, y: number): SwipeDirection {
      const dx = x - startX
      const direction: SwipeDirection =
        axis === 'horizontal' && Math.abs(dx) >= threshold
          ? dx < 0
            ? 'left'
            : 'right'
          : null
      axis = 'none'
      // y 仅为对称入参：纵向手势不产生翻页方向，但 end 之后轴位必须复位。
      void y
      return direction
    },
    reset(): void {
      axis = 'none'
    },
  }
}
