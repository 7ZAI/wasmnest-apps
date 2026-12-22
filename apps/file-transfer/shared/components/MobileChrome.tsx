/** Mobile shell chrome: app header, bottom navigation and contextual summary bar. */
import { Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import { formatBytes, formatSpeed } from "../format";
import {
  Button,
  DirectionGlyph,
  DownloadGlyph,
  PeopleGlyph,
  QueueGlyph,
  SettingsGlyph,
} from "../ui";

type Tab = "devices" | "browse" | "transfers";

function activeTaskCount(store: FileTransferStore): number {
  return (
    store
      .tasks()
      .filter(
        (task) => task.state === "transferring" || task.state === "pending" || task.state === "paused",
      ).length +
    store.receiving().length +
    store.queuedPulls().length
  );
}

function overallPercent(store: FileTransferStore): number {
  let done = 0;
  let total = 0;
  for (const task of store.tasks()) {
    if (task.size > 0) {
      done += Math.min(task.offset, task.size);
      total += task.size;
    }
  }
  for (const task of store.receiving()) {
    if (task.size > 0) {
      done += Math.min(task.offset, task.size);
      total += task.size;
    }
  }
  return total > 0 ? Math.round((done / total) * 100) : 0;
}

export function MobileAppHeader(props: { store: FileTransferStore; title: string }) {
  return (
    <View class="shrink-0 px-4 pb-2 pt-2" testID="mobile-ft-header">
      <Text style={{ numberOfLines: 1 }} class="text-xl font-bold text-foreground">
        {props.title}
      </Text>
    </View>
  );
}

function NavGlyph(props: { item: Tab; color: string }) {
  if (props.item === "devices") return <PeopleGlyph color={props.color} />;
  if (props.item === "browse") return <QueueGlyph color={props.color} />;
  return <DirectionGlyph direction="up" color={props.color} />;
}

export function MobileBottomNav(props: {
  store: FileTransferStore;
  tab: Tab;
  deviceCount: number;
}) {
  const store = props.store;
  const items: Array<{ key: Tab; labelKey: string; testID: string; badge: number }> = [
    { key: "devices", labelKey: "transfer.v2.tab.devices", testID: "ft-tab-devices", badge: props.deviceCount },
    { key: "browse", labelKey: "transfer.v2.tab.browse", testID: "ft-tab-browse", badge: 0 },
    {
      key: "transfers",
      labelKey: "transfer.v2.tab.transfers",
      testID: "ft-tab-transfers",
      badge: activeTaskCount(store),
    },
  ];
  return (
    <View
      class="flex-row items-stretch border-t border-border bg-card px-1 pb-1"
      testID="mobile-ft-nav"
    >
      <Each of={items} key={(item) => item.key}>
        {(item) => (
          <View
            role="button"
            accessibilityLabel={store.t(item().labelKey)}
            accessibilityState={{ selected: props.tab === item().key }}
            testID={item().testID}
            onPress={() => store.setMobileTab(item().key)}
            class={`flex-1 items-center justify-center gap-0.5 rounded-(--radius-nav) py-1.5 ${
              props.tab === item().key ? "text-primary" : "text-muted-foreground"
            }`}
          >
            <View class="relative">
              <NavGlyph item={item().key} color={props.tab === item().key ? "primary" : "muted-foreground"} />
              <If when={item().badge > 0}>
                <View class="absolute -right-2 -top-1.5 min-w-4 items-center rounded-full bg-primary px-1">
                  <Text class="text-[10px] font-semibold text-primary-foreground">
                    {item().badge > 99 ? "99+" : String(item().badge)}
                  </Text>
                </View>
              </If>
            </View>
            <Text
              style={{ numberOfLines: 1 }}
              class={`text-[11px] ${props.tab === item().key ? "font-semibold text-primary" : "font-medium text-muted-foreground"}`}
            >
              {store.t(item().labelKey)}
            </Text>
          </View>
        )}
      </Each>
      <View
        role="button"
        accessibilityLabel={store.t("transfer.v2.nav.settings")}
        testID="mobile-ft-settings"
        onPress={store.openSettings}
        class="flex-1 items-center justify-center gap-0.5 rounded-(--radius-nav) py-1.5 text-muted-foreground"
      >
        <SettingsGlyph />
        <Text style={{ numberOfLines: 1 }} class="text-[11px] font-medium text-muted-foreground">
          {store.t("transfer.v2.nav.settings")}
        </Text>
      </View>
    </View>
  );
}

export function MobileSummaryBar(props: { store: FileTransferStore }) {
  const store = props.store;
  const selecting = () =>
    store.mobileTab() === "browse" && store.fsSelectedNames().length > 0 && store.peer().online;
  const active = () => activeTaskCount(store) > 0;
  const downloadLabel = () =>
    store.t("transfer.topbar.downloadSelected", {
      count: store.fsSelectedNames().length,
      size: formatBytes(store.fsSelectedTotalSize(), store.t),
    });
  return (
    <View class="shrink-0" testID="mobile-ft-summary">
      <If when={selecting()}>
        <View class="flex-row items-center gap-2 border-t border-border bg-secondary px-3 py-2">
          <Button
            size="sm"
            variant="ghost"
            testID="mobile-ft-clear-selection"
            onPress={() => store.clearSelection()}
          >
            {store.t("transfer.table.clearSelection")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            class="flex-1"
            testID="mobile-ft-download"
            onPress={() => void store.downloadSelected()}
          >
            <View class="flex-row items-center gap-1.5">
              <DownloadGlyph color="primary-foreground" />
              <Text style={{ numberOfLines: 1 }} class="text-sm font-medium">
                {downloadLabel()}
              </Text>
            </View>
          </Button>
        </View>
      </If>
      <If when={!selecting() && active()}>
        <View class="border-t border-border bg-secondary px-3 py-2">
          <View
            role="button"
            accessibilityLabel={store.t("transfer.v2.active.viewQueue")}
            testID="mobile-ft-active-summary"
            onPress={() => store.setMobileTab("transfers")}
            class="flex-row items-center gap-2 rounded-(--radius-card) border border-border bg-card px-2.5 py-1.5"
          >
            <View class="h-2 w-2 rounded-full bg-primary animate-pulse" />
            <View class="min-w-0 flex-1 gap-1">
              <View class="flex-row items-center justify-between gap-2">
                <Text style={{ numberOfLines: 1 }} class="text-sm font-medium text-foreground">
                  {store.t("transfer.queue.active", { count: activeTaskCount(store) })}
                </Text>
                <If when={store.totalSpeed() > 0}>
                  <Text class="text-xs text-muted-foreground">
                    {formatSpeed(store.totalSpeed(), store.t)}
                  </Text>
                </If>
              </View>
              <View class="h-1 w-full overflow-hidden rounded-full bg-muted">
                <View class="h-full rounded-full bg-primary" style={{ width: `${overallPercent(store)}%` }} />
              </View>
            </View>
            <Text class="text-xs font-semibold text-foreground">{`${overallPercent(store)}%`}</Text>
          </View>
        </View>
      </If>
    </View>
  );
}