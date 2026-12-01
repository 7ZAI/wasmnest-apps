/**
 * News app 前端挂载入口（桌面独立挂载包）
 *
 * 契约（与宿主 `useAppMount.ts` 逐字同形）：`mountApp(root, env)` 由宿主壳装载后
 * 挂载本 app 独立界面（AppRoot：卡片流 + 四段切换 + 条目详情二级页）。本包自带全部
 * 依赖（不写 `window.__WASMNEST_SHARED__`）。
 */
import { createApp, ref, type App as VueApp } from 'vue'
import AppRoot from './AppRoot.vue'
import PreviewCard from './preview/PreviewCard.vue'
import i18n from './i18n'
import { createAppContext } from './appContext'
import { requestAppBack } from './backRequest'
import './styles.css'

// ==================== 挂载契约（宿主 useAppMount 同形声明） ====================

/**
 * 挂载契约版本（宿主 useAppMount 的 MOUNT_CONTRACT 同值）。
 * 只在 AppMountEnv / AppMountHandle 形状**破坏性**变更时 bump；新增可选字段不 bump。
 */
export const mountContract = '1'

export interface AppMountEnv {
  appId: string
  /** 挂载契约版本（本包声明值；宿主装载时据此判定兼容性） */
  mountContract: string
  invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>
  appUpdate?: {
    check: () => Promise<{
      status: 'idle' | 'checking' | 'up-to-date' | 'available' | 'incompatible' | 'error'
      latestVersion?: string
      currentVersion?: string
      reason?: { key: string; params?: Record<string, string> }
    }>
  }
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  appStorageDelete: (key: string) => Promise<void>
  locale: string
  theme: string
  platform?: string
  initialRoute: string
  onEvent?: (type: string, payload: unknown) => void
}

export interface AppMountHandle {
  unmount(): Promise<void>
  setRoute?(route: string): void
  setActive?(active: boolean): void
  setLocale?(locale: string): void
  setTheme?(theme: string): void
  /**
   * 平台返回键（工具栏 / 悬浮导航）在应用前台时先调它。
   * 应用内退一页返回 true；应用根页面返回 false，交平台兜底回平台主页面。
   */
  back?(): boolean
}

// ==================== 预览契约（宿主 useAppMount 同形声明） ====================

/** 应用预览环境（宿主注入；只读面） */
export interface AppPreviewEnv {
  appId: string
  /** 应用上次自报的内部路径；无记录 = undefined */
  lastRoute?: string
  /** 本 app 插件面命令（与主界面同一令牌 / 权限；预览侧只读使用） */
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
  /** 本 app 插件 KV 只读访问 */
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  locale: string
  theme: string
  platform?: string
}

/** 应用预览句柄 */
export interface AppPreviewHandle {
  unmount(): Promise<void>
}

/** entry.ts 可选导出；未导出 = 不支持预览 */
export type MountPreview = (root: HTMLElement, env: AppPreviewEnv) => Promise<AppPreviewHandle>

let vueApp: VueApp | null = null

export async function mountApp(root: HTMLElement, env: AppMountEnv): Promise<AppMountHandle> {
  if (env.locale === 'en' || env.locale === 'zh-CN') {
    i18n.global.locale.value = env.locale
  }

  const surfaceActive = ref(true)
  const app = createApp(AppRoot)
  app.use(i18n)
  const appCtx = createAppContext(env)
  app.provide('pluginContext', appCtx)
  app.provide(Symbol.for('wasmnest.shell.surface-active'), surfaceActive)
  // 设置页要读宿主面只读清单（自启状态）——挂载环境本身也提供给组件树
  app.provide('appMountEnv', env)
  app.mount(root)
  vueApp = app

  return {
    async unmount() {
      if (vueApp) {
        vueApp.unmount()
        vueApp = null
      }
    },
    back: () => requestAppBack(),
    setActive(active: boolean) {
      surfaceActive.value = active
    },
    setLocale(locale: string) {
      if (locale === 'en' || locale === 'zh-CN') i18n.global.locale.value = locale
    },
  }
}

/**
 * 多任务卡片只读预览面（宿主在卡片缩略区挂载；失败 / 超时宿主回退品牌卡）
 *
 * 只读、点时刻：PreviewCard 挂出骨架后立即返回句柄，数据在组件内异步取一次。
 * 不订阅事件、不换发令牌、不写存储；预览环境只含 appInvoke / appStorageGet 读面。
 */
export async function mountPreview(
  root: HTMLElement,
  env: AppPreviewEnv,
): Promise<AppPreviewHandle> {
  if (env.locale === 'en' || env.locale === 'zh-CN') i18n.global.locale.value = env.locale
  const app = createApp(PreviewCard, { env })
  app.use(i18n)
  app.mount(root)
  return {
    async unmount() {
      app.unmount()
    },
  }
}
