/**
 * 界面偏好
 *
 * 由端侧把 `appStorage` 适配成这两个方法的形状；共享组件只依赖该最小接口，
 * 移动端不传时保持整页默认形态。
 */

export interface NestFloatPoint {
  x: number
  y: number
}

export interface NestPreferences {
  motionEnabled?: boolean
  /** 壳级浮层小窗左上角位置（px，相对宿主窗口）；缺省由小窗自己落在右下角 */
  panel?: NestFloatPoint
  /** 浮层 / 整页切换时恢复的会话 id（跨实例共用同一份偏好） */
  lastConversationId?: string
}

export interface NestPrefsAdapter {
  read(): Promise<NestPreferences | null>
  write(value: NestPreferences): Promise<void>
}

export const DEFAULT_NEST_PREFERENCES: NestPreferences = {
  motionEnabled: true,
}
