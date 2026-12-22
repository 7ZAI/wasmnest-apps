import { cleanup, Scroll, signal, Text, View } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { normalizeLocale } from "./i18n";
import { createMonitorStore } from "./store";
import { AlertsSection } from "./components/AlertsSection";
import { HeroCard } from "./components/HeroCard";
import { HostProcessPanel } from "./components/HostProcessPanel";
import { LedgerSection } from "./components/LedgerSection";
import { PlatformOverview } from "./components/PlatformOverview";

/** Root surface shared by the desktop and mobile NSH hosts. */
export function MonitorApp() {
  const bridge = createHostBridge();
  const store = createMonitorStore(bridge);
  const width = signal(0);
  const narrow = () => width() > 0 && width() <= 760;
  const wrapPad = () => (width() > 0 && width() <= 1024 ? "px-6" : "px-8");

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)));
  bridge.onActiveChange((value) => store.active.set(value));
  bridge.onBackRequest((requestId) => {
    void bridge.backResult(requestId, false);
  });
  bridge.reportRoute("/");
  store.start();
  cleanup(() => store.stop());

  const t = store.t;

  return (
    <View
      class="flex-1 bg-background"
      testID="monitor-view"
      onLayout={({ bounds }) => {
        const next = bounds.size.width;
        if (next !== width()) width.set(next);
      }}
    >
      <Scroll class="flex-1" contentClass="items-center">
        <View class="w-full">
          <View class={narrow() ? "w-full pt-[18px] pb-[14px]" : "w-full pt-[22px] pb-[18px]"}>
            <View
              class={`mx-auto w-full max-w-[1240px] flex-row flex-wrap items-baseline gap-3 ${wrapPad()}`}
            >
              <Text class="text-xs font-semibold tracking-[0.14em] text-muted-foreground">
                WASMNEST
              </Text>
              <View class="h-3.5 w-px bg-(--border-strong)" accessibilityElementsHidden />
              <Text
                role="header"
                testID="monitor-page-title"
                class="text-[20px] font-semibold leading-6 tracking-[-0.02em] text-foreground"
              >
                {t("monitor.title")}
              </Text>
            </View>
          </View>

          <HeroCard store={store} />

          <If when={!store.initialLoading() && store.rows().length > 0}>
            <View class="w-full pb-10">
              <View class={`mx-auto w-full max-w-[1240px] pt-[72px] ${wrapPad()}`}>
                <PlatformOverview store={store} />
              </View>
              <View class={`mx-auto w-full max-w-[1240px] pt-[72px] ${wrapPad()}`}>
                <HostProcessPanel store={store} />
              </View>
              <View class={`mx-auto w-full max-w-[1240px] pt-[88px] pb-9 ${wrapPad()}`}>
                <LedgerSection store={store} />
              </View>
              <View class={`mx-auto w-full max-w-[1240px] pt-14 ${wrapPad()}`}>
                <AlertsSection store={store} />
              </View>
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
