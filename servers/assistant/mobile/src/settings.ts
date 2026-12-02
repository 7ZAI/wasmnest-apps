/**
 * Nest 移动端应用设置面板装载入口（宿主「设置 → 应用设置」）
 *
 * 与桌面 `mountSettings` 同形：宿主设置页提供挂载点与命令 / 存储面，
 * 面板复用共享 `AssistantSettingsPanel`（模型供应商 + 对话设置）。
 * 移动端没有壳级全局浮球，悬浮球说明行隐藏。
 */
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'
import AssistantSettingsPanel from '@nest-shared/components/AssistantSettingsPanel.vue'
import { ensureEncryptionKey } from '@nest-shared/crypto'
import type { AssistantInvoke } from '@nest-shared/types'
import { messages } from './i18n'
import type { NestPreferences } from '@nest-shared/ui/prefs'
import ProviderImportPanel from './components/ProviderImportPanel.vue'

export interface MountSettingsEnv {
  appId: string
  appInvoke: <T = unknown>(command: string, ...args: unknown[]) => Promise<T>
  appStorageGet: <T = unknown>(key: string) => Promise<T | undefined>
  appStorageSet: (key: string, value: unknown) => Promise<void>
  appStorageDelete: (key: string) => Promise<void>
  locale: string
  theme: string
  platform?: string
}

export interface MountSettingsHandle {
  unmount(): Promise<void>
  setTheme?(theme: string): void
  setLocale?(locale: string): void
}

const PREFS_KEY = 'nest.prefs'

function createPrefs(env: MountSettingsEnv) {
  return {
    async read(): Promise<NestPreferences | null> {
      try {
        return (await env.appStorageGet<NestPreferences>(PREFS_KEY)) ?? null
      } catch (error) {
        console.warn('[nest] 界面偏好读取失败：', error)
        return null
      }
    },
    async write(value: NestPreferences): Promise<void> {
      const current = await env.appStorageGet<NestPreferences>(PREFS_KEY)
      await env.appStorageSet(PREFS_KEY, { ...current, ...value })
    },
  }
}

export async function mountSettings(
  root: HTMLElement,
  env: MountSettingsEnv,
): Promise<MountSettingsHandle> {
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
  const invoke: AssistantInvoke = <T = unknown>(command: string, args?: Record<string, unknown>) =>
    env.appInvoke<T>(command, args)

  const crypto = await ensureEncryptionKey(invoke)
  if (!crypto?.ok) {
    throw new Error('Nest 本地加密密钥初始化失败')
  }

  const app = createApp(AssistantSettingsPanel, {
    invoke,
    t: (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {}),
    prefs: createPrefs(env),
    showOverlayHint: false,
    transfer: ProviderImportPanel,
  })
  app.use(i18n)
  app.mount(root)

  return {
    async unmount() {
      app.unmount()
    },
    setTheme() {
      // 面板颜色全部走共享 token
    },
    setLocale(locale: string) {
      if (locale === 'en' || locale === 'zh-CN') i18n.global.locale.value = locale
    },
  }
}
