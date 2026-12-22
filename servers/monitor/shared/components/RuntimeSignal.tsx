import type { Accessor } from "nsh";
import { Canvas, computed, Text, token, View, type CanvasRenderingContext2D } from "nsh";
import { callRate, formatNumber } from "../format";
import type { Translate } from "../i18n";
import type { RuntimeSample } from "../types";

const WINDOW_MS = 30_000;
const PAD = 10;

interface Point {
  x: number;
  y: number;
  rate: number;
  trapDelta: number;
}

export function RuntimeSignal(props: {
  samples: Accessor<RuntimeSample[]>;
  intervalMs?: number;
  t: Translate;
}) {
  const t = props.t;
  const intervalMs = () => props.intervalMs ?? 1000;
  const firstAt = computed(() => props.samples()[0]?.at ?? 0);
  const lastAt = computed(() => {
    const list = props.samples();
    return list[list.length - 1]?.at ?? 0;
  });
  const spanMs = computed(() => Math.max(0, lastAt() - firstAt()));
  const gapMs = computed(() => Math.max(5000, intervalMs() * 5));

  const series = computed<Array<Point | null>>(() => {
    const list = props.samples();
    const out: Array<Point | null> = [];
    for (let i = 1; i < list.length; i++) {
      const previous = list[i - 1];
      const current = list[i];
      const elapsed = current.at - previous.at;
      if (elapsed > gapMs()) {
        out.push(null);
        continue;
      }
      const rate = callRate(previous.callsTotal, current.callsTotal, elapsed);
      if (rate === null) {
        out.push(null);
        continue;
      }
      const age = lastAt() - current.at;
      if (age > WINDOW_MS) continue;
      out.push({
        x: WINDOW_MS > 0 ? 1 - age / WINDOW_MS : 1,
        y: 0,
        rate,
        trapDelta: Math.max(0, current.trapsTotal - previous.trapsTotal),
      });
    }
    return out;
  });
  const maxRate = computed(() => Math.max(1, ...series().map((point) => point?.rate ?? 0)));
  const scaled = computed<Array<Point | null>>(() =>
    series().map((point) =>
      point
        ? {
            ...point,
            y: PAD + (1 - point.rate / maxRate()) * (1 - PAD * 2),
          }
        : null,
    ),
  );
  const segments = computed<Point[][]>(() => {
    const result: Point[][] = [];
    let current: Point[] = [];
    for (const point of scaled()) {
      if (point) current.push(point);
      else if (current.length) {
        result.push(current);
        current = [];
      }
    }
    if (current.length) result.push(current);
    return result;
  });
  const latestPoint = computed(() => {
    const points = scaled();
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      if (point) return point;
    }
    return null;
  });
  const currentRate = computed(() => {
    const points = series();
    for (let i = points.length - 1; i >= 0; i--) {
      const point = points[i];
      if (point) return point.rate;
    }
    return null;
  });
  const currentRateText = computed(() =>
    currentRate() === null ? "—" : formatNumber(currentRate()),
  );
  const peakRate = computed(() => {
    const values = series()
      .filter((point): point is Point => !!point)
      .map((point) => point.rate);
    return values.length ? Math.max(...values) : null;
  });
  const windowSeconds = computed(() =>
    Math.min(WINDOW_MS / 1000, Math.round(spanMs() / 1000)),
  );
  const windowText = computed(() =>
    windowSeconds() >= 1
      ? t("monitor.signal.window", { seconds: windowSeconds() })
      : t("monitor.signal.justStarted"),
  );
  const chartLabel = computed(() =>
    [
      t("monitor.signal.title"),
      windowText(),
      currentRate() === null
        ? t("monitor.signal.starting")
        : `${currentRateText()} ${t("monitor.signal.perSecond")}`,
      peakRate() === null ? "" : t("monitor.signal.peak", { n: formatNumber(peakRate()) }),
    ]
      .filter(Boolean)
      .join(" · "),
  );

  const draw = (cx: CanvasRenderingContext2D, size: { width: number; height: number }) => {
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    cx.clearRect(0, 0, width, height);
    const ink = token("primary-foreground");
    cx.strokeStyle = ink;
    cx.lineWidth = 2;
    cx.lineJoin = "round";
    cx.lineCap = "round";
    for (const group of segments()) {
      if (group.length < 2) continue;
      const coords = group.map((point) => ({ x: point.x * width, y: point.y * height }));
      cx.beginPath();
      cx.moveTo(coords[0].x, coords[0].y);
      for (let i = 1; i < coords.length; i++) cx.lineTo(coords[i].x, coords[i].y);
      cx.stroke();

      cx.beginPath();
      cx.moveTo(coords[0].x, height);
      for (const point of coords) cx.lineTo(point.x, point.y);
      cx.lineTo(coords[coords.length - 1].x, height);
      cx.closePath();
      cx.globalAlpha = 0.11;
      cx.fillStyle = ink;
      cx.fill();
      cx.globalAlpha = 1;
    }
    cx.fillStyle = token("destructive");
    for (const group of segments()) {
      for (const point of group) {
        if (point.trapDelta > 0) {
          cx.fillRect(point.x * width - 1.5, height - 12, 3, 10);
        }
      }
    }
    const latest = latestPoint();
    if (latest) {
      cx.beginPath();
      cx.arc(latest.x * width, latest.y * height, 4, 0, Math.PI * 2);
      cx.fillStyle = ink;
      cx.fill();
    }
  };

  return (
    <View class="min-w-0 flex-col gap-3.5 text-primary-foreground" testID="monitor-signal">
      <View class="flex-row items-start justify-between gap-4">
        <View class="min-w-0">
          <View class="flex-row items-baseline gap-2">
            <Text class="text-[34px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-primary-foreground">
              {currentRateText()}
            </Text>
            <Text class="text-sm text-primary-foreground/75">
              {t("monitor.signal.perSecond")}
            </Text>
          </View>
          <Text class="mt-1.5 text-sm leading-[18px] text-primary-foreground/75">
            {t("monitor.signal.title")}
          </Text>
        </View>
        <View class="flex-col items-end gap-[3px]">
          <Text class="text-[13px] leading-[18px] text-primary-foreground/75">{windowText()}</Text>
          <If when={peakRate() !== null}>
            <Text class="text-[13px] leading-[18px] text-primary-foreground/75">
              {t("monitor.signal.peak", { n: formatNumber(peakRate()) })}
            </Text>
          </If>
        </View>
      </View>
      <View
        role="image"
        accessibilityLabel={chartLabel()}
        class="relative flex h-[150px] w-full items-center justify-center"
      >
        <If when={segments().length > 0}>
          <View class="h-full w-full">
            <Canvas draw={draw} class="h-full w-full" />
          </View>
        </If>
        <If when={segments().length === 0}>
          <Text class="text-sm leading-[21px] text-primary-foreground/75">
            {t("monitor.signal.starting")}
          </Text>
        </If>
      </View>
    </View>
  );
}
