import { List, Text, View } from "nsh";
import { archiveRange, formatArchiveSize } from "../archive";
import type { LanbitouStore } from "../store";

export function ArchiveList(props: { store: LanbitouStore }) {
  const store = props.store;

  function subtitle(id: string): string {
    const readOnly = store.t("archiveReadOnly");
    const range = archiveRange(id);
    if (!range || range.start === range.end) return readOnly;
    return `${range.start} → ${range.end} · ${readOnly}`;
  }

  return (
    <List
      class="flex-1"
      testID="archive-list"
      each={store.archives()}
      keyExtractor={(archive) => archive.id}
      estimatedItemSize={64}
      empty={
        store.archivesLoading() && store.archives().length === 0 ? (
          <View class="px-4 py-6" testID="archive-loading">
            <Text class="text-center text-sm text-muted-foreground">{store.t("loading")}</Text>
          </View>
        ) : (
          <View class="px-4 py-8" testID="archive-empty">
            <Text class="text-center text-sm text-muted-foreground">{store.t("noArchives")}</Text>
            <Text class="mt-1 text-center text-xs text-muted-foreground">
              {store.t("noArchivesHint")}
            </Text>
          </View>
        )
      }
    >
      {(archive) => (
        <View
          testID={`archive-item-${archive().id}`}
          class={`relative gap-1 border-b border-border px-3 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${
            archive().id === store.archiveView()?.archive.id ? "bg-accent" : "hover:bg-muted"
          }`}
          onPress={() => void store.handleOpenArchive(archive().id)}
        >
          <If when={archive().id === store.archiveView()?.archive.id}>
            <View
              class="w-[3px] bg-primary"
              style={{ position: "absolute", left: 0, top: 0, bottom: 0 }}
              accessibilityElementsHidden
            />
          </If>
          <View class="flex-row items-baseline justify-between gap-2">
            <Text class="truncate text-sm font-medium text-foreground">{archive().title}</Text>
            <Text class="shrink-0 text-xs text-muted-foreground">
              {formatArchiveSize(archive().size)}
            </Text>
          </View>
          <Text class="mt-1 text-xs text-muted-foreground">{subtitle(archive().id)}</Text>
        </View>
      )}
    </List>
  );
}
