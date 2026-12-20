/**
 * Latency Bench 纯逻辑与样本模型（NSH 界面 / 无头测试共用）
 *
 * 不依赖 NSH 运行时：测量档、回显模式、载荷缓存、UTF-8 字节口径、耗时格式化与
 * 模块级样本记录器都在这里，界面与测试直接复用同一套口径。
 */

/** 测量档（bytes = UTF-8 字节；0 = bench.noop 命令分发地板，与回显模式无关） */
export const SIZES = [
  { id: "0", label: "0 B (noop)", bytes: 0 },
  { id: "1kb", label: "1 KB", bytes: 1024 },
  { id: "16kb", label: "16 KB", bytes: 16 * 1024 },
  { id: "128kb", label: "128 KB", bytes: 128 * 1024 },
  { id: "1mb", label: "1 MB", bytes: 1024 * 1024 },
  { id: "4mb", label: "4 MB", bytes: 4 * 1024 * 1024 },
  { id: "8mb", label: "8 MB", bytes: 8 * 1024 * 1024 },
] as const;

export type SizeSpec = (typeof SIZES)[number];
export type SizeId = SizeSpec["id"];

/** 回显模式：ack = 下行小应答（测上行 + 命令执行）；full = 下行同体积（测双向） */
export const MODES = [
  { id: "ack", label: "ack（小应答）" },
  { id: "full", label: "full（同体积回显）" },
] as const;

export type ModeId = (typeof MODES)[number]["id"];
export type RunMode = ModeId | "noop";

export interface BenchRun {
  seq: number;
  sizeId: SizeId;
  sizeLabel: string;
  bytes: number;
  mode: RunMode;
  ok: boolean;
  /** 页内计时（performance.now，ms）：tClick = 点击 handler 进入，tResp = 应答落手，tDone = 渲染完成 */
  tClick?: number;
  tResp?: number;
  tDone?: number;
  /** guest 回的载荷字节数 / FNV-1a 64 校验（hex；供断言回环没丢字节） */
  len?: number;
  hash?: string;
  error?: string;
}

/** 测量档与回显模式按 id 查找（未知 id 返回 undefined，不猜默认值） */
export function sizeById(id: string): SizeSpec | undefined {
  return SIZES.find((size) => size.id === id);
}

/**
 * UTF-8 字节长度（不依赖 TextEncoder / Buffer；NSH TSX 的标准模块白名单里只有
 * `buffer`，纯逻辑层保持零导入，测试可直接在任意宿主跑）。
 */
export function payloadByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** 载荷缓存（生成在计时区间之外，构造成本不进测量） */
const payloadCache = new Map<number, string>();

export function payloadOf(bytes: number): string {
  if (bytes <= 0) return "";
  let payload = payloadCache.get(bytes);
  if (payload === undefined) {
    payload = "a".repeat(bytes);
    payloadCache.set(bytes, payload);
  }
  return payload;
}

/** 清空载荷缓存（测试用；避免全局缓存影响内存断言） */
export function clearPayloadCache(): void {
  payloadCache.clear();
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return String(ms);
  return ms >= 100 ? Math.round(ms).toString() : Math.round(ms * 10) / 10 + "";
}

export function toHex(value: number): string {
  // FNV-1a 64 可能是超过 2^53 的 JSON number；按既有口径转 16 进制字符串。
  // 大整数在 JS number 上会损失低位精度——只作记录，不作 E2E 硬门禁。
  return value.toString(16);
}

/** `bench.echo` 应答的完整性元数据视图（形状不符时字段为 undefined，不伪造 0） */
export function echoMeta(response: unknown): { len?: number; hash?: string } {
  if (!response || typeof response !== "object") return {};
  const raw = response as { len?: unknown; hash?: unknown };
  const len = typeof raw.len === "number" ? raw.len : undefined;
  const hash =
    typeof raw.hash === "number"
      ? toHex(raw.hash)
      : typeof raw.hash === "string"
        ? raw.hash
        : undefined;
  return { len, hash };
}

/** 结果行主文案：成功行显示三段耗时，失败行显示错误原因（不伪装成功） */
export function describeRun(record: BenchRun): string {
  if (!record.ok) return `失败：${record.error ?? "未知错误"}`;
  const click = record.tClick ?? 0;
  const resp = record.tResp ?? click;
  const done = record.tDone ?? resp;
  return `命令 ${formatDuration(resp - click)} ms · 渲染 ${formatDuration(done - resp)} ms · 全环 ${formatDuration(done - click)} ms`;
}

/** 结果行头部：`#序号 · 档位 · 模式` */
export function describeRunKey(record: BenchRun): string {
  return `#${record.seq} · ${record.sizeLabel} · ${record.mode}`;
}

/**
 * 原始样本记录器（模块级单例；对应旧实现挂在 `window.__benchRuns` 的数组）。
 *
 * 每次运行追加一条记录；界面只展示，不做统计。E2E / 无头测试与后续度量可读
 * `benchRecorder.runs`，或经 `onRecord` 注入钩子接收新记录。
 */
export class BenchRecorder {
  private seq = 0;
  readonly runs: BenchRun[] = [];
  private listeners: Array<(record: BenchRun) => void> = [];

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  push(record: BenchRun): void {
    this.runs.push(record);
    for (const listener of this.listeners) listener(record);
  }

  onRecord(listener: (record: BenchRun) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((item) => item !== listener);
    };
  }

  /** 仅供测试 / 新会话隔离：清空序列与序号 */
  reset(): void {
    this.seq = 0;
    this.runs.length = 0;
  }
}

export const benchRecorder = new BenchRecorder();
