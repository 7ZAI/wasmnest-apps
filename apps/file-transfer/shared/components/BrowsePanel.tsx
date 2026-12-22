/** Remote shared-folder browser (desktop table / mobile list), shared by both surfaces. */
import { Scroll, Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import { formatBytes, formatModified } from "../format";
import { FileTypeIcon } from "./FileTypeIcon";
import { Button, CheckGlyph, EmptyState, Hint, Notice, Tag } from "../ui";

function EntryRow(props: {
  store: FileTransferStore;
  name: string;
  size: number;
  mtime: number;
  isDir: boolean;
}) {
  const store = props.store;
  const selected = () => store.fsSelectedNames().includes(props.name);
  const rowClass = () =>
    `flex-row items-center border-b border-border ${selected() ? "bg-accent" : "bg-card"}`;
  return (
    <View
      testID={`ft-entry-${props.name}`}
      class={rowClass()}
      onPress={props.isDir ? () => void store.cd(props.name) : undefined}
    >
      <View class="w-8 items-center py-2">
        <If when={!props.isDir}>
          <View
            testID={`ft-select-${props.name}`}
            role="checkbox"
            accessibilityLabel={props.name}
            accessibilityState={{ checked: selected() }}
            onPress={() => store.toggleSelect(props.name)}
            class={`h-4 w-4 items-center justify-center rounded-[4px] border ${
              selected() ? "border-primary bg-primary" : "border-input bg-background"
            }`}
          >
            <If when={selected()}>
              <CheckGlyph />
            </If>
          </View>
        </If>
      </View>
      <View class="min-w-0 flex-1 flex-row items-center gap-2 py-2 pr-2">
        <FileTypeIcon name={props.name} isDir={props.isDir} testID={`ft-file-icon-${props.name}`} />
        <Text
          style={{ numberOfLines: 1 }}
          class={`min-w-0 flex-1 text-sm ${props.isDir ? "font-medium text-foreground" : "text-foreground"}`}
        >
          {props.name}
        </Text>
      </View>
      <View class="w-[90px] py-2">
        <Text style={{ numberOfLines: 1 }} class="text-xs text-muted-foreground">
          {props.isDir ? "—" : formatBytes(props.size, store.t)}
        </Text>
      </View>
      <View class="w-[130px] py-2 pr-2">
        <Text style={{ numberOfLines: 1 }} class="text-xs text-muted-foreground">
          {formatModified(props.mtime)}
        </Text>
      </View>
    </View>
  );
}

function TableHeader(props: { store: FileTransferStore }) {
  const store = props.store;
  const fileNames = () => store.fsEntries().filter((entry) => !entry.isDir).map((entry) => entry.name);
  const allSelected = () => {
    const files = fileNames();
    return files.length > 0 && files.every((name) => store.fsSelectedNames().includes(name));
  };
  const someSelected = () => {
    const files = fileNames();
    const picked = files.filter((name) => store.fsSelectedNames().includes(name)).length;
    return picked > 0 && !allSelected();
  };
  return (
    <View class="flex-row items-center border-b border-border-strong bg-muted/40">
      <View class="w-8 items-center py-2">
        <If when={fileNames().length > 0}>
          <View
            testID="ft-toggle-all"
            role="checkbox"
            accessibilityLabel={store.t("transfer.table.selectAll")}
            accessibilityState={{ checked: allSelected() ? true : someSelected() ? "mixed" : false }}
            onPress={() => store.toggleAll()}
            class={`h-4 w-4 items-center justify-center rounded-[4px] border ${
              allSelected() || someSelected() ? "border-primary bg-primary" : "border-input bg-background"
            }`}
          >
            <If when={allSelected()}>
              <CheckGlyph />
            </If>
            <If when={someSelected()}>
              <View class="h-0.5 w-2 rounded-full bg-primary-foreground" />
            </If>
          </View>
        </If>
      </View>
      <Text class="min-w-0 flex-1 px-2 py-2 text-xs font-medium text-muted-foreground">
        {store.t("transfer.table.name")}
      </Text>
      <Text class="w-[90px] py-2 text-xs font-medium text-muted-foreground">
        {store.t("transfer.table.size")}
      </Text>
      <Text class="w-[130px] py-2 pr-2 text-xs font-medium text-muted-foreground">
        {store.t("transfer.table.modified")}
      </Text>
    </View>
  );
}

function EmptyFolderIcon() {
  return <FileTypeIcon name="folder" isDir />;
}

export function BrowsePanel(props: { store: FileTransferStore; desktopEmptyChecks?: boolean }) {
  const store = props.store;
  const hasRoots = () => store.rootItems().length > 0;
  const peerOnline = () => store.peer().online;
  const noDownloadDir = () => props.desktopEmptyChecks === true && store.settings().downloadDir === "";
  const isRootLevel = () => store.fsCurrentRoot() === null;
  const showBrowse = () => hasRoots() && peerOnline() && !noDownloadDir();

  return (
    <View class="flex-1 min-h-0 gap-2" testID="ft-browse-panel">
      <If when={!hasRoots()}>
        <EmptyState
          testID="ft-empty-no-roots"
          class="flex-1"
          icon={<EmptyFolderIcon />}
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
          class="flex-1"
          icon={<EmptyFolderIcon />}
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
          class="flex-1"
          icon={<EmptyFolderIcon />}
          title={store.t("transfer.empty.noDownloadDir")}
          hint={store.t("transfer.empty.noDownloadDirHint")}
        >
          <Button size="sm" variant="primary" testID="ft-empty-pick-dir" onPress={() => void store.pickDownloadDir()}>
            {store.t("transfer.settings.chooseDir")}
          </Button>
        </EmptyState>
      </If>
      <If when={showBrowse()}>
        <View class="flex-row flex-wrap items-center gap-1" testID="ft-crumbbar">
          <Each of={store.fsBreadcrumb()} key={(crumb, index) => `${index}-${crumb.path}`}>
            {(crumb, index) => (
              <View class="flex-row items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  class="px-1.5"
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
            busy={store.fsLoading()}
            disabled={store.fsLoading()}
            onPress={() => void store.refreshFs()}
          >
            {store.t("transfer.topbar.refresh")}
          </Button>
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
            <Button size="sm" variant="ghost" testID="ft-clear-selection" onPress={() => store.clearSelection()}>
              {store.t("transfer.table.clearSelection")}
            </Button>
          </View>
        </If>
        <View class="flex-1 min-h-0 overflow-hidden rounded-(--radius-card) border border-border bg-card">
          <TableHeader store={store} />
          <Scroll testID="ft-browse-list" class="flex-1 min-h-0">
            <If when={store.fsLoading()}>
              <View class="px-3 py-3">
                <Hint testID="ft-browse-loading">{store.t("transfer.table.loading")}</Hint>
              </View>
            </If>
            <If when={!store.fsLoading() && store.fsEntries().length === 0}>
              <View class="px-3 py-6">
                <EmptyState
                  testID="ft-browse-empty"
                  title={
                    isRootLevel()
                      ? store.t("transfer.peer.noSharedRoots")
                      : store.t("transfer.table.empty")
                  }
                  hint={store.t("transfer.empty.emptyDirHint")}
                />
              </View>
            </If>
            <Each of={store.fsEntries()} key={(entry) => entry.name}>
              {(entry) => (
                <EntryRow
                  store={store}
                  name={entry().name}
                  size={entry().size}
                  mtime={entry().mtime}
                  isDir={entry().isDir}
                />
              )}
            </Each>
          </Scroll>
        </View>
      </If>
    </View>
  );
}
