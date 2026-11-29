/**
 * Latency Bench（桌面端 · 前端全环时延测量）
 *
 * 测「前端点击 → wasm(rust) 命令执行 → 返回前端 → 前端响应完成」的完整耗时，
 * 在不同参数体积档（0 B / 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB）与回显
 * 模式（ack = 下行小应答 / full = 下行同体积）下采样。
 *
 * 测量语义：
 * - **真实点击驱动**：每条样本 = 一次真实 `element.click()`；页内
 *   `performance.now` 三点计时（tClick = handler 进入 / tResp = 应答落手 /
 *   tDone = 状态提交后双 rAF 渲染 flush），原始序列由 app 挂在
 *   `window.__benchRuns`，本 spec 只做驱动 + 聚合（单一事实源 = 原始序列）。
 * - **顺序驱动，不并发**：等上一条样本落定（tDone 或 error 出现）才点下一条
 *   ——本测量回答「一次点击多久完成」，不是吞吐。
 * - **预热不计入**：每模式先跑 1 条 1 KB 预热（首条含通道令牌签发等一次性
 *   成本），聚合时按 warmup 标记剔除。
 * - **完整性锚点**：echo 应答的 `len` 必须等于载荷字节数（回环没丢字节的
 *   fail-visible 检查；hash 由 guest 计算，前端不重算）。
 *
 * 判据纪律：只断结构、状态与完整性；时延数值本身不做门禁（记录进 JSON，
 * 数量级评估在报告层，与 perf-tests bridge A1/A2 无头矩阵互证）。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { browser } from '@wdio/globals'
import { click, waitFor, waitForHostReady } from '../harness/driver'
import { openApp } from '../harness/shell'

const APP_NAME = 'Latency Bench'
const ARTIFACTS_DIR =
  process.env.WASMNEST_BENCH_ARTIFACTS_DIR ||
  join(resolve(process.cwd()), 'e2e', 'artifacts', 'latency')
/** ack / noop 每档样本数（与 perf-harness「5 次取中位」口径一致） */
const ITERS_LIGHT = 5
/** full 模式下行同体积，大档更贵；样本数降到 3 控时长 */
const ITERS_FULL = 3

/** 测量档（与 BenchView.vue 的 SIZES 逐字同形；0 = bench.noop 地板） */
const SIZES = [
  { id: '0', label: '0 B (noop)', bytes: 0 },
  { id: '1kb', label: '1 KB', bytes: 1024 },
  { id: '16kb', label: '16 KB', bytes: 16 * 1024 },
  { id: '128kb', label: '128 KB', bytes: 128 * 1024 },
  { id: '1mb', label: '1 MB', bytes: 1024 * 1024 },
  { id: '4mb', label: '4 MB', bytes: 4 * 1024 * 1024 },
  { id: '8mb', label: '8 MB', bytes: 8 * 1024 * 1024 },
] as const

type ModeId = 'ack' | 'full'

/** window.__benchRuns 的单条原始记录形状（app BenchView.vue 同形声明） */
interface BenchRun {
  seq: number
  sizeId: string
  sizeLabel: string
  bytes: number
  mode: ModeId | 'noop'
  ok: boolean
  tClick?: number
  tResp?: number
  tDone?: number
  len?: number
  hash?: string
  error?: string
}

interface StageStats {
  median: number
  p95: number
  max: number
}

interface Aggregate {
  mode: ModeId | 'noop'
  sizeId: string
  bytes: number
  samples: number
  /** call = 点击→应答；render = 应答→渲染完成；total = 全环（毫秒） */
  callMs: StageStats | null
  renderMs: StageStats | null
  totalMs: StageStats | null
}

/** 读 window.__benchRuns（app 侧模块级序列；未初始化返回空） */
function readRuns(): Promise<BenchRun[]> {
  return browser.execute(
    () => (window as unknown as { __benchRuns?: BenchRun[] }).__benchRuns ?? [],
  )
}

/** 切回显模式并等选中态生效（等状态不 sleep） */
async function selectMode(mode: ModeId): Promise<void> {
  await click(`bench-mode-${mode}`)
  await browser.waitUntil(
    async () =>
      (await browser.execute(
        (m: string) =>
          document
            .querySelector(`[data-testid="bench-mode-${m}"]`)
            ?.getAttribute('aria-pressed') === 'true',
        mode,
      )),
    { timeout: 5_000, interval: 120, timeoutMsg: `切到 ${mode} 模式超时` },
  )
}

/**
 * 真实点击一次测量档并等样本落定（顺序驱动：上一条没落定不会点下一条）
 *
 * 落定判据 = window.__benchRuns 里比点击前更新的记录出现 tDone 或 error
 * （app 在渲染 flush 后才写 tDone，等它 = 等到了「前端响应完成」）。
 */
async function runOnce(sizeId: string, expectedLen: number): Promise<BenchRun> {
  const beforeSeq = (await readRuns()).reduce((m, r) => Math.max(m, r.seq), 0)
  await click(`bench-run-${sizeId}`)
  await browser.waitUntil(
    async () => {
      const fresh = (await readRuns()).find((r) => r.seq > beforeSeq)
      return fresh !== undefined && (fresh.tDone !== undefined || fresh.error !== undefined)
    },
    {
      timeout: 90_000,
      interval: 120,
      timeoutMsg: `档位 ${sizeId} 的测量样本 90s 内未落定（点击后无 tDone / error）`,
    },
  )
  const fresh = (await readRuns()).find((r) => r.seq > beforeSeq)
  if (!fresh) throw new Error(`档位 ${sizeId} 落定后找不到新样本（不可达）`)
  // 完整性锚点：echo 应答 len 必须等于载荷字节数（noop 无 len，跳过）
  if (fresh.ok && expectedLen > 0 && fresh.len !== expectedLen) {
    throw new Error(`回环丢字节：档位 ${sizeId} 期望 len=${expectedLen}，guest 回 ${fresh.len}`)
  }
  return fresh
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!
}

function round3(ms: number): number {
  return Math.round(ms * 1000) / 1000
}

/** 对一组已完成样本做三段聚合（call / render / total，见 Aggregate 注释） */
function aggregate(
  mode: ModeId | 'noop',
  sizeId: string,
  bytes: number,
  samples: BenchRun[],
): Aggregate {
  const stats = (pick: (r: BenchRun) => number | undefined): StageStats | null => {
    const vals = samples.map(pick).filter((v): v is number => v !== undefined)
    if (vals.length === 0) return null
    const sorted = [...vals].sort((a, b) => a - b)
    return {
      median: round3(sorted[Math.floor(sorted.length / 2)]!),
      p95: round3(percentile(sorted, 0.95)),
      max: round3(sorted[sorted.length - 1]!),
    }
  }
  return {
    mode,
    sizeId,
    bytes,
    samples: samples.length,
    callMs: stats((r) =>
      r.tClick !== undefined && r.tResp !== undefined ? r.tResp - r.tClick : undefined,
    ),
    renderMs: stats((r) =>
      r.tResp !== undefined && r.tDone !== undefined ? r.tDone - r.tResp : undefined,
    ),
    totalMs: stats((r) =>
      r.tClick !== undefined && r.tDone !== undefined ? r.tDone - r.tClick : undefined,
    ),
  }
}

describe('Latency Bench（桌面端 · 前端全环时延）', () => {
  beforeEach(async function () {
    this.timeout(60_000)
    await waitForHostReady()
    await openApp(APP_NAME)
    await waitFor('bench-view')
  })

  it('全环时延矩阵：ack/full × 多档体积，JSON 证据落盘', async function () {
    this.timeout(600_000)

    // 预热：每模式 1 条 1 KB（首条含通道令牌签发等一次性成本），聚合剔除
    await runOnce('1kb', 1024) // ack（默认模式）
    await selectMode('full')
    await runOnce('1kb', 1024)
    await selectMode('ack')

    // 矩阵：noop（与模式无关，跑一组）→ ack 全档 → full 全档
    const noopSamples: BenchRun[] = []
    for (let i = 0; i < ITERS_LIGHT; i++) {
      noopSamples.push(await runOnce('0', 0))
    }
    const ackSamples: BenchRun[] = []
    for (const size of SIZES.filter((s) => s.bytes > 0)) {
      for (let i = 0; i < ITERS_LIGHT; i++) {
        ackSamples.push(await runOnce(size.id, size.bytes))
      }
    }
    await selectMode('full')
    const fullSamples: BenchRun[] = []
    for (const size of SIZES.filter((s) => s.bytes > 0)) {
      for (let i = 0; i < ITERS_FULL; i++) {
        fullSamples.push(await runOnce(size.id, size.bytes))
      }
    }

    // 聚合（warmup 留在 window.__benchRuns 里但不进样本组）+ 落盘
    const measured = [...noopSamples, ...ackSamples, ...fullSamples]
    const aggregateAll = (
      mode: ModeId | 'noop',
      samples: BenchRun[],
    ): Aggregate[] =>
      mode === 'noop'
        ? [aggregate('noop', '0', 0, samples.filter((r) => r.ok))]
        : SIZES.filter((s) => s.bytes > 0).map((s) =>
            aggregate(
              mode,
              s.id,
              s.bytes,
              samples.filter((r) => r.sizeId === s.id && r.ok),
            ),
          )
    const aggregates: Aggregate[] = [
      ...aggregateAll('noop', noopSamples),
      ...aggregateAll('ack', ackSamples),
      ...aggregateAll('full', fullSamples),
    ]
    const failed = measured.filter((r) => !r.ok)
    const report = {
      finishedAt: new Date().toISOString(),
      env: await browser.execute(() => ({
        userAgent: navigator.userAgent,
        viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
      })),
      config: { itersLight: ITERS_LIGHT, itersFull: ITERS_FULL, warmupsPerMode: 1 },
      totals: {
        runs: measured.length,
        ok: measured.filter((r) => r.ok).length,
        failed: failed.length,
      },
      failures: failed.map((r) => ({ sizeId: r.sizeId, mode: r.mode, error: r.error })),
      aggregates,
      rawRuns: measured,
    }
    mkdirSync(ARTIFACTS_DIR, { recursive: true })
    const file = join(
      ARTIFACTS_DIR,
      `latency-bench-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    )
    writeFileSync(file, JSON.stringify(report, null, 2))

    // 有效性收口：失败样本必须为 0（有失败 = 命令面 / 载荷档有坏档，证据不可用）
    if (failed.length > 0) {
      throw new Error(
        `${failed.length} 条样本失败：${JSON.stringify(
          failed.slice(0, 5).map((r) => `${r.mode}/${r.sizeId}: ${r.error?.slice(0, 120)}`),
        )}`,
      )
    }
    console.log(`[bench] 证据落盘：${file}`)
    for (const a of aggregates) {
      if (a.samples === 0) continue
      console.log(
        `[bench] ${a.mode}/${a.sizeId}: n=${a.samples} call=${a.callMs?.median}ms ` +
          `render=${a.renderMs?.median}ms total=${a.totalMs?.median}ms (p95 ${a.totalMs?.p95})`,
      )
    }
  })
})
