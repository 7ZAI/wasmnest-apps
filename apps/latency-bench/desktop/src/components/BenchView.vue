<template>
  <div class="bench" data-testid="bench-view">
    <header class="head">
      <h1>Latency Bench</h1>
      <p class="note">
        点击 → wasm(rust) 命令 → 返回 → 渲染完成 的全环时延；页内
        performance.now 计时，原始序列在 window.__benchRuns。
      </p>
    </header>

    <section class="controls">
      <div class="modes" role="radiogroup" aria-label="回显模式">
        <button
          v-for="m in MODES"
          :key="m.id"
          type="button"
          :data-testid="`bench-mode-${m.id}`"
          :class="{ on: mode === m.id }"
          :aria-pressed="mode === m.id"
          :disabled="running"
          @click="mode = m.id"
        >
          {{ m.label }}
        </button>
      </div>
      <div class="sizes" aria-label="载荷体积档">
        <button
          v-for="s in SIZES"
          :key="s.id"
          type="button"
          :data-testid="`bench-run-${s.id}`"
          :disabled="running"
          @click="run(s)"
        >
          {{ s.label }}
        </button>
      </div>
    </section>

    <section class="out" data-testid="bench-results">
      <div v-if="rows.length === 0" class="empty">尚未运行：点任意体积档开始</div>
      <div
        v-for="r in rows"
        :key="r.seq"
        class="row"
        data-testid="bench-result-row"
        :data-seq="r.seq"
        :data-mode="r.mode"
        :data-size="r.sizeId"
        :data-ok="r.ok"
      >
        <span class="k">{{ r.sizeLabel }} · {{ r.mode }}</span>
        <span v-if="r.ok" class="v">
          命令 {{ fmt(r.tResp! - r.tClick!) }} ms · 渲染 {{ fmt(r.tDone! - r.tResp!) }} ms ·
          全环 <b>{{ fmt(r.tDone! - r.tClick!) }} ms</b>
        </span>
        <span v-else class="err">失败：{{ r.error }}</span>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * BenchView — 前端全环时延测量面板
 *
 * 每次点击 = 一次完整测量：tClick（handler 进入）→ appInvoke 出站 → 宿主分派
 * → wasm guest（noop / echo）→ 应答回前端（tResp）→ 状态更新 → 双 rAF 等渲染
 * 管线 flush（tDone）。三段各自记录，E2E 只读 window.__benchRuns 原始序列做
 * 聚合（本组件不做统计，单一事实源 = 原始序列）。
 *
 * 载荷在计时区间外生成并缓存（构造 8MB 字符串的成本不进测量）；测量语义
 * 从简：每档每次点击一条记录，重复取中位由 E2E 聚合层负责。
 */
import { inject, ref } from 'vue'
import type { BenchAppContext } from '../appContext'

/** 测量档（bytes = UTF-8 字节；0 = bench.noop 命令分发地板，与回显模式无关） */
const SIZES = [
  { id: '0', label: '0 B (noop)', bytes: 0 },
  { id: '1kb', label: '1 KB', bytes: 1024 },
  { id: '16kb', label: '16 KB', bytes: 16 * 1024 },
  { id: '128kb', label: '128 KB', bytes: 128 * 1024 },
  { id: '1mb', label: '1 MB', bytes: 1024 * 1024 },
  { id: '4mb', label: '4 MB', bytes: 4 * 1024 * 1024 },
  { id: '8mb', label: '8 MB', bytes: 8 * 1024 * 1024 },
] as const

/** 回显模式：ack = 下行小应答（测上行 + 命令执行）；full = 下行同体积（测双向） */
const MODES = [
  { id: 'ack', label: 'ack（小应答）' },
  { id: 'full', label: 'full（同体积回显）' },
] as const

type ModeId = (typeof MODES)[number]['id']
type SizeId = (typeof SIZES)[number]['id']

interface BenchRun {
  seq: number
  sizeId: SizeId
  sizeLabel: string
  bytes: number
  mode: ModeId | 'noop'
  ok: boolean
  /** 页内计时（performance.now，ms）：tClick = 点击 handler 进入，tResp = 应答落手，tDone = 渲染完成 */
  tClick?: number
  tResp?: number
  tDone?: number
  /** guest 回的载荷字节数 / FNV-1a 64 校验（hex；E2E 断言回环没丢字节用） */
  len?: number
  hash?: string
  error?: string
}

const ctx = inject<BenchAppContext>('pluginContext')!

const mode = ref<ModeId>('ack')
const running = ref(false)
const rows = ref<BenchRun[]>([])
let seq = 0

/** 全量原始序列（模块级：保活重进不丢；E2E 的唯一读取面） */
const allRuns: BenchRun[] = []

/** 载荷缓存（生成在计时区间之外，构造成本不进测量） */
const payloadCache = new Map<number, string>()
function payloadOf(bytes: number): string {
  let p = payloadCache.get(bytes)
  if (p === undefined) {
    p = 'a'.repeat(bytes)
    payloadCache.set(bytes, p)
  }
  return p
}

/** 双 rAF：状态更新已进渲染管线（首 rAF 在绘制前回调，次 rAF 在下一帧） */
function afterRender(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

function fmt(ms: number): string {
  return ms >= 100 ? Math.round(ms).toString() : Math.round(ms * 10) / 10 + ''
}

async function run(size: (typeof SIZES)[number]): Promise<void> {
  if (running.value) return
  running.value = true
  const isNoop = size.bytes === 0
  const runMode: BenchRun['mode'] = isNoop ? 'noop' : mode.value
  const record: BenchRun = {
    seq: ++seq,
    sizeId: size.id,
    sizeLabel: size.label,
    bytes: size.bytes,
    mode: runMode,
    ok: false,
  }
  try {
    // 载荷在计时区间外就绪
    const payload = isNoop ? '' : payloadOf(size.bytes)
    record.tClick = performance.now()
    const res = isNoop
      ? await ctx.commands.execute('bench.noop')
      : await ctx.commands.execute('bench.echo', { mode: mode.value, payload })
    record.tResp = performance.now()
    const meta = (res ?? {}) as { len?: number; hash?: number }
    record.len = meta.len
    record.hash = meta.hash !== undefined ? meta.hash.toString(16) : undefined
    record.ok = true
    rows.value = [record, ...rows.value]
    // 状态已提交 → 等渲染管线 flush 再取 tDone
    await afterRender()
    record.tDone = performance.now()
  } catch (e) {
    record.error = String(e)
    rows.value = [record, ...rows.value]
  } finally {
    rows.value = [...rows.value]
    allRuns.push(record)
    ;(window as unknown as { __benchRuns: BenchRun[] }).__benchRuns = allRuns
    running.value = false
  }
}
</script>

<style scoped>
.bench {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 18px;
  color: var(--shell-text, #e8e6e1);
  font-size: 13px;
}
.head h1 {
  font-size: 16px;
  margin: 0 0 4px;
}
.note {
  color: #9aa3ad;
  margin: 0;
}
.controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.modes,
.sizes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
button {
  background: #232a32;
  color: inherit;
  border: 1px solid #39434e;
  border-radius: 8px;
  padding: 7px 12px;
  cursor: pointer;
  font-size: 12.5px;
}
button.on {
  border-color: #ffd166;
  color: #ffd166;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
.out {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid #2a333d;
  padding-top: 10px;
}
.empty {
  color: #9aa3ad;
}
.row {
  display: flex;
  gap: 10px;
  align-items: baseline;
}
.row .k {
  color: #9aa3ad;
  min-width: 150px;
}
.row .err {
  color: #ff8a80;
}
</style>
