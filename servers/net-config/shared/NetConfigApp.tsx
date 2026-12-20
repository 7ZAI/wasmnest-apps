import { cleanup, platform, Scroll, signal, Text, View, windowSize } from "nsh";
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

/** Root surface shared by the desktop and mobile NSH hosts. */
export function NetConfigApp() {
  const bridge = createHostBridge();
  const store = createNetConfigStore(bridge);
  const removeOpen = signal(false);
  const orphanOpen = signal(false);
  const wide = () => platform.desktop && windowSize().width >= 880;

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
    <View class="flex-1 bg-background" testID="net-config-page">
      <Scroll
        class="flex-1"
        contentClass={`items-center ${wide() ? "gap-5 p-6" : "gap-4 p-3"}`}
      >
        <View class={`w-full gap-4 ${wide() ? "max-w-5xl" : "pb-6"}`}>
          <View class="flex-row items-center justify-between gap-3">
            <Text role="header" class="text-xl font-semibold text-foreground" testID="net-config-title">
              {t("title")}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              testID="net-config-refresh"
              disabled={store.relayBusy()}
              busy={store.relayBusy()}
              onPress={() => void store.refresh()}
            >
              {t("refresh")}
            </Button>
          </View>

          <Overview store={store} wide={wide} />

          <View class={wide() ? "flex-row items-start gap-5" : "gap-4"}>
            <View class={`gap-4 ${wide() ? "min-w-0 flex-1" : "w-full"}`}>
              <RelaySection store={store} removeOpen={removeOpen} setRemoveOpen={removeOpen.set} />
              <If when={store.configuredButWanOff()}>
                <View
                  testID="net-config-wan-off-hint"
                  class="rounded-(--radius) border border-warning/40 bg-warning-light p-3"
                >
                  <Text class="text-xs text-warning-ink">{t("wan.noneAllowed")}</Text>
                </View>
              </If>
              <WanPolicySection
                store={store}
                orphanOpen={orphanOpen}
                setOrphanOpen={orphanOpen.set}
              />
            </View>

            <View class={`gap-4 ${wide() ? "min-w-0 flex-1" : "w-full"}`}>
              <DeploySection t={t} />
              <ImportSection store={store} />
              <ProbeSection store={store} />
            </View>
          </View>
        </View>
      </Scroll>
    </View>
  );
}
