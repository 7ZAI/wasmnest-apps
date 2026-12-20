import { cleanup, platform, Scroll, View, windowSize } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { normalizeLocale } from "./i18n";
import { createMonitorStore } from "./store";
import { EmptyState } from "./ui";
import { AlertsSection } from "./components/AlertsSection";
import { HeroCard } from "./components/HeroCard";
import { HostProcessPanel } from "./components/HostProcessPanel";
import { LedgerSection } from "./components/LedgerSection";
import { PlatformOverview } from "./components/PlatformOverview";

/** Root surface shared by the desktop and mobile NSH hosts. */
export function MonitorApp() {
  const bridge = createHostBridge();
  const store = createMonitorStore(bridge);
  const wide = () => platform.desktop && windowSize().width >= 760;

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)));
  bridge.onActiveChange((value) => store.active.set(value));
  bridge.onBackRequest((requestId) => {
    void bridge.backResult(requestId, false);
  });
  bridge.reportRoute("/");
  store.start();
  cleanup(() => store.stop());

  return (
    <View class="flex-1 bg-background" testID="monitor-view">
      <Scroll
        class="flex-1"
        contentClass={`items-center ${wide() ? "gap-5 p-6" : "gap-4 p-3"}`}
      >
        <View class={`w-full gap-5 ${wide() ? "max-w-5xl" : ""}`}>
          <HeroCard store={store} />

          <If when={!store.initialLoading() && store.rows().length > 0}>
            <View class="w-full gap-5">
              <PlatformOverview store={store} />
              <HostProcessPanel store={store} />
              <LedgerSection store={store} />
              <AlertsSection store={store} />
            </View>
          </If>

          <If when={!store.initialLoading() && store.rows().length === 0 && !store.error()}>
            <EmptyState
              testID="monitor-empty"
              title={store.t("monitor.empty.title")}
              hint={store.t("monitor.empty.hint")}
            />
          </If>
        </View>
      </Scroll>
    </View>
  );
}
