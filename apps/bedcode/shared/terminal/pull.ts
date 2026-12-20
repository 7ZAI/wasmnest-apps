/**
 * 终端输出拉取策略与 UTF-8 边界解码（纯逻辑）。
 *
 * 轮询是输出正确性的唯一真源；`session:output-available` 只做提前唤醒。
 * `TerminalRef.write` 只接受字符串，因此字节流必须按 UTF-8 边界解码：跨分片
 * 的多字节序列保留到下一片，不能产生替换字符或丢字节。
 */

export const OUTPUT_FETCH_BATCH_BYTES = 16 * 1024;
export const OUTPUT_PULL_MAX_BATCHES = 4;
export const OUTPUT_PULL_INTERVAL_MS = 50;
export const OUTPUT_IDLE_INTERVAL_MS = 250;
export const OUTPUT_IDLE_THRESHOLD = 5;
export const OUTPUT_PULL_MAX_FAILURES = 5;
export const OUTPUT_THROTTLE_BACKOFF_MS = 200;
export const ACK_BYTES_THRESHOLD = 64 * 1024;
export const ACK_MAX_IDLE_MS = 250;
export const TERMINAL_SCROLLBACK = 10_000;

export function nextIdleStreak(idleStreak: number, hasMore: boolean): number {
  return hasMore ? 0 : idleStreak + 1;
}

export function decidePollIntervalMs(input: {
  idleStreak: number;
  hasMore: boolean;
  parked?: boolean;
}): number {
  if (input.parked) return OUTPUT_PULL_INTERVAL_MS;
  if (input.hasMore) return OUTPUT_PULL_INTERVAL_MS;
  return input.idleStreak >= OUTPUT_IDLE_THRESHOLD
    ? OUTPUT_IDLE_INTERVAL_MS
    : OUTPUT_PULL_INTERVAL_MS;
}

export interface Utf8StreamDecoder {
  /** 解码一片字节；不完整的尾序列留到下一次 push。 */
  push(bytes: Uint8Array | number[]): string;
  /** 冲刷剩余字节（流结束时使用；孤立的不完整序列会按标准替换字符处理）。 */
  flush(): string;
}

/**
 * 增量 UTF-8 解码器。
 *
 * 用平台 `TextDecoder` 的 `stream: true`：它按 UTF-8 多字节边界保留不完整
 * 序列，直到下一片补齐。单测覆盖中文与 4 字节 emoji 被任意切分的场景。
 */
export function createUtf8StreamDecoder(): Utf8StreamDecoder {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return {
    push(bytes: Uint8Array | number[]): string {
      if (!bytes || bytes.length === 0) return "";
      const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      return decoder.decode(view, { stream: true });
    },
    flush(): string {
      return decoder.decode();
    },
  };
}

/** 终端状态展示语义。 */
export function isLiveSessionStatus(status: string): boolean {
  return status !== "stopped" && status !== "error";
}