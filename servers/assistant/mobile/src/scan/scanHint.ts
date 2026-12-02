/**
 * 扫码「久扫不出」提示状态机（纯函数）
 *
 * 相机常驻扫描、失败回调按设计静默；本模块只回答「现在该不该显示非阻断提示」。
 */

/** 无结果多久后给提示（ms） */
export const SCAN_HINT_DELAY_MS = 10_000

export interface ScanHintState {
  startedAt: number | null
  suppressed: boolean
  visible: boolean
}

export function createScanHintState(): ScanHintState {
  return { startedAt: null, suppressed: false, visible: false }
}

export function startScanHint(state: ScanHintState, now: number): ScanHintState {
  state.startedAt = now
  state.suppressed = false
  state.visible = false
  return state
}

export function noteScanHit(state: ScanHintState): ScanHintState {
  state.startedAt = null
  state.visible = false
  return state
}

export function suppressScanHint(state: ScanHintState): ScanHintState {
  state.suppressed = true
  state.visible = false
  return state
}

export function tickScanHint(state: ScanHintState, now: number): boolean {
  if (state.suppressed || state.startedAt === null) {
    state.visible = false
    return false
  }
  state.visible = now - state.startedAt >= SCAN_HINT_DELAY_MS
  return state.visible
}
