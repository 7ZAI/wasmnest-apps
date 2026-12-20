/**
 * LanbitouApp — 烂笔头主界面（NSH TSX）
 *
 * 左侧：笔记 / 归档侧栏（搜索、新建、列表、重命名 / 删除）；右侧：工具栏 +
 * 编辑（NSH `Editor`，Markdown）/ 预览（NSH `TextView`，原生 Markdown 渲染）+
 * 状态栏。设置、删除确认、归档确认走原生 `Dialog`。旧实现中的 `window.matchMedia`
 * 窄窗自动收起改为根布局 `onLayout` 按宽度切换。
 */
import { cleanup, keymap, Scroll, Text, View } from "nsh";
import { Editor, TextView } from "nsh/base";
import type { EditorRef } from "nsh/base";
import type { InputRef } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { ArchiveList } from "./components/ArchiveList";
import { NoteList } from "./components/NoteList";
import { SettingsDialog } from "./components/SettingsDialog";
import { StatusBar } from "./components/StatusBar";
import { Toolbar } from "./components/Toolbar";
import { createLanbitouStore, type LanbitouStore } from "./store";
import { SCRATCH_NOTE_ID } from "./types";
import { Button, ConfirmDialog, EmptyState, TextField } from "./ui";

function noteTitle(store: LanbitouStore, note: ReturnType<LanbitouStore["activeNote"]>): string {
  if (!note) return "";
  if (note.id === SCRATCH_NOTE_ID) return store.t("scratchNote");
  return note.title && note.title !== "Untitled" ? note.title : store.t("untitled");
}

function NotePane(props: { store: LanbitouStore; editorRef: (node: EditorRef) => void }) {
  const store = props.store;
  return (
    <View class="flex-1 flex-row overflow-hidden" testID="note-pane">
      <If when={store.viewMode() !== "preview"}>
        <View
          class={`flex-1 overflow-hidden ${
            store.viewMode() === "split" ? "border-r border-border" : ""
          }`}
          testID="note-editor"
        >
          <Editor
            ref={props.editorRef}
            class="flex-1"
            value={store.editorContent()}
            language="markdown"
            softWrap
            lineNumbers
            fontFamily={store.settings().fontFamily}
            fontSize={store.settings().fontSize}
            accessibilityLabel={store.t("editorPane")}
            onChange={({ value }) => store.onContentChange(value)}
            onSelectionChange={({ selections }) => store.onEditorSelection(selections)}
            onScroll={({ offset }) => store.onEditorScroll(offset.y)}
            onBlur={() => store.onEditorBlur()}
          />
        </View>
      </If>
      <If when={store.viewMode() !== "edit"}>
        <Scroll class="flex-1" testID="markdown-preview">
          <View class="p-4" testID="preview-pane">
            <TextView markdown={store.previewContent()} selectable />
          </View>
        </Scroll>
      </If>
    </View>
  );
}

function ArchivePane(props: { store: LanbitouStore; editorRef: (node: EditorRef) => void }) {
  const store = props.store;
  const content = () => store.archiveView()?.content ?? "";
  return (
    <View class="flex-1 flex-row overflow-hidden" testID="archive-pane">
      <If when={store.viewMode() !== "preview"}>
        <View
          class={`flex-1 overflow-hidden ${
            store.viewMode() === "split" ? "border-r border-border" : ""
          }`}
          testID="archive-editor"
        >
          <Editor
            ref={props.editorRef}
            class="flex-1"
            value={content()}
            language="markdown"
            softWrap
            lineNumbers
            readOnly
            fontFamily={store.settings().fontFamily}
            fontSize={store.settings().fontSize}
            accessibilityLabel={store.t("archiveReadOnly")}
          />
        </View>
      </If>
      <If when={store.viewMode() !== "edit"}>
        <Scroll class="flex-1" testID="archive-preview">
          <View class="p-4">
            <TextView markdown={content()} selectable />
          </View>
        </Scroll>
      </If>
    </View>
  );
}

function EmptyPane(props: { store: LanbitouStore }) {
  const store = props.store;
  return (
    <View class="flex-1 items-center justify-center gap-3 p-6" testID="empty-state">
      <EmptyState title={store.t("noNotes")} hint={store.t("noNotesHint")} />
      <Button variant="primary" testID="empty-create-note" onPress={() => void store.handleCreate()}>
        {store.t("newNote")}
      </Button>
    </View>
  );
}

export function LanbitouApp() {
  const bridge = createHostBridge();
  let activeEditor: EditorRef | undefined;
  let archiveEditor: EditorRef | undefined;
  let searchInput: InputRef | undefined;
  const store = createLanbitouStore(bridge, {
    active: () => activeEditor,
    archive: () => archiveEditor,
  });
  store.attachBridgeEvents();
  bridge.reportRoute("/");
  cleanup(() => store.dispose());
  queueMicrotask(() => void store.init());

  // 全局快捷键（绑定随组件卸载移除；编辑器内 Ctrl+S / Ctrl+F 由编辑器自己优先）
  keymap.bind("mod+s", () => {
    if (store.archiveView() === null) void store.saveActive();
  });
  keymap.bind("mod+f", () => {
    store.showSidebar.set(true);
    store.switchTab("notes");
    searchInput?.focus();
  });
  keymap.bind(
    "mod+shift+f",
    () => {
      store.showSidebar.set(true);
      store.switchTab("notes");
      searchInput?.focus();
    },
    { when: "always" },
  );
  keymap.bind(
    "mod+\\",
    () => {
      store.showSidebar.set(!store.showSidebar());
    },
    { when: "always" },
  );
  keymap.bind("mod+n", () => {
    void store.handleCreate();
  });
  keymap.bind("mod+shift+t", () => {
    if (store.archiveView() === null) void store.insertDividerAtCursor();
  });

  // 窄窗（≤920px）自动收起侧栏；用户仍可用工具栏按钮手动展开
  let narrowState: boolean | null = null;
  function onRootLayout(width: number): void {
    const narrow = width <= 920;
    if (narrowState === narrow) return;
    narrowState = narrow;
    store.showSidebar.set(!narrow);
  }

  return (
    <View
      class="flex-1 flex-row overflow-hidden bg-background text-foreground"
      testID="lanbitou-root"
      onLayout={({ bounds }) => onRootLayout(bounds.size.width)}
    >
      <If when={store.showSidebar()}>
        <View class="w-64 shrink-0 flex-col border-r border-border bg-card" testID="sidebar">
          <View class="flex-row gap-1 border-b border-border p-2" testID="sidebar-tabs">
            <Button
              class="flex-1"
              size="sm"
              variant={store.sidebarTab() === "notes" ? "primary" : "ghost"}
              selected={store.sidebarTab() === "notes"}
              testID="sidebar-tab-notes"
              accessibilityLabel={store.t("tabNotes")}
              onPress={() => store.switchTab("notes")}
            >
              {store.t("tabNotes")}
            </Button>
            <Button
              class="flex-1"
              size="sm"
              variant={store.sidebarTab() === "archives" ? "primary" : "ghost"}
              selected={store.sidebarTab() === "archives"}
              testID="sidebar-tab-archives"
              accessibilityLabel={store.t("tabArchives")}
              onPress={() => store.switchTab("archives")}
            >
              {store.t("tabArchives")}
            </Button>
          </View>

          <If when={store.sidebarTab() === "notes"}>
            <View class="gap-2 border-b border-border p-2">
              <Button
                variant="primary"
                testID="sidebar-new-note"
                onPress={() => void store.handleCreate()}
              >
                {store.t("newNote")}
              </Button>
              <View class="flex-row items-center gap-1">
                <TextField
                  class="flex-1"
                  value={store.searchInput()}
                  onChange={store.setSearchInput}
                  placeholder={store.t("searchPlaceholder")}
                  accessibilityLabel={store.t("searchPlaceholder")}
                  inputRef={(node) => (searchInput = node)}
                  testID="search-input"
                />
                <If when={store.searchInput().length > 0}>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID="search-clear"
                    accessibilityLabel={store.t("clearSearch")}
                    onPress={() => store.clearSearch()}
                  >
                    {store.t("clearSearch")}
                  </Button>
                </If>
              </View>
            </View>
          </If>

          <View class="flex-1">
            <If when={store.sidebarTab() === "notes"} else={<ArchiveList store={store} />}>
              <NoteList store={store} />
            </If>
          </View>
        </View>
      </If>

      <View class="flex-1 flex-col overflow-hidden">
        <Toolbar store={store} />

        <If when={store.archiveView() !== null}>
          <View
            class="flex-row items-center gap-2 border-b border-border bg-card px-3 py-1.5"
            testID="archive-banner"
          >
            <Text class="truncate text-sm font-medium text-foreground">
              {store.archiveView()?.archive.title ?? ""}
            </Text>
            <Text class="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
              {store.t("archiveReadOnly")}
            </Text>
            <View class="flex-1" />
            <Button
              size="sm"
              variant="ghost"
              testID="archive-close"
              onPress={() => store.closeArchive()}
            >
              {store.t("backToNotes")}
            </Button>
          </View>
        </If>

        <View class="flex-1 flex-row overflow-hidden">
          <If when={store.archiveView() !== null}>
            <ArchivePane store={store} editorRef={(node) => (archiveEditor = node)} />
          </If>
          <If when={store.archiveView() === null && store.activeNote() !== null}>
            <NotePane store={store} editorRef={(node) => (activeEditor = node)} />
          </If>
          <If when={store.archiveView() === null && store.activeNote() === null}>
            <EmptyPane store={store} />
          </If>
        </View>

        <StatusBar store={store} />
      </View>

      <If when={store.showSettings()}>
        <SettingsDialog store={store} />
      </If>

      <If when={store.deleteTarget() !== null}>
        <ConfirmDialog
          open={true}
          onClose={() => store.cancelDelete()}
          title={store.t("deleteConfirmTitle")}
          body={store.t("deleteConfirmBody", { title: noteTitle(store, store.deleteTarget()) })}
          cancelLabel={store.t("cancel")}
          confirmLabel={store.t("deleteNote")}
          onConfirm={() => void store.confirmDelete()}
          testID="delete-confirm"
          dialogTestID="delete-confirm-dialog"
          cancelTestID="delete-confirm-cancel"
          confirmTestID="delete-confirm-ok"
        />
      </If>

      <If when={store.archiveConfirm()}>
        <ConfirmDialog
          open={true}
          onClose={() => store.cancelArchiveConfirm()}
          title={store.t("archiveConfirmTitle")}
          body={store.t("archiveConfirmBody")}
          cancelLabel={store.t("cancel")}
          confirmLabel={store.t("archiveScratch")}
          busy={store.archiving()}
          onConfirm={() => void store.confirmArchive()}
          testID="archive-confirm"
          dialogTestID="archive-confirm-dialog"
          cancelTestID="archive-confirm-cancel"
          confirmTestID="archive-confirm-ok"
        />
      </If>
    </View>
  );
}
