import { cleanup, platform, Scroll, signal, Text, View } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { normalizeLocale } from "./i18n";
import { createNetConfigStore } from "./store";
import { Button } from "./ui";
import { DeploySection } from "./components/DeploySection";
import { ImportSection } from "./components/ImportSection";
import { Overview } from "./components/Overview";
import { ProbeSection } from "./components/ProbeSection";
import { RelaySection } from "./components/RelaySection";
import { WanPolicySection } from "./components/WanPolicySection";

/** 内容列最大宽度（与 Tauri `.nc-wrap` 一致，含两侧页边距）。 */
const WRAP_MAX_WIDTH = 1200;
/** 窄窗断点（Tauri `@media (max-width: 720px)`：页边距 32 → 16）。 */
const NARROW_MAX_WIDTH = 720;
/** 两栏断点（Tauri `@container nc-main (min-width: 900px)`：0.9fr / 1.1fr）。 */
const TWO_COLUMN_MIN_INNER = 900;
/** 概览堆叠断点（Tauri `@container nc-main (max-width: 640px)`）。 */
const OVERVIEW_STACK_MAX_INNER = 640;

/** Root surface shared by the desktop and mobile NSH hosts. */
export function NetConfigApp() {
  const bridge = createHostBridge();
  const store = createNetConfigStore(bridge);
  const removeOpen = signal(false);
  const orphanOpen = signal(false);
  const width = signal(0);

  const narrow = () => width() > 0 && width() <= NARROW_MAX_WIDTH;
  /** 内容盒宽度（warp 1200 含内边距，与 Tauri 容器查询的 inline-size 同口径）。 */
  const innerWidth = () =>
    Math.min(width() || WRAP_MAX_WIDTH, WRAP_MAX_WIDTH) - (narrow() ? 32 : 64);
  const twoColumn = () => platform.desktop && innerWidth() >= TWO_COLUMN_MIN_INNER;
  const overviewStacked = () => innerWidth() <= OVERVIEW_STACK_MAX_INNER;

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)));
  bridge.onActiveChange((value) => store.active.set(value));
  bridge.onBackRequest((requestId) => {
    if (removeOpen()) {
      removeOpen.set(false);
      void bridge.backResult(requestId, true);
      return;
    }
    if (orphanOpen()) {
      orphanOpen.set(false);
      void bridge.backResult(requestId, true);
      return;
    }
    void bridge.backResult(requestId, false);
  });
  bridge.reportRoute("/");
  store.start();
  cleanup(() => store.stop());

  const t = store.t;

  return (
    <View
      class="flex-1 bg-background"
      testID="net-config-page"
      onLayout={({ bounds }) => {
        const next = bounds.size.width;
        if (next !== width()) width.set(next);
      }}
    >
      <Scroll class="flex-1" contentClass="items-center">
        <View class="w-full">
          <View
            class={`w-full border-b border-border bg-card pt-[26px] pb-[18px] ${
              narrow() ? "px-4" : "px-8"
            }`}
          >
            <View class="mx-auto w-full max-w-[1200px] flex-row items-start gap-3">
              <View class="mt-0.5 h-[34px] w-[34px] items-center justify-center rounded-(--radius-button) bg-card">
                <View class="h-5 w-5 items-center justify-center rounded-full border-2 border-primary">
                  <View class="h-2 w-2 rounded-full bg-primary" />
                </View>
              </View>
              <View class="min-w-0 flex-1">
                <Text
                  role="header"
                  class="text-xl font-semibold text-foreground"
                  testID="net-config-title"
                >
                  {t("title")}
                </Text>
              </View>
              <Button
                size="sm"
                variant="secondary"
                testID="net-config-refresh"
                disabled={store.relayBusy()}
                busy={store.relayBusy()}
                onPress={() => void store.refresh()}
                class="mt-1"
              >
                {t("refresh")}
              </Button>
            </View>
          </View>

          <View
            class={`mx-auto w-full max-w-[1200px] gap-4 pt-5 pb-10 ${
              narrow() ? "px-4" : "px-8"
            }`}
          >
            <Overview store={store} stacked={overviewStacked} />

            <View
              style={{
                display: "grid",
                gridTemplateColumns: twoColumn()
                  ? "minmax(0, 0.9fr) minmax(0, 1.1fr)"
                  : "minmax(0, 1fr)",
                gap: 16,
                alignItems: "start",
              }}
            >
              <View class="min-w-0 gap-4">
                <RelaySection
                  store={store}
                  removeOpen={removeOpen}
                  setRemoveOpen={removeOpen.set}
                />
                <WanPolicySection
                  store={store}
                  orphanOpen={orphanOpen}
                  setOrphanOpen={orphanOpen.set}
                />
                <If when={store.configuredButWanOff()}>
                  <View testID="net-config-wan-off-hint" class="rounded-(--radius-button) bg-card px-3.5 py-2.5">
                    <Text class="text-xs text-warning-ink">{t("wan.noneAllowed")}</Text>
                  </View>
                </If>
              </View>

              <View class="min-w-0 gap-4">
                <DeploySection store={store} narrow={narrow} />
                <ImportSection store={store} />
                <ProbeSection store={store} />
              </View>
            </View>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
