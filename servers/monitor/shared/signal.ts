/**
 * Runtime call-rate signal model (pure geometry for the Hero chart).
 *
 * Uses only real samples: rate = (callsTotal delta) / elapsed between adjacent
 * `monitor.snapshot` samples. Counter resets or sampling gaps break the line;
 * points stay in the unit square so the Canvas renderer can scale them to any
 * width/height without clipping.
 */
import { callRate } from "./format";
import type { RuntimeSample } from "./types";

export const SIGNAL_WINDOW_MS = 30_000;

/** Vertical padding as a fraction of the plot height (10px on Tauri's 150px plot). */
const Y_PAD = 10 / 150;

export interface SignalPoint {
  /** Horizontal position in 0..1 (right edge = now, left edge = 30s ago). */
  x: number;
  /** Vertical position in 0..1 (top edge = max rate, bottom edge = 0). */
  y: number;
  rate: number;
  trapDelta: number;
}

export interface SignalModel {
  segments: SignalPoint[][];
  latestPoint: SignalPoint | null;
  currentRate: number | null;
  peakRate: number | null;
  spanMs: number;
}

function toSignalPoint(previous: RuntimeSample, current: RuntimeSample, lastAt: number): SignalPoint | null {
  const elapsed = current.at - previous.at;
  const rate = callRate(previous.callsTotal, current.callsTotal, elapsed);
  if (rate === null) return null;
  const age = lastAt - current.at;
  if (age > SIGNAL_WINDOW_MS) return null;
  return {
    x: 1 - age / SIGNAL_WINDOW_MS,
    y: 0,
    rate,
    trapDelta: Math.max(0, current.trapsTotal - previous.trapsTotal),
  };
}

export function buildSignalModel(
  samples: readonly RuntimeSample[],
  intervalMs = 1000,
): SignalModel {
  const firstAt = samples[0]?.at ?? 0;
  const lastAt = samples[samples.length - 1]?.at ?? 0;
  const spanMs = Math.max(0, lastAt - firstAt);
  const gapMs = Math.max(5000, intervalMs * 5);

  const raw: Array<SignalPoint | null> = [];
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1];
    const current = samples[i];
    if (current.at - previous.at > gapMs) {
      raw.push(null);
      continue;
    }
    raw.push(toSignalPoint(previous, current, lastAt));
  }

  const rates = raw.filter((point): point is SignalPoint => point !== null).map((point) => point.rate);
  const peakRate = rates.length > 0 ? Math.max(...rates) : null;
  const currentRate = rates.length > 0 ? rates[rates.length - 1] : null;
  const maxRate = Math.max(1, ...rates);

  const scaled: Array<SignalPoint | null> = raw.map((point) =>
    point
      ? {
          ...point,
          y: Y_PAD + (1 - point.rate / maxRate) * (1 - Y_PAD * 2),
        }
      : null,
  );

  const segments: SignalPoint[][] = [];
  let current: SignalPoint[] = [];
  for (const point of scaled) {
    if (point) {
      current.push(point);
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) segments.push(current);

  let latestPoint: SignalPoint | null = null;
  for (let i = scaled.length - 1; i >= 0; i--) {
    const point = scaled[i];
    if (point) {
      latestPoint = point;
      break;
    }
  }

  return { segments, latestPoint, currentRate, peakRate, spanMs };
}
