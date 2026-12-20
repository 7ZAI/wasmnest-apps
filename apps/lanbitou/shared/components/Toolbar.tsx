import { Text, View } from "nsh";
import type { LanbitouStore } from "../store";
import type { SaveStatus, ViewMode } from "../types";
import { Button } from "../ui";

const MODES: Array<{ value: ViewMode; label: string }> = [
  { value: "edit", label: "editMode" },
  { value: "split", label: "splitMode" },
  { value: "preview", label: "previewMode" },
];

const STATUS_KEYS: Record<SaveStatus, string> = {
  idle: "saveStatusIdle",
  unsaved: "saveStatusUnsaved",
  saving: "saveStatusSaving",
  saved: "saveStatusSaved",
  error: "saveStatusError",
};

export function Toolbar(props: { store: LanbitouStore }) {
  const store = props.store;
  const archiveMode = () => store.archiveView() !== null;
  const hasActiveNote = () => store.activeNote() !== null && !archiveMode();
  const statusTone = () =>
    store.saveStatus() === "error"
      ? "text-danger-ink"
      : store.saveStatus() === "unsaved"
        ? "text-muted-foreground"
        : "text-muted-foreground";

  return (
    <View
      class="min-h-11 shrink-0 flex-row flex-wrap items-center gap-1 border-b border-border bg-card px-2 py-1"
      testID="toolbar"
    >
      <Button
        size="sm"
        variant="ghost"
        testID="toggle-sidebar"
        accessibilityLabel={store.t("toggleSidebar")}
        onPress={() => store.showSidebar.set(!store.showSidebar())}
      >
        {store.t("toggleSidebar")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="new-note"
        accessibilityLabel={store.t("newNote")}
        onPress={() => void store.handleCreate()}
      >
        {store.t("newNote")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="delete-note"
        disabled={!hasActiveNote()}
        accessibilityLabel={store.t("deleteNote")}
        onPress={() => store.requestDeleteActive()}
      >
        {store.t("deleteNote")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="save-note"
        disabled={!hasActiveNote()}
        accessibilityLabel={store.t("saveNow")}
        onPress={() => void store.saveActive()}
      >
        {store.t("saveNow")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="paste-clipboard"
        disabled={!hasActiveNote()}
        accessibilityLabel={store.t("pasteFromClipboard")}
        onPress={() => void store.pasteFromClipboard()}
      >
        {store.t("pasteFromClipboard")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="copy-selection"
        disabled={store.activeNote() === null && store.archiveView() === null}
        accessibilityLabel={store.t("copySelection")}
        onPress={() => void store.copySelection()}
      >
        {store.t("copySelection")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="insert-time-divider"
        disabled={!hasActiveNote()}
        accessibilityLabel={store.t("insertTimeDivider")}
        onPress={() => void store.insertDividerAtCursor()}
      >
        {store.t("insertTimeDivider")}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        testID="archive-scratch"
        disabled={!store.canArchive() || store.archiving()}
        busy={store.archiving()}
        accessibilityLabel={store.t("archiveScratch")}
        onPress={() => store.requestArchive()}
      >
        {store.t("archiveScratch")}
      </Button>

      <View class="flex-1" />

      <If when={!archiveMode()}>
        <Text testID="save-status" class={`text-xs ${statusTone()}`}>
          {store.t(STATUS_KEYS[store.saveStatus()])}
        </Text>
      </If>

      <View class="flex-row gap-0.5 rounded-(--radius) border border-border bg-muted p-0.5">
        <Each of={MODES} key={(mode) => mode.value}>
          {(mode) => (
            <Button
              size="sm"
              variant={store.viewMode() === mode().value ? "primary" : "ghost"}
              selected={store.viewMode() === mode().value}
              testID={`view-mode-${mode().value}`}
              accessibilityLabel={store.t(mode().label)}
              onPress={() => store.setViewMode(mode().value)}
            >
              {store.t(mode().label)}
            </Button>
          )}
        </Each>
      </View>

      <Button
        size="sm"
        variant="ghost"
        testID="open-settings"
        accessibilityLabel={store.t("settings")}
        onPress={() => store.openSettings()}
      >
        {store.t("settings")}
      </Button>
    </View>
  );
}
