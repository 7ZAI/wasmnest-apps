/** Remote shared-folder browser shared by desktop and mobile. */
import { List, Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import { formatBytes, formatModified } from "../format";
import { Button, CheckGlyph, ChevronGlyph, EmptyState, Hint, Notice, Tag } from "../ui";

function DirGlyph() {
  return (
    <View class="h-4 w-5 items-end justify-center rounded-sm border border-muted-foreground" accessibilityElementsHidden>
      <View class="mb-2 h-0.5 w-2 bg-muted-foreground" />
    </View>
  );
}

function FileGlyph() {
  return (
    <View class="h-4 w-3.5 items-center justify-center rounded-sm border border-muted-foreground" accessibilityElementsHidden>
      <View class="h-0.5 w-2 bg-muted-foreground" />
    </View>
  );
}

function EntryRow(props: { store: FileTransferStore; name: string; size: number; mtime: number; isDir: boolean }) {
  const store = props.store;
  const selected = () => store.fsSelectedNames().includes(props.name);
  return (
    <View
      testID={`ft-entry-${props.name}`}
      role={props.isDir ? "button" : undefined}
      accessibilityLabel={props.name}
      onPress={props.isDir ? () => void store.cd(props.name) : undefined}
      class={`flex-row items-center gap-2 rounded-(--radius) border px-2 py-2 ${
        selected() ? "border-border-strong bg-accent" : "border-border bg-card"
      }`}
    >
      <If when={!props.isDir}>
        <Button
          size="sm"
          variant={selected() ? "primary" : "secondary"}
          accessibilityLabel={props.name}
          testID={`ft-select-${props.name}`}
          onPress={() => store.toggleSelect(props.name)}
          class="h-7 w-7 p-0"
        >
          <If when={selected()}>
            <CheckGlyph />
          </If>
        </Button>
      </If>
      <If when={props.isDir}>
        <DirGlyph />
      </If>
      <If when={!props.isDir}>
        <FileGlyph />
      </If>
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm text-foreground">{props.name}</Text>
        <Text class="text-xs text-muted-foreground">
          {props.isDir
            ? store.t("transfer.table.dir")
            : `${formatBytes(props.size, store.t)} · ${formatModified(props.mtime)}`}
        </Text>
      </View>
      <If when={props.isDir}>
        <ChevronGlyph direction="right" />
      </If>
    </View>
  );
}

export function BrowsePanel(props: { store: FileTransferStore; desktopEmptyChecks?: boolean }) {
  const store = props.store;
  const hasRoots = () => store.rootItems().length > 0;
  const peerOnline = () => store.peer().online;
  const noDownloadDir = () => props.desktopEmptyChecks === true && store.settings().downloadDir === "";
  const isRootLevel = () => store.fsCurrentRoot() === null;

  return (
    <View class="flex-1 min-h-0 gap-2" testID="ft-browse-panel">
      <If when={!hasRoots()}>
        <EmptyState
          testID="ft-empty-no-roots"
          title={store.t("transfer.empty.noRoots")}
          hint={store.t("transfer.empty.noRootsHint")}
        >
          <Button size="sm" variant="primary" testID="ft-empty-open-settings" onPress={store.openSettings}>
            {store.t("transfer.topbar.settings")}
          </Button>
        </EmptyState>
      </If>
      <If when={hasRoots() && !peerOnline()}>
        <EmptyState
          testID="ft-empty-no-peer"
          title={
            store.peer().id
              ? store.t("transfer.peer.notSharing")
              : store.t("transfer.empty.noPeer")
          }
          hint={
            store.peer().id
              ? store.t("transfer.empty.notSharingHint")
              : store.t("transfer.empty.noPeerHint")
          }
        >
          <Button size="sm" variant="primary" testID="ft-empty-query-peer" onPress={() => void store.refreshDevices()}>
            {store.t("transfer.topbar.queryPeer")}
          </Button>
        </EmptyState>
      </If>
      <If when={hasRoots() && peerOnline() && noDownloadDir()}>
        <EmptyState
          testID="ft-empty-no-download-dir"
          title={store.t("transfer.empty.noDownloadDir")}
          hint={store.t("transfer.empty.noDownloadDirHint")}
        >
          <Button size="sm" variant="primary" testID="ft-empty-pick-dir" onPress={() => void store.pickDownloadDir()}>
            {store.t("transfer.settings.chooseDir")}
          </Button>
        </EmptyState>
      </If>
      <If when={hasRoots() && peerOnline() && !noDownloadDir()}>
        <View class="flex-row flex-wrap items-center gap-1">
          <Each of={store.fsBreadcrumb()} key={(crumb, index) => `${index}-${crumb.path}`}>
            {(crumb, index) => (
              <View class="flex-row items-center gap-1">
                <Button
                  size="sm"
                  variant={index() === store.fsBreadcrumb().length - 1 ? "secondary" : "ghost"}
                  selected={index() === store.fsBreadcrumb().length - 1}
                  testID={`ft-crumb-${index()}`}
                  onPress={() => void store.fsGoTo(index())}
                >
                  {index() === 0 ? store.t(crumb().name) : crumb().name}
                </Button>
                <If when={index() < store.fsBreadcrumb().length - 1}>
                  <Text class="text-xs text-muted-foreground">/</Text>
                </If>
              </View>
            )}
          </Each>
          <View class="flex-1" />
          <Button
            size="sm"
            variant="secondary"
            testID="ft-browse-refresh"
            disabled={store.fsLoading()}
            onPress={() => void store.refreshFs()}
          >
            {store.t("transfer.topbar.refresh")}
          </Button>
          <If when={!isRootLevel() && store.fsEntries().length > 0}>
            <Button size="sm" variant="secondary" testID="ft-toggle-all" onPress={() => store.toggleAll()}>
              {store
                .fsEntries()
                .filter((entry) => !entry.isDir)
                .every((entry) => store.fsSelectedNames().includes(entry.name)) &&
              store.fsEntries().some((entry) => !entry.isDir)
                ? store.t("transfer.table.clearSelection")
                : store.t("transfer.table.selectAll")}
            </Button>
          </If>
        </View>
        <If when={store.fsNotice() !== null}>
          <Notice tone="warning" testID="ft-storage-notice">
            {store.t("transfer.notice.storageAccessTitle")} {store.t("transfer.notice.storageAccess")}
          </Notice>
        </If>
        <If when={store.fsErrorKey() !== ""}>
          <Notice tone="danger" testID="ft-browse-error">
            {store.t(store.fsErrorKey())}
          </Notice>
        </If>
        <If when={store.fsSelectedNames().length > 0}>
          <View class="flex-row flex-wrap items-center gap-2">
            <Tag tone="info">
              {store.t("transfer.table.selected", {
                count: store.fsSelectedNames().length,
                size: formatBytes(store.fsSelectedTotalSize(), store.t),
              })}
            </Tag>
            <Button size="sm" variant="ghost" onPress={() => store.clearSelection()}>
              {store.t("transfer.table.clearSelection")}
            </Button>
          </View>
        </If>
        <If when={store.fsLoading()}>
          <Hint testID="ft-browse-loading">{store.t("transfer.table.loading")}</Hint>
        </If>
        <List
          testID="ft-browse-list"
          class="flex-1 min-h-0"
          each={store.fsEntries()}
          keyExtractor={(entry) => entry.name}
          estimatedItemSize={56}
          contentClass="gap-1.5 py-1"
          empty={
            <EmptyState
              testID="ft-browse-empty"
              title={
                isRootLevel()
                  ? store.t("transfer.peer.noSharedRoots")
                  : store.t("transfer.table.empty")
              }
              hint={store.t("transfer.empty.emptyDirHint")}
            />
          }
        >
          {(entry) => (
            <EntryRow
              store={store}
              name={entry().name}
              size={entry().size}
              mtime={entry().mtime}
              isDir={entry().isDir}
            />
          )}
        </List>
      </If>
    </View>
  );
}
