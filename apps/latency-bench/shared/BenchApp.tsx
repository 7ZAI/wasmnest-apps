/**
 * BenchApp — 前端全环时延测量面（NSH TSX）
 *
 * 每次点击 = 一次完整测量：tClick（handler 进入）→ appInvoke 出站 → 宿主分派
 * → wasm guest（noop / echo）→ 应答回前端（tResp）→ 状态更新 → 双 rAF 等渲染
 * 管线 flush（tDone）。三段各自记录，界面只展示结果行，不做统计——原始序列
 * 单一事实源 = `shared/bench.ts` 的模块级 `benchRecorder.runs`（对应旧实现挂
 * 在 `window.__benchRuns` 的数组，NSH 无 DOM 全局）。
 *
 * 载荷在计时区间外生成并缓存（构造 8MB 字符串的成本不进测量）；每档每次点击
 * 一条记录，顺序驱动、不并发。
 */
import { List, signal, Text, View } from "nsh";
import { createHostBridge, describeHostError } from "../../../shared/nsh-sdk/index";
import {
  benchRecorder,
  describeRun,
  describeRunKey,
  echoMeta,
  MODES,
  payloadOf,
  SIZES,
  type BenchRun,
  type ModeId,
  type RunMode,
  type SizeSpec,
} from "./bench";
import { Button, Card, EmptyState, SectionHeader } from "./ui";

/** 双 rAF：状态更新已进渲染管线（首 rAF 在绘制前回调，次 rAF 在下一帧） */
function afterRender(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export function BenchApp() {
  const bridge = createHostBridge();
  const mode = signal<ModeId>("ack");
  const running = signal(false);
  const rows = signal<BenchRun[]>(benchRecorder.runs.slice().reverse());

  // 单面应用：内存路由自报根路径，宿主据此记住切回位置。
  bridge.reportRoute("/");

  async function run(size: SizeSpec): Promise<void> {
    if (running()) return;
    running.set(true);
    const isNoop = size.bytes === 0;
    const runMode: RunMode = isNoop ? "noop" : mode();
    const record: BenchRun = {
      seq: benchRecorder.nextSeq(),
      sizeId: size.id,
      sizeLabel: size.label,
      bytes: size.bytes,
      mode: runMode,
      ok: false,
    };
    try {
      // 载荷在计时区间外就绪
      const payload = isNoop ? "" : payloadOf(size.bytes);
      record.tClick = performance.now();
      if (isNoop) {
        await bridge.appInvoke("bench.noop", null);
      } else {
        const response = await bridge.appInvoke("bench.echo", { mode: mode(), payload });
        // 应答落手即记录：元数据解析不计入 appInvoke 往返时延。
        record.tResp = performance.now();
        const meta = echoMeta(response);
        record.len = meta.len;
        record.hash = meta.hash;
      }
      if (isNoop) record.tResp = performance.now();
      if (record.tResp === undefined) record.tResp = performance.now();
      record.ok = true;
      rows.set([record, ...rows()]);
      // 状态已提交 → 等渲染管线 flush 再取 tDone
      await afterRender();
      record.tDone = performance.now();
    } catch (error) {
      record.error = describeHostError(error);
      rows.set([record, ...rows()]);
    } finally {
      // 新数组引用触发结果行刷新（record 上的 tDone 是后填的）
      rows.set([...rows()]);
      benchRecorder.push(record);
      running.set(false);
    }
  }

  return (
    <View class="flex-1 gap-3 bg-background p-4" testID="latency-bench-root">
      <SectionHeader
        title="Latency Bench"
        hint="点击 → wasm(rust) 命令 → 返回 → 渲染完成 的全环时延；页内 performance.now 计时，原始序列在模块级记录器（benchRecorder.runs）。"
        testID="bench-header"
      />

      <Card testID="bench-controls">
        <View class="gap-2">
          <Text class="text-xs text-muted-foreground">回显模式</Text>
          <View class="flex-row flex-wrap gap-2" role="radiogroup" accessibilityLabel="回显模式">
            <Each of={MODES} key={(m) => m.id}>
              {(m) => (
                <Button
                  testID={`bench-mode-${m().id}`}
                  accessibilityLabel={m().label}
                  variant="secondary"
                  size="sm"
                  selected={mode() === m().id}
                  disabled={running()}
                  onPress={() => mode.set(m().id)}
                >
                  {m().label}
                </Button>
              )}
            </Each>
          </View>
        </View>
        <View class="gap-2">
          <Text class="text-xs text-muted-foreground">载荷体积档</Text>
          <View class="flex-row flex-wrap gap-2" accessibilityLabel="载荷体积档">
            <Each of={SIZES} key={(size) => size.id}>
              {(size) => (
                <Button
                  testID={`bench-run-${size().id}`}
                  accessibilityLabel={size().label}
                  variant="primary"
                  size="sm"
                  disabled={running()}
                  busy={running()}
                  onPress={() => void run(size())}
                >
                  {size().label}
                </Button>
              )}
            </Each>
          </View>
        </View>
      </Card>

      <View class="flex-1 gap-2" testID="bench-results">
        <List
          class="flex-1"
          testID="bench-result-list"
          each={rows()}
          keyExtractor={(row) => String(row.seq)}
          estimatedItemSize={56}
          contentClass="gap-2"
          empty={
            <EmptyState
              testID="bench-empty"
              title="尚未运行：点任意体积档开始"
              hint="0 B 档固定走 bench.noop，与回显模式无关。"
            />
          }
        >
          {(row) => (
            <View
              testID={`bench-result-${row().seq}`}
              class="gap-1 rounded-(--radius) border border-border bg-card px-3 py-2"
            >
              <Text class="text-xs font-medium text-muted-foreground">{describeRunKey(row())}</Text>
              <If when={row().ok} else={<Text class="text-sm text-danger-ink">{describeRun(row())}</Text>}>
                <Text class="text-sm text-foreground">{describeRun(row())}</Text>
                <Text class="font-mono text-xs text-muted-foreground">
                  {`len ${row().len ?? "—"} B · hash ${row().hash ?? "—"}`}
                </Text>
              </If>
            </View>
          )}
        </List>
      </View>
    </View>
  );
}
