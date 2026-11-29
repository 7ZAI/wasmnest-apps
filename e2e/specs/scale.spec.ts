/**
 * Scale（桌面端 · N 副本常驻的真实 GUI 容量探针）
 *
 * **不是手工跑的 spec**：由 `scripts/e2e-scale.mjs` 编排——staging = N 个
 * `com.wasmnest.scale.NN` 副本 + 1 个真 monitor 探针，tier 经
 * `WASMNEST_SCALE_TIER` 注入，证据目录经 `WASMNEST_SCALE_ARTIFACTS_DIR` 注入，
 * 每 tier 一次完整宿主生命周期（boot → 副本常驻 → 测量 → 落 JSON）。
 *
 * 测量面（本 spec 只**采证据 + 有效性断言**，不判卡顿——拐点判据是分析层，
 * 实跑后可校准，判据语义见 perf-tests 仓 ADR 0004）：
 * 1. **副本常驻**：经裸 IPC 通道（`window.__TAURI_INTERNALS__.invoke`，壳层
 *    npm 包同底层）走宿主真实命令面（`plugin_frontend_loader_session` →
 *    `plugin_preauthorize` → `plugin_activate`）逐副本真激活——与壳层卡片点击
 *    同一命令面，但不逐卡点击（逐卡打开会把 N 个前端面挂进保活，测的就不是
 *    「应用常驻」了）；副本 source = Wasm（随包信任域）免审批门。激活失败 =
 *    有效性失败，点名。
 * 2. **RAF 卡顿探测**：主屏 N 卡常驻下 `requestAnimationFrame` 采样 ≥10s，
 *    产出 {fps, 帧间隔 p95, >100ms 长帧占比, 最差帧}。
 * 3. **主屏应用卡**：数量必须恰为 N（副本 L3 进应用网格；探针 monitor 是
 *    internal-business 不进）——这是「宿主真的装了 N 个」的有效性锚点。
 * 4. **探针 monitor**：真实点击打开（服务管理页 → 服务卡）→ 面板就绪耗时；
 *    面板 DOM 读 KPI 与全插件内存合计（真实 IPC 链的宿主指标仪表）。
 *
 * 驱动层铁律（`harness/driver.ts` 头注释，踩过坑）：execute 回调外层变量带不
 * 进去（只有形参）；回调内**不定义具名内部函数**（打包器 `__name` 包装会在
 * 页面 ReferenceError——自递归 RAF 用对象属性挂载，不用 const 命名）；等状态
 * 不 sleep。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { browser } from '@wdio/globals'
import { text, waitFor, waitForHostReady } from '../harness/driver'
import { goHome, homeAppCards, openServiceApp } from '../harness/shell'
import { MONITOR_PLUGIN_ID, OVERVIEW_MEMORY, SELF_CARD } from '../pages/monitor'

const TIER = Number.parseInt(process.env.WASMNEST_SCALE_TIER || '', 10)
const ARTIFACTS_DIR = process.env.WASMNEST_SCALE_ARTIFACTS_DIR || ''
/** RAF 采样时长（秒）：handoff 方案下限 ≥10s；短了长帧占比抖动大 */
const RAF_SECONDS = 10

/** 宿主 IPC 裸通道的最小形状（Tauri v2 恒注入 `__TAURI_INTERNALS__`，见 @tauri-apps/api/core.js） */
interface TauriIntervals {
  __TAURI_INTERNALS__: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> }
}

/** 副本 id（与 runner 的 nn2 同一字面规则：两位零填充起于 01） */
function scaleId(n: number): string {
  return `com.wasmnest.scale.${String(n).padStart(2, '0')}`
}

/**
 * 分块激活副本（宿主真实命令面：preauthorize → activate）
 *
 * 为什么不用 `browser.tauri.execute`：宿主 `withGlobalTauri: false`（壳层用 npm 包
 * `@tauri-apps/api`，不挂 window.__TAURI__），tauri-service 的注入拿不到核心通道
 * （tier=1 冒烟实测报「window.__TAURI__ is not available」）；裸通道
 * `window.__TAURI_INTERNALS__.invoke` 恒在，与壳层 invoke 同一底层。
 *
 * 凭证纪律（tier=4 冒烟踩过）：`plugin_frontend_loader_session` 是**每页加载
 * 一次性签发**（wasm-core frontend_channel.rs `issue_loader_session`：重复取用
 * 直接报错，防插件前端事后自取）——所以这里**整页只取一次**传给各块复用；
 * 激活完成后调用方必须 reload 页面（`on_page_load` 钩子重置会话），否则壳层
 * 自己的 `ensureHostCredential` 拿不到凭证，所有管理命令链全断（表现为点卡
 * 不路由 + host.internal toast）。
 *
 * 为什么分块：WebDriver script timeout 未放宽（默认 30s），128 个一整块会撞上限；
 * 块内串行激活，块间由 Node 侧循环推进。
 */
async function activateReplicas(
  ids: string[],
): Promise<{ ok: string[]; failed: Array<{ id: string; error: string }> }> {
  const credential = await browser.execute(() => {
    const intl = (window as unknown as TauriIntervals).__TAURI_INTERNALS__
    return (async () => (await intl.invoke('plugin_frontend_loader_session')) as string)()
  })
  const CHUNK = 8
  const ok: string[] = []
  const failed: Array<{ id: string; error: string }> = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const res = await browser.execute(
      (chunk: string[], cred: string) => {
        const intl = (window as unknown as TauriIntervals).__TAURI_INTERNALS__
        return (async () => {
          const ok: string[] = []
          const failed: Array<{ id: string; error: string }> = []
          for (const id of chunk) {
            try {
              await intl.invoke('plugin_preauthorize', { pluginId: id, credential: cred })
              await intl.invoke('plugin_activate', { pluginId: id, credential: cred })
              ok.push(id)
            } catch (e) {
              failed.push({ id, error: (e as { message?: string })?.message ?? JSON.stringify(e) })
            }
          }
          return { ok, failed }
        })()
      },
      ids.slice(i, i + CHUNK),
      credential,
    )
    ok.push(...res.ok)
    failed.push(...res.failed)
  }
  return { ok, failed }
}

interface ScaleResult {
  tier: number
  startedAt: string
  finishedAt: string
  activation: { requested: number; ok: number; failed: Array<{ id: string; error: string }> }
  raf: { seconds: number; fps: number; p95Ms: number; longFrameRatio: number; maxMs: number } | null
  cards: {
    count: number
    expected: number
    domNodes: number
    sampleNames: string[]
  } | null
  monitor: {
    openMs: number
    kpiPlugins: string | null
    overviewMemory: string | null
    selfState: string | null
    metricsAvailable: boolean
  } | null
  env: { viewport: unknown; userAgent: string } | null
  /** 非 null = 证据不完整（说明哪段没跑到）；跑完全部测量才清 null */
  error: string | null
}

const result: ScaleResult = {
  tier: Number.isNaN(TIER) ? -1 : TIER,
  startedAt: new Date().toISOString(),
  finishedAt: '',
  activation: { requested: TIER || 0, ok: 0, failed: [] },
  raf: null,
  cards: null,
  monitor: null,
  env: null,
  error: 'incomplete（spec 未跑完全部测量段）',
}

/** 采集结果写盘（after 里跑：中途失败也留已采到的证据，不静默丢现场） */
function flushResult(): void {
  if (!ARTIFACTS_DIR || result.tier <= 0) return
  result.finishedAt = new Date().toISOString()
  mkdirSync(ARTIFACTS_DIR, { recursive: true })
  writeFileSync(join(ARTIFACTS_DIR, `tier-${result.tier}.json`), JSON.stringify(result, null, 2))
}

describe('Scale（桌面端 · N 副本常驻容量）', () => {
  before(async function () {
    if (Number.isNaN(TIER) || TIER <= 0) {
      throw new Error(
        'WASMNEST_SCALE_TIER 未注入或非法：本 spec 由 scripts/e2e-scale.mjs 编排，不要手工跑',
      )
    }
    this.timeout(300_000)
    await waitForHostReady()

    // 副本常驻：宿主真实命令面逐副本激活（见 activateReplicas 注释的通道与分块依据）
    const activation = await activateReplicas(
      Array.from({ length: TIER }, (_, i) => scaleId(i + 1)),
    )
    result.activation = {
      requested: TIER,
      ok: activation.ok.length,
      failed: activation.failed,
    }
    if (activation.failed.length > 0) {
      throw new Error(
        `副本激活失败 ${activation.failed.length}/${TIER}（前 5 条）：${JSON.stringify(
          activation.failed.slice(0, 5),
        )}`,
      )
    }
    // 裸激活消费了 loader 会话的 one-shot 签发（见 activateReplicas 注释）：
    // reload 让 on_page_load 钩子重置会话，壳层重启后懒取自己的凭证。宿主侧
    // 激活是进程级状态，不随页面卸载——副本常驻不受影响。
    await browser.execute(() => window.location.reload())
    await waitForHostReady()
    await goHome()
  })

  after(() => {
    flushResult()
  })

  it('主屏 N 个副本卡全部在场（有效性锚点）', async function () {
    this.timeout(30_000)
    await goHome()
    const cards = await homeAppCards()
    // 注意：WASMNEST_PLUGINS_DIR 是**叠加**在宿主随包内置应用之上（loader.rs：
    // 内置插件来自 resources 目录，与本扫描路径无关），所以应用网格 = N 副本 +
    // 内置业务应用（如 BedCode / File Transfer），不是恰 N 张卡。锚点改为
    // 「N 个副本逐一点名在场」；总数与内置数照实入证据，拐点自变量 = 副本数。
    const expectedNames = Array.from({ length: TIER }, (_, i) => `Scale ${String(i + 1).padStart(2, '0')}`)
    const present = new Set(cards.map((c) => c.name))
    const missing = expectedNames.filter((n) => !present.has(n))
    result.cards = {
      count: cards.length,
      expected: TIER,
      domNodes: await browser.execute(() => {
        const grid = document.querySelector('[role="list"]')
        return grid ? grid.querySelectorAll('*').length : 0
      }),
      sampleNames: [...cards.slice(0, 3), ...cards.slice(-3)].map((c) => c.name),
    }
    if (missing.length > 0) {
      throw new Error(
        `主屏缺副本卡 ${missing.length}/${TIER}：${JSON.stringify(missing.slice(0, 5))}；` +
          `当前网格：${JSON.stringify(cards.slice(0, 8).map((c) => c.name))}`,
      )
    }
  })

  it(`主屏 RAF 卡顿探测（${RAF_SECONDS}s 采样）`, async function () {
    this.timeout((RAF_SECONDS + 20) * 1000)
    await goHome()

    // 自包含采样：自递归回调挂在对象属性上（不定义具名函数，见文件头铁律）
    const intervals = await browser.executeAsync((seconds: number, done) => {
      const samples: number[] = []
      let last = performance.now()
      const deadline = last + seconds * 1000
      const loop = { tick: null as null | ((now: number) => void) }
      loop.tick = (now: number) => {
        samples.push(now - last)
        last = now
        if (now < deadline) {
          requestAnimationFrame(loop.tick!)
        } else {
          done(samples)
        }
      }
      requestAnimationFrame(loop.tick!)
    }, RAF_SECONDS)
    // 首帧间隔含探测启动间隙，剔除后统计
    const valid = intervals.slice(1)
    const sorted = [...valid].sort((a, b) => a - b)
    const p95 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
    const longFrames = valid.filter((d) => d > 100)
    result.raf = {
      seconds: RAF_SECONDS,
      fps: Math.round((valid.length / RAF_SECONDS) * 10) / 10,
      p95Ms: Math.round(p95 * 100) / 100,
      longFrameRatio: valid.length
        ? Math.round((longFrames.length / valid.length) * 10000) / 10000
        : 0,
      maxMs: sorted.length ? Math.round(sorted[sorted.length - 1]! * 100) / 100 : 0,
    }
  })

  it('探针 monitor：真实点击打开 → 面板就绪耗时 + 宿主指标读数', async function () {
    this.timeout(120_000)
    await goHome()
    const t0 = Date.now()
    await openServiceApp(MONITOR_PLUGIN_ID, '/monitor')
    await waitFor('monitor-kpi-plugins')
    await waitFor(SELF_CARD)
    const openMs = Date.now() - t0

    const selfState = await browser.execute((id: string) => {
      const el = document.querySelector(`[data-testid="monitor-plugin-${id}"]`)
      return el ? el.getAttribute('data-state') : null
    }, MONITOR_PLUGIN_ID)
    const overviewMemory = await text(OVERVIEW_MEMORY)

    result.monitor = {
      openMs,
      kpiPlugins: await text('monitor-kpi-plugins'),
      overviewMemory,
      selfState,
      metricsAvailable:
        (await browser.execute((id: string) => {
          const el = document.querySelector(`[data-testid="monitor-plugin-${id}"]`)
          return el ? el.getAttribute('data-metrics-available') : null
        }, MONITOR_PLUGIN_ID)) === 'true',
    }
    // 有效性：探针打开后应落运行态（指标链路活着），内存合计有文案
    if (selfState !== 'running') {
      throw new Error(
        `探针 monitor 未落运行态：data-state=${selfState}（副本常驻口径失效，证据不可用）`,
      )
    }
    if (!overviewMemory || overviewMemory.length === 0) {
      throw new Error('全插件内存合计无文案（真实 IPC 链没读到指标）')
    }
    result.env = await browser.execute(() => ({
      viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
      userAgent: navigator.userAgent,
    }))
    result.error = null

    // 拐点证据里的关键读数打一行，便于盯日志不翻 JSON
    console.log(
      `[scale] tier=${TIER}: cards=${result.cards?.count} fps=${result.raf?.fps} ` +
        `p95=${result.raf?.p95Ms}ms longFrame=${result.raf?.longFrameRatio} ` +
        `open=${openMs}ms mem=${overviewMemory} kpiPlugins=${result.monitor.kpiPlugins}`,
    )
  })
})
