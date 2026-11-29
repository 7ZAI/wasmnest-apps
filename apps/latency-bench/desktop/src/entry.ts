/**
 * Latency Bench app 前端挂载入口（桌面挂载包形态）
 *
 * 契约（与宿主 `src/shell/mount/useAppMount.ts` 逐字同形）：`mountApp(root, env)`
 * 由宿主壳装载后挂载本 app 独立界面（BenchView 全屏面）。本包自带全部依赖，
 * 独立构建。无预览面（多任务卡片走宿主品牌卡回退）；无 i18n（测量仪文案
 * 语言中性，见 vite.config.ts 说明）。
 */
import { createApp, type App as VueApp } from 'vue'
import BenchView from './components/BenchView.vue'
import { createAppContext } from './appContext'
import './style.css'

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
}

let vueApp: VueApp | null = null

export async function mountApp(root: HTMLElement, env: AppMountEnv): Promise<AppMountHandle> {
  const app = createApp(BenchView)
  app.provide('pluginContext', createAppContext(env))
  app.mount(root)
  vueApp = app

  return {
    async unmount() {
      if (vueApp) {
        vueApp.unmount()
        vueApp = null
      }
    },
  }
}
