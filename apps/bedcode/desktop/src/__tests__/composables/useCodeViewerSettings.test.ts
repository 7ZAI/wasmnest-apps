/**
 * 代码显示设置单例：脏值收敛、节流落盘、写失败只提示一次
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  __resetCodeViewerSettingsForTest,
  useCodeViewerSettings,
} from '@/composables/useCodeViewerSettings'
import { CODE_SETTINGS_KEY } from '@/utils/projects/codeViewerSettings'

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }))

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: toastError, info: vi.fn(), warning: vi.fn() },
}))

const storageGet = vi.fn(async (): Promise<unknown> => undefined)
const storageSet = vi.fn(async () => {})

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute: vi.fn() },
    session: {},
    storage: { get: storageGet, set: storageSet, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  __resetCodeViewerSettingsForTest()
  storageGet.mockResolvedValue(undefined)
  storageSet.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useCodeViewerSettings', () => {
  it('读取脏值：合法字段保留，非法字段收敛到默认', async () => {
    storageGet.mockResolvedValue({ fontSize: 999, themeId: 'github', tabSize: 3 })
    const { settings, ensureLoaded } = useCodeViewerSettings(makeContext())

    await ensureLoaded()
    expect(storageGet).toHaveBeenCalledWith(CODE_SETTINGS_KEY)
    expect(settings.value.themeId).toBe('github')
    expect(settings.value.fontFamily).toBe('vscode')
    expect(settings.value.fontSize).toBe(13)
    expect(settings.value.tabSize).toBe(4)
  })

  it('修改立即生效，250ms 后合并写一次 KV', async () => {
    const { settings, ensureLoaded, patch } = useCodeViewerSettings(makeContext())
    await ensureLoaded()

    patch({ fontSize: 16 })
    patch({ fontSize: 18 })
    patch({ wordWrap: true })
    expect(settings.value.fontSize).toBe(18)
    expect(settings.value.wordWrap).toBe(true)
    expect(storageSet).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(250)
    expect(storageSet).toHaveBeenCalledTimes(1)
    expect(storageSet).toHaveBeenCalledWith(
      CODE_SETTINGS_KEY,
      expect.objectContaining({
        fontSize: 18,
        wordWrap: true,
        appearance: 'dark',
        schemaVersion: 3,
      }),
    )
  })

  it('写失败仍生效，并且只提示一次', async () => {
    storageSet.mockRejectedValue(new Error('denied'))
    const { settings, ensureLoaded, patch } = useCodeViewerSettings(makeContext())
    await ensureLoaded()

    patch({ fontSize: 15 })
    await vi.advanceTimersByTimeAsync(250)
    expect(settings.value.fontSize).toBe(15)
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(toastError).toHaveBeenCalledWith('project.codeSettings.saveFailed')

    patch({ fontSize: 16 })
    await vi.advanceTimersByTimeAsync(250)
    expect(toastError).toHaveBeenCalledTimes(1)
  })

  it('恢复默认一次写回全部字段', async () => {
    const { settings, ensureLoaded, patch, resetToDefaults } = useCodeViewerSettings(makeContext())
    await ensureLoaded()

    patch({
      appearance: 'light',
      themeId: 'monokai',
      fontFamily: 'ligatures',
      fontSize: 20,
      lineNumbers: false,
    })
    resetToDefaults()
    expect(settings.value).toMatchObject({
      appearance: 'dark',
      themeId: 'vscode',
      fontFamily: 'vscode',
      fontSize: 13,
      tabSize: 4,
      wordWrap: false,
      lineNumbers: true,
      highlight: true,
    })

    await vi.advanceTimersByTimeAsync(250)
    expect(storageSet).toHaveBeenCalledTimes(1)
  })

  it('重复 ensureLoaded 只读一次存储', async () => {
    const { ensureLoaded } = useCodeViewerSettings(makeContext())
    await ensureLoaded()
    await ensureLoaded()
    expect(storageGet).toHaveBeenCalledTimes(1)
  })
})
