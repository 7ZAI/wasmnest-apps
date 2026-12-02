/**
 * 二维码画布规格
 *
 * 手机相机在常规对焦距离下需要足够大的模块网格；本模块只做规格计算（无 DOM），
 * 组件按返回值落 `canvas.width` 与 `style.width`。
 *
 * - 每模块至少 {@link QR_MIN_CELL_CSS} 个 CSS px；
 * - 画布设备像素数必须是「总模块数 × 整数」，避免模块被画成宽窄交替的条纹。
 */

/** 每模块最小边长（CSS px） */
export const QR_MIN_CELL_CSS = 4

/** 画布边长上限（CSS px） */
export const QR_MAX_CSS = 420

/** 画布内静区（模块数） */
export const QR_QUIET_ZONE_MODULES = 2

/** 纠错级别：屏幕显示、无印刷脏污，M 已足够 */
export const QR_ERROR_CORRECTION = 'M' as const

/** QR 矩阵（`data` 按行优先，1 = 黑模块） */
export interface QrMatrix {
  /** 矩阵边长（模块数，不含静区） */
  size: number
  data: Uint8Array
}

/** 矩阵边长 → 画布计划 */
export interface QrCanvasPlan {
  /** 画布设备像素边长 */
  size: number
  /** 画布 CSS 边长 */
  cssSize: number
  /** 每个模块的设备像素 */
  cell: number
  /** 含静区的总模块数 */
  totalModules: number
}

export function planQrCanvas(moduleCount: number, dpr: number): QrCanvasPlan {
  const modules = Number.isFinite(moduleCount) ? Math.max(21, Math.trunc(moduleCount)) : 21
  const totalModules = modules + QR_QUIET_ZONE_MODULES * 2
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1

  const maxCellCss = Math.floor(QR_MAX_CSS / totalModules)
  const cellCss = Math.max(1, Math.min(QR_MIN_CELL_CSS, maxCellCss))
  const cell = Math.max(1, Math.round(cellCss * scale))
  const size = cell * totalModules

  return { size, cssSize: size / scale, cell, totalModules }
}
