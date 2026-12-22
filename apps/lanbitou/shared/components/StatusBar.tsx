import { Text, View } from "nsh";
import type { LanbitouStore } from "../store";

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function formatTimestamp(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function StatusBar(props: { store: LanbitouStore }) {
  const store = props.store;
  const updatedAt = () => (store.archiveView() ? null : (store.activeNote()?.updatedAt ?? null));
  const errorText = () =>
    store.archiveView() === null && store.saveStatus() === "error" ? store.t("saveFailed") : "";
  const lastModifiedText = () => {
    const timestamp = updatedAt();
    return timestamp
      ? store.t("lastModified", { time: formatTimestamp(timestamp) })
      : store.t("never");
  };

  return (
    <View
      class="h-7 shrink-0 flex-row items-center gap-3 overflow-hidden border-t border-border bg-card px-3 text-xs text-muted-foreground"
      testID="status-bar"
    >
      <Text testID="word-count" class="text-xs text-muted-foreground">
        {store.t("wordCount", { count: store.wordCount() })}
      </Text>
      <Text testID="char-count" class="text-xs text-muted-foreground">
        {store.t("charCount", { count: store.charCount() })}
      </Text>
      <View class="flex-1" />
      <If when={store.toast().length > 0}>
        <Text testID="status-toast" class="truncate text-xs text-primary">
          {store.toast()}
        </Text>
      </If>
      <If when={errorText().length > 0}>
        <Text testID="status-error" class="truncate text-xs text-danger-ink">
          {errorText()}
        </Text>
      </If>
      <Text testID="last-modified" class="shrink-0 text-xs text-muted-foreground">
        {lastModifiedText()}
      </Text>
      <If when={store.listError()}>
        <Text testID="list-error" class="truncate text-xs text-danger-ink">
          {store.listError()}
        </Text>
      </If>
    </View>
  );
}
