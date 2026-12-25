import type { Accessor } from "nsh";
import { Canvas, computed, Text, token, View, type CanvasRenderingContext2D } from "nsh";
import { formatNumber } from "../format";
import type { Translate } from "../i18n";
import { buildSignalModel, SIGNAL_WINDOW_MS } from "../signal";
import type { RuntimeSample } from "../types";

export function RuntimeSignal(props: {
  samples: Accessor<RuntimeSample[]>;
  intervalMs?: number;
  t: Translate;
}) {
  const t = props.t;
  const intervalMs = () => props.intervalMs ?? 1000;
  const model = computed(() => buildSignalModel(props.samples(), intervalMs()));
  const hasSeries = computed(() => model().segments.length > 0);
  const currentRate = computed(() => model().currentRate);
  const currentRateText = computed(() =>
    currentRate() === null ? "—" : formatNumber(currentRate()),
  );
  const peakRate = computed(() => model().peakRate);
  const windowSeconds = computed(() =>
    Math.min(SIGNAL_WINDOW_MS / 1000, Math.round(model().spanMs / 1000)),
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
    const { segments, latestPoint } = model();
    for (const group of segments) {
      if (group.length < 2) {
        const point = group[0];
        cx.beginPath();
        cx.arc(point.x * width, point.y * height, 3.5, 0, Math.PI * 2);
        cx.fillStyle = ink;
        cx.fill();
        continue;
      }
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
    const trapWidth = Math.max(1, (3 / 600) * width);
    const trapHeight = Math.max(1, (10 / 150) * height);
    const trapTop = height - (12 / 150) * height;
    for (const group of segments) {
      for (const point of group) {
        if (point.trapDelta > 0) {
          cx.fillRect(point.x * width - trapWidth / 2, trapTop, trapWidth, trapHeight);
        }
      }
    }
    if (latestPoint) {
      const lx = latestPoint.x * width;
      const ly = latestPoint.y * height;
      cx.globalAlpha = 0.2;
      cx.beginPath();
      cx.arc(lx, ly, 9, 0, Math.PI * 2);
      cx.fillStyle = ink;
      cx.fill();
      cx.globalAlpha = 1;
      cx.beginPath();
      cx.arc(lx, ly, 4, 0, Math.PI * 2);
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
        class="relative h-[150px] w-full"
      >
        <If when={hasSeries()}>
          <Canvas draw={draw} testID="monitor-signal-canvas" class="h-full w-full" />
        </If>
        <If when={!hasSeries()}>
          <View class="absolute inset-0 items-center justify-center">
            <Text class="text-sm leading-[21px] text-primary-foreground/75">
              {t("monitor.signal.starting")}
            </Text>
          </View>
        </If>
      </View>
    </View>
  );
}
