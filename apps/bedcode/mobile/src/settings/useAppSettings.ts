/**
 * 业务设置读写编排（票 2026-10-10：全量 UI 下沉 —— 设置域）
 *
 * 数据面全部经宿主通用 KV 桥（`mobileApi.readAllSettings` / `writeSetting`）：
 * 插件持有「键、默认值、取值范围、UI」，宿主只做持久化（§5.1 B3 归属）。
 *
 * 失败口径：加载失败回落默认值并保留错误标记（设置页仍可用，不空白页）；
 * 写入采用乐观更新——先让界面立即反映操作，再后台落库；写失败时回滚到
 * **最后一次确认落库的值**并上抛，避免「看着生效其实没存」。
 *
 * 同键写入串行化：快速连点时后一次写必须排在前一次之后，落库顺序与用户
 * 操作顺序一致；失败回滚只发生在该键没有更新意图排队时，防止旧失败把新值弹回去。
 *
 * **共享状态（本文件是应用内唯一真源）**：AppRoot 与设置页各自调用一次
 * `useAppSettings()`，状态必须互相可见——否则设置页改了主色，运行面根节点的
 * `data-palette` 读不到新值，表现为「设置了不生效」（2026-10-16 修）。
 * 因此 `values/loading/saving/error` 提升为模块级单例（与宿主
 * `useMobileSettings` 的模块单例同一形态）；首个实例惰性绑定上下文，
 * 后续实例复用同一份状态，load 经模块级 Promise 幂等（并发只读一次 KV）。
 * 测试隔离走 `vi.resetModules()` 重建模块，不提供生产测试钩子。
 */
import { inject, reactive, ref } from 'vue'
import type { Ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { getMobileApi } from '@binblink/wasmnest-plugin-sdk-mobile'
import { ALL_SETTINGS, SETTINGS_BY_KEY, normalizeSetting, toSettingString } from './settingsModel'

export type SettingValue = boolean | number | string

/** 宿主 KV 的键前缀（与宿主 useMobileSettings 落库口径一致） */
const KV_PREFIX = 'mobile.'

interface AppSettingsState {
  /** 首个实例绑定的插件上下文（logger / i18n / dialogs 由此取） */
  context: PluginContext
  /** 当前值（键 → 值）；初始为默认值，加载后覆盖。乐观更新期间可能先于持久化 */
  values: Record<string, SettingValue>
  /** 最后一次确认落库的值（写失败的回滚目标） */
  confirmed: Record<string, SettingValue>
  /** 每个键的写队列尾：同键写入串行，落库顺序与点击顺序一致 */
  writeChains: Map<string, Promise<void>>
  /** 每个键的乐观变更序号：失败时判断后面是否还有更新的意图 */
  writeSeq: Map<string, number>
  /** 在途写入计数（saving = 计数 > 0） */
  inFlight: number
  /** 重置进行中：新写入等待重置完成，避免默认值被旧意图覆盖 */
  resetting: boolean
  /** 重置完成信号（resetting 为真时新写入等待它） */
  resetDone: Promise<void> | null
  loading: Ref<boolean>
  saving: Ref<boolean>
  /** 最近一次加载/写入失败（用于页面提示；不阻断操作） */
  error: Ref<string>
  /** 失败来源：页面据此选择「加载失败」或「保存失败」文案，避免误报 */
  errorKind: Ref<'' | 'load' | 'save'>
  /** 幂等加载的模块级 Promise（并发 load 只读一次 KV） */
  loadPromise: Promise<void> | null
}

/** 模块级单例：null = 尚未初始化（首个 useAppSettings 惰性建立） */
let sharedState: AppSettingsState | null = null

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 建立/复用共享状态。首个实例绑定上下文；`vi.resetModules()` 重建模块即恢复未初始化 */
function ensureState(provided?: PluginContext): AppSettingsState {
  if (sharedState) return sharedState
  const context = provided ?? inject<PluginContext>('pluginContext')
  if (!context) throw new Error('[settings] pluginContext not provided')
  sharedState = {
    context,
    values: reactive<Record<string, SettingValue>>(
      Object.fromEntries(ALL_SETTINGS.map((def) => [def.key, def.fallback])),
    ),
    confirmed: Object.fromEntries(ALL_SETTINGS.map((def) => [def.key, def.fallback])),
    writeChains: new Map(),
    writeSeq: new Map(),
    inFlight: 0,
    resetting: false,
    resetDone: null,
    loading: ref(false),
    saving: ref(false),
    error: ref(''),
    errorKind: ref<'' | 'load' | 'save'>(''),
    loadPromise: null,
  }
  return sharedState
}

export function useAppSettings(provided?: PluginContext) {
  const state = ensureState(provided)
  const ctx = state.context
  const api = getMobileApi()
  const logger = ctx.logger

  async function load(): Promise<void> {
    if (state.loadPromise) return state.loadPromise
    state.loadPromise = (async () => {
      state.loading.value = true
      state.error.value = ''
      state.errorKind.value = ''
      try {
        const rows = await api.readAllSettings()
        for (const def of ALL_SETTINGS) {
          const raw = rows[`${KV_PREFIX}${def.key}`]
          // 键不存在时保留默认值（不写入 undefined）
          if (raw === undefined) continue
          state.values[def.key] = normalizeSetting(def, raw)
          state.confirmed[def.key] = state.values[def.key]
        }
      } catch (e) {
        // 读取失败回落默认值继续可用——但必须可观测，且不得静默
        state.error.value = errText(e)
        state.errorKind.value = 'load'
        logger.warn(`[settings] load failed, falling back to defaults: ${errText(e)}`)
      } finally {
        state.loading.value = false
      }
    })()
    return state.loadPromise
  }

  /**
   * 写单项（乐观更新）
   *
   * 1. 先归一（越界夹紧 / 非法回落），避免把坏值写进 KV；
   * 2. 立即更新本地值，界面不必等跨进程写入；
   * 3. 同键写入串行排队，保证落库顺序与用户操作顺序一致；
   * 4. 写失败回滚到「最后一次确认落库」的值并上抛，由页面提示失败。
   *
   * 回滚条件：该键没有更新的乐观值排队。若用户连点，后一次写入才是最终意图，
   * 旧失败不应把界面弹回更早的值。
   */
  async function set(key: string, value: unknown): Promise<void> {
    const def = SETTINGS_BY_KEY[key]
    if (!def) {
      logger.warn(`[settings] unknown setting key ignored: ${key}`)
      return
    }
    if (state.resetting && state.resetDone) await state.resetDone
    const normalized = normalizeSetting(def, value)
    const seq = (state.writeSeq.get(def.key) ?? 0) + 1
    state.writeSeq.set(def.key, seq)

    state.values[def.key] = normalized
    state.error.value = ''
    state.errorKind.value = ''
    state.inFlight += 1
    state.saving.value = true

    const write = async (): Promise<void> => {
      try {
        await api.writeSetting(`${KV_PREFIX}${def.key}`, toSettingString(normalized))
        state.confirmed[def.key] = normalized
      } catch (e) {
        if (state.writeSeq.get(def.key) === seq) {
          // 回滚到「此刻」最后确认落库的值：同键更早的在途写入可能已经成功
          state.values[def.key] = state.confirmed[def.key] ?? def.fallback
        }
        state.error.value = errText(e)
        state.errorKind.value = 'save'
        logger.error(`[settings] write failed: key=${def.key} ${errText(e)}`)
        throw e
      } finally {
        state.inFlight = Math.max(0, state.inFlight - 1)
        state.saving.value = state.inFlight > 0
      }
    }

    const tail = state.writeChains.get(def.key) ?? Promise.resolve()
    const task = tail.then(write, write)
    // 队列尾吞掉失败，后一次写入仍能执行；本次 set 自己保留拒绝语义
    const chainTail = task.catch(() => undefined)
    state.writeChains.set(def.key, chainTail)
    void chainTail.finally(() => {
      if (state.writeChains.get(def.key) === chainTail) state.writeChains.delete(def.key)
    })
    return task
  }

  /**
   * 重置全部业务设置为默认值
   *
   * 逐项写入而非一次性批量：桥只有单键写面，批量语义由本域编排。
   * 开始前先等完在途写入，避免旧写入在重置后落地；任一项失败即中止并上抛
   * （部分重置比全不重置更难解释），已写入的不回滚。
   */
  async function reset(): Promise<void> {
    state.resetting = true
    let resolveDone!: () => void
    state.resetDone = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    state.saving.value = true
    state.error.value = ''
    state.errorKind.value = ''
    try {
      await Promise.all([...state.writeChains.values()])
      for (const def of ALL_SETTINGS) {
        await api.writeSetting(`${KV_PREFIX}${def.key}`, toSettingString(def.fallback))
        state.values[def.key] = def.fallback
        state.confirmed[def.key] = def.fallback
        state.writeSeq.set(def.key, (state.writeSeq.get(def.key) ?? 0) + 1)
      }
      logger.info('[settings] business settings reset to defaults')
    } catch (e) {
      state.error.value = errText(e)
      state.errorKind.value = 'save'
      logger.error(`[settings] reset failed: ${errText(e)}`)
      throw e
    } finally {
      state.resetting = false
      resolveDone()
      state.resetDone = null
      state.saving.value = state.inFlight > 0
    }
  }

  return {
    values: state.values,
    loading: state.loading,
    saving: state.saving,
    error: state.error,
    errorKind: state.errorKind,
    load,
    set,
    reset,
    t: ctx.i18n.t.bind(ctx.i18n),
    dialogs: ctx.dialogs,
    logger,
  }
}
