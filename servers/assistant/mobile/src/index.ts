/**
 * Nest 助手插件入口（移动端）— 宿主壳运行面 · 票 08 对话主链路
 *
 * 注册 i18n 消息后经 `ui.registerSurface` 注册整页运行面（包装组件
 * `AssistantSurface` 做移动侧宿主适配，渲染共享全屏会话页 ChatView：
 * 对话 / 供应商设置）。命令调用与事件订阅的端差异全部收敛在
 * 包装组件内，共享核不感知端（D3 双端同构）。
 */
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'
import AssistantSurface from './components/AssistantSurface.vue'
import AssistantMobileOverlay from './components/AssistantMobileOverlay.vue'
import '../../shared/theme/nest-tokens.css'
import { messages } from './i18n'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'

export { mountSettings } from './settings'

// ==================== 壳级全局浮球（contributes.globalOverlay） ====================

/** 浮球装载环境（宿主移动壳提供；形状与桌面 MountOverlayEnv 同构） */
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

/** 浮球句柄 */
export interface MountOverlayHandle {
  unmount(): Promise<void>
  setTheme?(theme: string): void
  setLocale?(locale: string): void
  setActive?(active: boolean): void
  setPosition?(position: { x: number; y: number }): void
}

/**
 * 装载移动端全局浮球（独立 Vue 实例）。
 *
 * 浮球只做 Nest 的快捷入口：点击由宿主打开应用运行面，拖动位置经
 * `onPositionChange` 持久化。样式与共享 FloatBall 一致。
 */
export async function mountOverlay(
  root: HTMLElement,
  env: MountOverlayEnv,
): Promise<MountOverlayHandle> {
  const i18n = createI18n({
    legacy: false,
    locale: env.locale === 'en' ? 'en' : 'zh-CN',
    fallbackLocale: 'zh-CN',
    flatJson: true,
    messages: {
      'zh-CN': messages['zh-CN'],
      en: messages.en,
    },
  })
  const app = createApp(AssistantMobileOverlay, {
    overlay: env.overlay,
    t: (key: string) => i18n.global.t(key),
  })
  app.use(i18n)
  const mounted = app.mount(root) as unknown as {
    setActive?: (active: boolean) => void
    setPosition?: (position: { x: number; y: number }) => void
  } | null

  return {
    async unmount() {
      app.unmount()
    },
    setTheme() {
      // 浮球颜色全部走共享 token，主题变化由 CSS 变量自动跟随
    },
    setLocale(locale: string) {
      if (locale === 'en' || locale === 'zh-CN') i18n.global.locale.value = locale
    },
    setActive(active: boolean) {
      mounted?.setActive?.(active)
    },
    setPosition(position: { x: number; y: number }) {
      mounted?.setPosition?.(position)
    },
  }
}

/** 激活期捕获的统一日志入口（deactivate 无 context 入参） */
let activeLogger: PluginContext['logger'] | null = null

export async function activate(context: PluginContext): Promise<void> {
  // 注册 i18n 消息（自动添加插件 ID 前缀），必须在 UI 注册前完成
  for (const [locale, msgs] of Object.entries(messages)) {
    context.i18n.registerMessages(locale, { ...msgs })
  }

  // 宿主壳运行面：独立页面（appId = 插件 id 由宿主代填）
  context.ui.registerSurface({ component: AssistantSurface })

  activeLogger = context.logger
  activeLogger.info('[Nest] assistant activated (mobile, chat streaming wired)')
}

export async function deactivate(): Promise<void> {
  activeLogger?.info('[Nest] assistant skeleton deactivated (mobile)')
  activeLogger = null
}
