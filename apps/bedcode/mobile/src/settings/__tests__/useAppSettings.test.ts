/**
 * 业务设置读写编排 行为契约测试
 * （票 2026-10-10：全量 UI 下沉 —— 设置域；2026-10-16：模块级共享状态）
 *
 * 被测：`src/settings/useAppSettings.ts`。
 * 替身边界：只 mock 宿主 KV 桥（`getMobileApi` 的 readAllSettings / writeSetting）——
 * 那是跨进程边界；归一逻辑（settingsModel）是本域代码，不 mock。
 * 隔离：被测模块持有模块级单例状态（AppRoot 与设置页同读一份值），每个用例
 * `vi.resetModules()` 后重新 import（与宿主单例测试同一隔离形态）。
 *
 * | 契约 | 来源 | 规则 | 预期 |
 * |---|---|---|---|
 * | C-SA1 load 正常 | readAllSettings 成功 | 按键取值并归一填入 | values 与 KV 一致 |
 * | C-SA2 load 缺键 | KV 无某键 | 保留默认值，不写入 undefined | values 保持默认 |
 * | C-SA3 load **异常** | readAllSettings 抛错 | 回落默认值 + 落 error + 记日志 | 不抛出、error 非空 |
 * | C-SA4 set 正常 | writeSetting 成功 | 先归一、乐观更新、再落库 | 落库值 = 归一值 |
 * | C-SA5 set **异常** | writeSetting 抛错 | 先乐观生效，失败回滚确认值 + 上抛 | values = 确认值、抛错 |
 * | C-SA5b 同键竞态 | 连续两次 set | 写入串行，最终取后一次意图 | 落库顺序 5 → 7 |
 * | C-SA6 set 未知键 | 键不在定义表 | 忽略且不落库 | writeSetting 零调用 |
 * | C-SA7 set 越界值 | 传入超区间数值 | 归一夹紧后落库 | 落库值 = 上界 |
 * | C-SA8 reset 正常 | 全部写成功 | 逐项写默认值 | 每项各写 1 次、值归默认 |
 * | C-SA9 reset **异常** | 中途写失败 | 中止并上抛（不回滚已写） | 后续项不再写 |
 * | C-SA10 跨实例共享 | 同一模块两个实例 | 一方 set/load 另一方立即可见 | 无需重新加载 |
 * | C-SA11 load 幂等 | 并发/重复 load | 只读一次 KV | readAllSettings 恰 1 次 |
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import type { SettingDef } from '../settingsModel'

const readAllSettings = vi.fn()
const writeSetting = vi.fn()

vi.mock('@binblink/wasmnest-plugin-sdk-mobile', async () => {
  const actual = await vi.importActual<typeof import('@binblink/wasmnest-plugin-sdk-mobile')>(
    '@binblink/wasmnest-plugin-sdk-mobile',
  )
  return {
    ...actual,
    getMobileApi: () => ({ readAllSettings, writeSetting }),
  }
})

/** 模块级单例状态 → 每个用例 resetModules 重建模块后才可重复 bind 上下文 */
type UseAppSettingsFn = (
  provided?: PluginContext,
) => ReturnType<(typeof import('../useAppSettings'))['useAppSettings']>

let useAppSettings: UseAppSettingsFn
let ALL_SETTINGS: SettingDef[]

/** 最小插件上下文替身 */
function createFakeContext() {
  const logWarn = vi.fn()
  const logError = vi.fn()
  return {
    context: {
      i18n: { t: (k: string) => k },
      logger: { warn: logWarn, error: logError, info: vi.fn() },
      dialogs: { showToast: vi.fn(), showConfirm: vi.fn() },
    } as unknown as PluginContext,
    logWarn,
    logError,
  }
}

beforeEach(async () => {
  vi.resetModules()
  ;({ useAppSettings } = await import('../useAppSettings'))
  ;({ ALL_SETTINGS } = await import('../settingsModel'))
  readAllSettings.mockReset()
  writeSetting.mockReset()
  writeSetting.mockResolvedValue(undefined)
})

describe('C-SA1/C-SA2 load 正常与缺键', () => {
  it('should_fillValuesFromStore_when_readSucceeds', async () => {
    readAllSettings.mockResolvedValue({
      'mobile.autoReconnect': 'false',
      'mobile.maxOpenTerminals': '9',
      'mobile.preferredAuthMethod': 'biometric',
    })
    const { context } = createFakeContext()

    const ctrl = useAppSettings(context)
    await ctrl.load()

    expect(ctrl.values.autoReconnect).toBe(false)
    expect(ctrl.values.maxOpenTerminals).toBe(9)
    expect(ctrl.values.preferredAuthMethod).toBe('biometric')
  })

  it('should_keepDefaultsForAbsentKeys_when_storeHasNoSuchKey', async () => {
    readAllSettings.mockResolvedValue({ 'mobile.vibrate': 'false' })
    const { context } = createFakeContext()

    const ctrl = useAppSettings(context)
    await ctrl.load()

    // 未出现在 KV 的项不得被写成 undefined
    expect(ctrl.values.autoReconnect).toBe(true)
    expect(ctrl.values.vibrate).toBe(false)
    expect(ctrl.error.value).toBe('')
  })

  it('should_clampOutOfRangeValue_when_storeHasIllegalNumber', async () => {
    readAllSettings.mockResolvedValue({ 'mobile.maxOpenTerminals': '999' })
    const { context } = createFakeContext()

    const ctrl = useAppSettings(context)
    await ctrl.load()

    expect(ctrl.values.maxOpenTerminals).toBe(20)
  })
})

describe('C-SA3 load 异常', () => {
  it('should_fallBackToDefaultsAndRecordError_when_readThrows', async () => {
    readAllSettings.mockRejectedValue(new Error('db offline'))
    const { context, logWarn } = createFakeContext()

    const ctrl = useAppSettings(context)
    await expect(ctrl.load()).resolves.toBeUndefined()

    expect(ctrl.values.autoReconnect).toBe(true)
    expect(ctrl.error.value).toBe('db offline')
    expect(ctrl.errorKind.value).toBe('load')
    expect(logWarn).toHaveBeenCalledTimes(1)
    expect(ctrl.loading.value).toBe(false)
  })
})

describe('C-SA4/C-SA7 set 正常与越界', () => {
  it('should_persistAndUpdateValue_when_setSucceeds', async () => {
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    await ctrl.set('vibrate', false)

    expect(writeSetting).toHaveBeenCalledWith('mobile.vibrate', 'false')
    expect(ctrl.values.vibrate).toBe(false)
  })

  it('should_persistClampedValue_when_setExceedsRange', async () => {
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    await ctrl.set('maxOpenTerminals', 100)

    expect(writeSetting).toHaveBeenCalledWith('mobile.maxOpenTerminals', '20')
    expect(ctrl.values.maxOpenTerminals).toBe(20)
  })
})

describe('C-SA5 set 异常（乐观更新 + 回滚）', () => {
  it('should_applyOptimistically_thenRollBack_when_writeThrows', async () => {
    let rejectWrite!: (error: Error) => void
    writeSetting.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectWrite = reject
        }),
    )
    const { context, logError } = createFakeContext()
    const ctrl = useAppSettings(context)

    const pending = ctrl.set('vibrate', false)
    const rejected = expect(pending).rejects.toThrow('disk full')
    // 乐观：写还没落库，界面已经反映用户操作
    expect(ctrl.values.vibrate).toBe(false)
    // 写队列在微任务里启动，等它真正调用 writeSetting
    await Promise.resolve()

    rejectWrite(new Error('disk full'))
    await rejected

    // 关键：失败后回滚到确认值，UI 不得停在「看着已保存」的状态
    expect(ctrl.values.vibrate).toBe(true)
    expect(ctrl.error.value).toBe('disk full')
    expect(ctrl.errorKind.value).toBe('save')
    expect(logError).toHaveBeenCalledTimes(1)
  })

  it('should_rollBackToLastConfirmed_when_secondWritesFails', async () => {
    let resolveFirst!: () => void
    writeSetting
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockRejectedValueOnce(new Error('second failed'))
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    const first = ctrl.set('maxOpenTerminals', 5)
    const second = ctrl.set('maxOpenTerminals', 7)
    const rejected = expect(second).rejects.toThrow('second failed')
    await Promise.resolve()

    resolveFirst()
    await first
    await rejected

    // 第一次写入已成功 → 回滚目标应是 5，而不是更早的默认值
    expect(ctrl.values.maxOpenTerminals).toBe(5)
  })

  it('should_keepLatestIntent_when_twoWritesForSameKeyRace', async () => {
    let resolveFirst!: () => void
    writeSetting
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockResolvedValueOnce(undefined)
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    const first = ctrl.set('maxOpenTerminals', 5)
    const second = ctrl.set('maxOpenTerminals', 7)
    expect(ctrl.values.maxOpenTerminals).toBe(7)
    await Promise.resolve()

    resolveFirst()
    await Promise.all([first, second])

    expect(writeSetting.mock.calls.map((call) => call[1])).toEqual(['5', '7'])
    expect(ctrl.values.maxOpenTerminals).toBe(7)
  })
})

describe('C-SA6 set 未知键', () => {
  it('should_ignoreAndNotPersist_when_keyUnknown', async () => {
    const { context, logWarn } = createFakeContext()
    const ctrl = useAppSettings(context)

    await ctrl.set('notARealSetting', true)

    expect(writeSetting).not.toHaveBeenCalled()
    expect(logWarn).toHaveBeenCalledTimes(1)
  })
})

describe('C-SA8/C-SA9 reset', () => {
  it('should_writeEveryDefaultOnce_when_resetSucceeds', async () => {
    readAllSettings.mockResolvedValue({ 'mobile.vibrate': 'false', 'mobile.keepAlive': 'false' })
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)
    await ctrl.load()

    await ctrl.reset()

    expect(writeSetting).toHaveBeenCalledTimes(ALL_SETTINGS.length)
    expect(writeSetting).toHaveBeenCalledWith('mobile.vibrate', 'true')
    expect(ctrl.values.vibrate).toBe(true)
    expect(ctrl.values.keepAlive).toBe(true)
  })

  it('should_waitForReset_when_setArrivesDuringReset', async () => {
    let resolveFirst!: () => void
    writeSetting.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveFirst = resolve
        }),
    )
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    const resetting = ctrl.reset()
    const setting = ctrl.set('vibrate', false)
    await Promise.resolve()
    await Promise.resolve()

    // 重置仍在写第一项；新写入必须等默认值全部落库后再执行
    expect(writeSetting.mock.calls.map((call) => String(call[0]))).not.toContain('mobile.vibrate')

    resolveFirst()
    await resetting
    await setting

    const keys = writeSetting.mock.calls.map((call) => String(call[0]))
    expect(keys[keys.length - 1]).toBe('mobile.vibrate')
    expect(ctrl.values.vibrate).toBe(false)
  })

  it('should_abortAndRethrow_when_aWriteFailsMidway', async () => {
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)
    // 通知组中间的项写失败
    writeSetting.mockImplementation(async (key: string) => {
      if (key === 'mobile.notifyOnComplete') throw new Error('write rejected')
    })

    await expect(ctrl.reset()).rejects.toThrow('write rejected')

    // 中止：失败项之后不再写
    const writtenKeys = writeSetting.mock.calls.map((c) => c[0])
    expect(writtenKeys).toContain('mobile.notifyOnComplete')
    expect(writtenKeys).not.toContain('mobile.soundOnTaskComplete')
    expect(ctrl.saving.value).toBe(false)
  })
})

describe('C-SA10/C-SA11 跨实例共享与幂等（2026-10-16 修复「设置了不生效」）', () => {
  it('should_shareOneTruthAcrossInstances_whenSettingsPageWritesThenAppRootReads', async () => {
    const { context } = createFakeContext()
    // 设置页与运行面各持一个实例（真实挂载顺序：AppRoot 先建、设置页后建）
    const appRootCtrl = useAppSettings(context)
    const settingsPageCtrl = useAppSettings(context)

    // 设置页改主色 → 运行面同源立即可见（这是「设置生效」的最小闭环）
    await settingsPageCtrl.set('accentPalette', 'ocean')
    expect(writeSetting).toHaveBeenCalledWith('mobile.accentPalette', 'ocean')
    expect(settingsPageCtrl.values.accentPalette).toBe('ocean')
    expect(appRootCtrl.values.accentPalette).toBe('ocean')

    // 运行面补一次 load（持久化里有其他值）→ 设置页同源可见，不再各自为政
    readAllSettings.mockResolvedValue({ 'mobile.accentPalette': 'forest' })
    await appRootCtrl.load()
    expect(settingsPageCtrl.values.accentPalette).toBe('forest')
  })

  it('should_fetchStoreOnlyOnce_when_loadCalledTwice', async () => {
    readAllSettings.mockResolvedValue({ 'mobile.keepAlive': 'false' })
    const { context } = createFakeContext()
    const ctrl = useAppSettings(context)

    await ctrl.load()
    await ctrl.load()

    expect(readAllSettings).toHaveBeenCalledTimes(1)
    expect(ctrl.values.keepAlive).toBe(false)
  })

  it('should_revertAppRootView_when_settingsPageWriteFails', async () => {
    writeSetting.mockRejectedValue(new Error('kv offline'))
    const { context } = createFakeContext()
    const appRootCtrl = useAppSettings(context)
    const settingsPageCtrl = useAppSettings(context)

    await expect(settingsPageCtrl.set('accentPalette', 'violet')).rejects.toThrow('kv offline')

    // 写失败不回滚共享值：运行面不得出现「看着已换色其实没存」的中间态
    expect(appRootCtrl.values.accentPalette).toBe('default')
  })
})
