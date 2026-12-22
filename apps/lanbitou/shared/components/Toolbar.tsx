import type { JSX } from "nsh";
import { Text, View } from "nsh";
import type { LanbitouStore } from "../store";
import type { SaveStatus, ViewMode } from "../types";
import { Button } from "../ui";
import {
  ArchiveGlyph,
  ClockGlyph,
  CopyGlyph,
  MenuGlyph,
  PasteGlyph,
  PlusGlyph,
  SaveGlyph,
  SettingsGlyph,
  TrashGlyph,
} from "../ui/glyph";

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

/** 工具栏图标按钮：32px 命中区、命中区与 Tauri 版 `--action-button-size` 一致。 */
function ToolbarButton(props: {
  children?: JSX.Element;
  label: string;
  testID: string;
  disabled?: boolean;
  busy?: boolean;
  onPress: () => void;
  class?: string;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      class={`h-8 w-8 shrink-0 p-0 ${props.class ?? ""}`}
      tooltip={props.label}
      accessibilityLabel={props.label}
      testID={props.testID}
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onPress}
    >
      {props.children}
    </Button>
  );
}

function Separator() {
  return <View class="mx-1 h-4 w-px shrink-0 bg-border" accessibilityElementsHidden />;
}

export function Toolbar(props: { store: LanbitouStore }) {
  const store = props.store;
  const archiveMode = () => store.archiveView() !== null;
  const hasActiveNote = () => store.activeNote() !== null && !archiveMode();
  const statusTone = () => (store.saveStatus() === "error" ? "text-danger-ink" : "text-muted-foreground");

  return (
    <View
      class="h-11 shrink-0 flex-row items-center gap-1 border-b border-border bg-card px-2"
      testID="toolbar"
    >
      <ToolbarButton
        testID="toggle-sidebar"
        label={store.t("toggleSidebar")}
        onPress={() => store.showSidebar.set(!store.showSidebar())}
      >
        <MenuGlyph />
      </ToolbarButton>
      <ToolbarButton
        testID="new-note"
        label={store.t("newNote")}
        onPress={() => void store.handleCreate()}
      >
        <PlusGlyph />
      </ToolbarButton>
      <ToolbarButton
        testID="delete-note"
        label={store.t("deleteNote")}
        disabled={!hasActiveNote()}
        onPress={() => store.requestDeleteActive()}
      >
        <TrashGlyph />
      </ToolbarButton>
      <ToolbarButton
        testID="save-note"
        label={store.t("saveNow")}
        disabled={!hasActiveNote()}
        onPress={() => void store.saveActive()}
      >
        <SaveGlyph />
      </ToolbarButton>

      <Separator />

      <ToolbarButton
        testID="paste-clipboard"
        label={store.t("pasteFromClipboard")}
        disabled={!hasActiveNote()}
        onPress={() => void store.pasteFromClipboard()}
      >
        <PasteGlyph />
      </ToolbarButton>
      <ToolbarButton
        testID="copy-selection"
        label={store.t("copySelection")}
        disabled={store.activeNote() === null && store.archiveView() === null}
        onPress={() => void store.copySelection()}
      >
        <CopyGlyph />
      </ToolbarButton>
      <ToolbarButton
        testID="insert-time-divider"
        label={store.t("insertTimeDivider")}
        disabled={!hasActiveNote()}
        onPress={() => void store.insertDividerAtCursor()}
      >
        <ClockGlyph />
      </ToolbarButton>

      <Separator />

      <ToolbarButton
        testID="archive-scratch"
        label={store.t("archiveScratch")}
        disabled={!store.canArchive() || store.archiving()}
        busy={store.archiving()}
        onPress={() => store.requestArchive()}
      >
        <ArchiveGlyph />
      </ToolbarButton>

      <View class="flex-1" />

      <If when={!archiveMode()}>
        <Text testID="save-status" class={`mr-2 text-xs ${statusTone()}`}>
          {store.t(STATUS_KEYS[store.saveStatus()])}
        </Text>
      </If>

      <View class="flex-row gap-0.5 rounded-(--radius-button) bg-muted p-0.5">
        <Each of={MODES} key={(mode) => mode.value}>
          {(mode) => (
            <Button
              size="sm"
              variant={store.viewMode() === mode().value ? "primary" : "ghost"}
              selected={store.viewMode() === mode().value}
              class="h-6 min-h-6 rounded-(--radius-tag) px-2 py-0"
              testID={`view-mode-${mode().value}`}
              accessibilityLabel={store.t(mode().label)}
              onPress={() => store.setViewMode(mode().value)}
            >
              {store.t(mode().label)}
            </Button>
          )}
        </Each>
      </View>

      <ToolbarButton
        testID="open-settings"
        label={store.t("settings")}
        class="ml-1"
        onPress={() => store.openSettings()}
      >
        <SettingsGlyph />
      </ToolbarButton>
    </View>
  );
}
