/**
 * 连接历史页（切片 2）
 *
 * 按设备读取连接历史（`session.devices.history-list`），按连接日分组展示，
 * 支持清空（确认框）；入口来自设备配对页的「历史」按钮。
 */
import { Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { ConnectionHistoryEntry } from "../pairing/types";
import { Button, Card, ConfirmDialog, EmptyState, Notice, SectionHeader } from "../ui";

const METHOD_KEYS: Record<string, string> = {
  pairing_code: "pairing.history.method.pairingCode",
  qr: "pairing.history.method.qr",
  biometric: "pairing.history.method.biometric",
  jwt: "pairing.history.method.jwt",
};

function dayKey(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function clock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

interface HistoryGroup {
  date: string;
  entries: ConnectionHistoryEntry[];
}

function groupByDay(entries: readonly ConnectionHistoryEntry[]): HistoryGroup[] {
  const map = new Map<string, ConnectionHistoryEntry[]>();
  for (const entry of entries) {
    const key = dayKey(entry.connectedAt);
    const bucket = map.get(key);
    if (bucket) bucket.push(entry);
    else map.set(key, [entry]);
  }
  return [...map.entries()].map(([date, list]) => ({ date, entries: list }));
}

export function ConnectionHistoryPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const pairing = store.pairing;
  const confirmClear = signal(false);

  const deviceId = () => pairing.historyDeviceId();
  const groups = () => groupByDay(pairing.history());
  const successCount = () => pairing.history().filter((e) => e.result === "success").length;
  const failCount = () => pairing.history().length - successCount();

  if (!deviceId()) {
    // 无设备上下文（直接深链进入）：回设备列表，不伪造空白历史
    return (
      <View testID="bedcode-history" class="flex-1 items-center justify-center gap-3 p-6">
        <EmptyState title={store.t("pairing.history.empty")} hint={store.t("pairing.history.back")}>
          <Button size="sm" onPress={() => store.navigate("/pairing")}>
            {store.t("pairing.history.back")}
          </Button>
        </EmptyState>
      </View>
    );
  }

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-history" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-2">
            <Button size="sm" testID="history-back" onPress={() => store.navigate("/pairing")}>
              {store.t("pairing.history.back")}
            </Button>
            <Text role="header" class="text-lg font-semibold text-foreground">
              {store.t("pairing.history.title")}
            </Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Text class="text-sm text-muted-foreground" testID="history-statistics">
              {store.t("pairing.history.statistics", {
                total: pairing.history().length,
                ok: successCount(),
                fail: failCount(),
              })}
            </Text>
            <Button
              size="sm"
              variant="danger"
              testID="history-clear"
              onPress={() => confirmClear.set(true)}
            >
              {store.t("pairing.history.clear")}
            </Button>
          </View>
        </View>

        <If when={pairing.error() !== ""}>
          <Notice tone="warning">{pairing.error()}</Notice>
        </If>

        <If when={pairing.history().length === 0}>
          <EmptyState title={store.t("pairing.history.empty")} testID="history-empty" />
        </If>

        <Each of={groups()} key={(group) => group.date}>
          {(group) => (
            <Card testID={`history-group-${group().date}`}>
              <SectionHeader title={group().date} />
              <Each of={group().entries} key={(entry) => String(entry.id)}>
                {(entry) => (
                  <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border py-2 first:border-t-0">
                    <View class="min-w-0 flex-1 gap-0.5">
                      <Text class="text-sm text-foreground">
                        {cloudMethod(store, entry().authMethod)} · {cloudResult(store, entry().result)}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {entry().address || "—"} · {clock(entry().connectedAt)}
                      </Text>
                    </View>
                  </View>
                )}
              </Each>
            </Card>
          )}
        </Each>
      </View>

      <If when={confirmClear()}>
        <ConfirmDialog
          title={store.t("pairing.history.clear")}
          body={store.t("pairing.history.clearConfirm")}
          cancelLabel={store.t("pairing.button.cancel")}
          confirmLabel={store.t("pairing.history.clear")}
          onClose={() => confirmClear.set(false)}
          onConfirm={() => {
            confirmClear.set(false);
            void pairing.clearHistory().then(() => store.showToast(store.t("pairing.history.cleared"), "success"));
          }}
          testID="history-clear-confirm"
        />
      </If>
    </Scroll>
  );
}

function cloudMethod(store: BedcodeStore, method: string): string {
  return store.t(METHOD_KEYS[method] ?? "pairing.history.method.unknown");
}

function cloudResult(store: BedcodeStore, result: string): string {
  return store.t(
    result === "success" ? "pairing.history.result.success" : "pairing.history.result.failed",
  );
}