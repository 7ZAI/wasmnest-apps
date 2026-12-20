import { List, Text, View } from "nsh";
import { archiveRange, formatArchiveSize } from "../archive";
import type { LanbitouStore } from "../store";
import { EmptyState } from "../ui";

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
          <View class="p-4" testID="archive-loading">
            <Text class="text-sm text-muted-foreground">{store.t("loading")}</Text>
          </View>
        ) : (
          <View class="p-2">
            <EmptyState
              testID="archive-empty"
              title={store.t("noArchives")}
              hint={store.t("noArchivesHint")}
            />
          </View>
        )
      }
    >
      {(archive) => (
        <View
          testID={`archive-item-${archive().id}`}
          class={`gap-1 border-b border-border px-3 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${
            archive().id === store.archiveView()?.archive.id ? "bg-accent" : "hover:bg-muted"
          }`}
          onPress={() => void store.handleOpenArchive(archive().id)}
        >
          <View class="flex-row items-baseline justify-between gap-2">
            <Text class="text-sm font-medium text-foreground">{archive().title}</Text>
            <Text class="text-xs text-muted-foreground">{formatArchiveSize(archive().size)}</Text>
          </View>
          <Text class="text-xs text-muted-foreground">{subtitle(archive().id)}</Text>
        </View>
      )}
    </List>
  );
}
