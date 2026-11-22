/**
 * Lanbitou app 前端挂载入口（桌面 UI 宿主修正 · 机制 B：独立构建的挂载包）
 *
 * 契约（与宿主 `src/composables/useAppMount.ts` 逐字同形）：`mountApp(root, env)`
 * 由宿主壳装载后挂载本 app 独立界面（App 全屏面）。本包自带全部依赖
 * （无 __WASMNEST_SHARED__ 外部化），独立构建。
 */
import { createApp, type App as VueApp } from 'vue'
import App from './App.vue'
import PreviewCard from './preview/PreviewCard.vue'
import i18n from './i18n'
import { createAppContext } from './appContext'
import { requestAppBack } from './backRequest'
import './style.css'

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
  /** 应用更新检查（宿主统一默认实现；appId 与宿主面凭证已绑定） */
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
  setLocale?(locale: string): void
  setTheme?(theme: string): void
  /**
   * 平台返回键（工具栏 / 悬浮导航）在应用前台时先调它。
   * 应用内退一页返回 true；应用根页面返回 false，交平台兜底回平台主页面。
   */
  back?(): boolean
}

// ==================== 预览契约（宿主 useAppMount 同形声明；drift 锁 L5 钉住） ====================

/** 应用预览环境（宿主注入；只读面） */
export interface AppPreviewEnv {
  appId: string
  /** 应用上次自报的内部路径；无记录 = undefined（应用自行回落落地页） */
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

  const app = createApp(App)
  app.use(i18n)
  app.provide('pluginContext', createAppContext(env))
  const vm = app.mount(root) as unknown as { flushAll?: () => Promise<void> }
  vueApp = app

  return {
    async unmount() {
      if (!vueApp) return
      try {
        // 先落盘再卸载：实时防抖 / manual 模式的未保存正文与工作上下文
        // 不能在关闭应用时丢掉（onBeforeUnmount 的 fire-and-forget 不保证完成）
        await vm.flushAll?.()
      } finally {
        vueApp.unmount()
        vueApp = null
      }
    },
    back: () => requestAppBack(),
    setLocale(locale: string) {
      if (locale === 'en' || locale === 'zh-CN') i18n.global.locale.value = locale
    },
  }
}

/**
 * 多任务卡片只读预览面（宿主在卡片缩略区挂载；失败 / 超时宿主回退品牌卡）
 *
 * **不等待数据**：只创建并挂载 PreviewCard 实例（组件内先出骨架，`onMounted`
 * 里异步取一次数），立即返回 handle —— 数据慢时不会把整张卡拖成宿主 3s 超时回退。
 * 预览实例与主应用实例完全隔离（独立 Vue 应用、不碰模块级 `vueApp`）。
 */
export async function mountPreview(
  root: HTMLElement,
  env: AppPreviewEnv,
): Promise<AppPreviewHandle> {
  // locale 由 PreviewCard 自己的 i18n 实例消费：预览挂载/卸载不得改写主应用
  // 的模块级 i18n locale（用户在主应用里选的语言不能被卡片挂载改掉）。
  const app = createApp(PreviewCard, { env })
  app.mount(root)
  return {
    async unmount() {
      app.unmount()
    },
  }
}
