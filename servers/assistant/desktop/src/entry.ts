/**
 * Nest 助手前端挂载入口（桌面挂载包形态 · 票 08 对话主链路）
 *
 * 契约（与宿主 `src/shell/mount/useAppMount.ts` 逐字同形）：`mountApp(root, env)`
 * 由宿主壳装载后挂载本 app 界面。本包自带全部依赖（无 __WASMNEST_SHARED__
 * 外部化），独立构建。
 *
 * 挂载全屏会话页（ChatView）：直接进入对话，本地加密密钥自动就绪。
 * 端差异注入点只有两个：命令调用面 `env.appInvoke`、事件订阅面（桌面经
 * `@tauri-apps/api/event` 的 `listen` 订阅宿主流式事件 `assistant:stream:*`，
 * 与 ai-chatbox 同款先例）；其余逻辑全在共享核（D3 双端同构）。
 */
import { createApp } from 'vue'
import { listen } from '@tauri-apps/api/event'
import ChatView from '@nest-shared/components/ChatView.vue'
import AssistantOverlay from '@nest-shared/components/AssistantOverlay.vue'
import AssistantSettingsPanel from '@nest-shared/components/AssistantSettingsPanel.vue'
import ProviderSharePanel from './components/ProviderSharePanel.vue'
import { ensureEncryptionKey } from '@nest-shared/crypto'
import type { AppInvokeBridge } from '@nest-shared/types'
import { createAssistantI18n, MESSAGE_NAMESPACE } from './i18n'
import { createDesktopPrefs } from './prefs'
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
  /** 应用调用桥（宿主按 apps:control 注入；未注入 = 无应用工具能力） */
  apps?: AppInvokeBridge | null
  /** 壳级浮层状态快照（旧宿主不注入 = 保持应用内浮球） */
  overlay?: { supported: boolean; enabled: boolean; reason?: string }
}

export interface AppMountHandle {
  unmount(): Promise<void>
  setRoute?(route: string): void
  setLocale?(locale: string): void
  setTheme?(theme: string): void
  /** 壳级浮层开关 / 装载状态变化：整页据此切换应用内浮球 */
  setOverlayState?(state: { supported: boolean; enabled: boolean; reason?: string }): void
  /**
   * 平台返回键（工具栏 / 悬浮导航）在应用前台时先调它。
   * 本服务单页（对话主界面），没有应用内二级面，不实现 = 平台兜底直接回主页面。
   */
  back?(): boolean
}

/**
 * 桌面事件订阅适配：Tauri `listen` 订阅宿主事件通道。
 *
 * `listen` 返回 Promise<unlisten>：先注册回调（立即生效），句柄到达后保存，
 * 退订时调用。宿主流式事件（`assistant:stream:*`）由宿主 http 层按
 * `streamEvent` 名推送（egress.rs），本适配只做载荷透传。
 */
function createDesktopSubscribe(
  log: (level: 'info' | 'warn' | 'error', message: string) => void,
): (event: string, handler: (payload: unknown) => void) => () => void {
  return (event, handler) => {
    let unlisten: (() => void) | null = null
    let disposed = false
    listen(event, (tauriEvent: { payload: unknown }) => {
      handler(tauriEvent.payload)
    }).then(
      (fn) => {
        if (disposed) fn()
        else unlisten = fn
      },
      (e) => log('error', `[nest] 订阅事件失败 ${event}: ${String(e)}`),
    )
    return () => {
      disposed = true
      unlisten?.()
    }
  }
}

export async function mountApp(root: HTMLElement, env: AppMountEnv): Promise<AppMountHandle> {
  const i18n = createAssistantI18n(env.locale)

  const log = (level: 'info' | 'warn' | 'error', message: string) => {
    const fn = (console[level] ?? console.log).bind(console)
    fn(`[nest] ${message}`)
  }

  const app = createApp(ChatView, {
    invoke: <T = unknown>(command: string, args?: Record<string, unknown>) =>
      env.appInvoke<T>(command, args),
    subscribe: createDesktopSubscribe(log),
    t: (key: string, params?: Record<string, unknown>) =>
      i18n.global.t(`${MESSAGE_NAMESPACE}.${key}`, params ?? {}),
    lang: env.locale === 'en' ? 'en' : 'zh-CN',
    apps: env.apps ?? null,
    interactiveFloat: true,
    features: { voice: true, attachments: true },
    overlayState: env.overlay
      ? { supported: env.overlay.supported, enabled: env.overlay.enabled }
      : undefined,
    prefs: createDesktopPrefs(env),
    providerTransfer: ProviderSharePanel,
  })
  app.use(i18n)
  const mounted = app.mount(root) as unknown as {
    setOverlayState?: (state: { supported: boolean; enabled: boolean; reason?: string }) => void
    setLocale?: (locale: string) => void
  } | null

  return {
    async unmount() {
      app.unmount()
    },
    setLocale(locale: string) {
      if (locale !== 'en' && locale !== 'zh-CN') return
      i18n.global.locale.value = locale
      mounted?.setLocale?.(locale)
    },
    setOverlayState(state) {
      mounted?.setOverlayState?.(state)
    },
  }
}

// ==================== 壳级全局浮层（contributes.globalOverlay） ====================

/** 浮层装载环境（与宿主 useAppMount 的 MountOverlayEnv 同形） */
export interface MountOverlayEnv {
  appId: string
  mountContract: string
  overlay: {
    api: '1'
    position: { x: number; y: number }
    ballSize: number
    onPositionChange: (position: { x: number; y: number }) => void
    openFullView: () => void
  }
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  appStorageDelete: (key: string) => Promise<void>
  locale: string
  theme: string
  platform?: string
}

/** 浮层句柄 */
export interface MountOverlayHandle {
  unmount(): Promise<void>
  setTheme?(theme: string): void
  setLocale?(locale: string): void
  setActive?(active: boolean): void
  setPosition?(position: { x: number; y: number }): void
}

/**
 * 装载全局浮层（独立 Vue 实例，与整页实例隔离但共用命令面 / 存储 / 偏好）。
 */
export async function mountOverlay(
  root: HTMLElement,
  env: MountOverlayEnv,
): Promise<MountOverlayHandle> {
  const i18n = createAssistantI18n(env.locale)
  const log = (level: 'info' | 'warn' | 'error', message: string) => {
    const fn = (console[level] ?? console.log).bind(console)
    fn(`[nest-overlay] ${message}`)
  }
  const app = createApp(AssistantOverlay, {
    invoke: <T = unknown>(command: string, args?: Record<string, unknown>) =>
      env.appInvoke<T>(command, args),
    subscribe: createDesktopSubscribe(log),
    t: (key: string) => i18n.global.t(`${MESSAGE_NAMESPACE}.${key}`),
    lang: env.locale === 'en' ? 'en' : 'zh-CN',
    prefs: createDesktopPrefs(env),
    overlay: env.overlay,
  })
  app.use(i18n)
  const mounted = app.mount(root) as unknown as {
    setActive?: (active: boolean) => void
    setLocale?: (locale: string) => void
    setPosition?: (position: { x: number; y: number }) => void
    dispose?: () => void
  } | null

  return {
    async unmount() {
      mounted?.dispose?.()
      app.unmount()
    },
    setTheme() {
      // 浮层颜色全部走宿主 token，主题变化由 CSS 变量自动跟随
    },
    setLocale(locale: string) {
      if (locale !== 'en' && locale !== 'zh-CN') return
      i18n.global.locale.value = locale
      mounted?.setLocale?.(locale)
    },
    setActive(active: boolean) {
      mounted?.setActive?.(active)
    },
    setPosition(position: { x: number; y: number }) {
      mounted?.setPosition?.(position)
    },
  }
}

// ==================== 应用设置面板（contributes.settingsPanel） ====================

/** 设置面板装载环境（与宿主 useAppMount 的 MountSettingsEnv 同形） */
export interface MountSettingsEnv {
  appId: string
  mountContract: string
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  appStorageDelete: (key: string) => Promise<void>
  locale: string
  theme: string
  platform?: string
  overlay?: { supported: boolean; enabled: boolean; reason?: string }
}

/** 设置面板句柄 */
export interface MountSettingsHandle {
  unmount(): Promise<void>
  setTheme?(theme: string): void
  setLocale?(locale: string): void
}

/**
 * 装载应用设置面板（宿主「设置 → 应用设置」模块区域）。
 *
 * 面板需要本地加密密钥才能读写供应商密钥状态，装载前先确保密钥就绪；
 * 失败显性抛出，由宿主设置卡呈现装载失败，不静默空白。
 */
export async function mountSettings(
  root: HTMLElement,
  env: MountSettingsEnv,
): Promise<MountSettingsHandle> {
  const i18n = createAssistantI18n(env.locale)
  const invoke = <T = unknown>(command: string, args?: Record<string, unknown>) =>
    env.appInvoke<T>(command, args)
  const crypto = await ensureEncryptionKey(invoke)
  if (!crypto?.ok) {
    throw new Error('Nest 本地加密密钥初始化失败')
  }

  const app = createApp(AssistantSettingsPanel, {
    invoke,
    t: (key: string, params?: Record<string, unknown>) =>
      i18n.global.t(`${MESSAGE_NAMESPACE}.${key}`, params ?? {}),
    prefs: createDesktopPrefs(env),
    transfer: ProviderSharePanel,
  })
  app.use(i18n)
  app.mount(root)

  return {
    async unmount() {
      app.unmount()
    },
    setTheme() {
      // 面板颜色全部走宿主 token
    },
    setLocale(locale: string) {
      if (locale === 'en' || locale === 'zh-CN') i18n.global.locale.value = locale
    },
  }
}
