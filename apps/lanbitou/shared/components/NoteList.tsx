import { cleanup, keymap, List, signal, Text, View } from "nsh";
import type { ViewRef } from "nsh";
import { isUntitled, relativeTime, type RelativeTime } from "../notes";
import type { LanbitouStore } from "../store";
import { SCRATCH_NOTE_ID, type Note } from "../types";
import { Button, TextField } from "../ui";
import { PencilGlyph, TrashGlyph } from "../ui/glyph";

export function NoteList(props: { store: LanbitouStore }) {
  const store = props.store;
  const editingId = signal<string | null>(null);
  const editingTitle = signal("");
  const hoveredId = signal<string | null>(null);
  const itemRefs: Record<string, ViewRef> = {};
  let unbindEscape: (() => void) | null = null;

  function moveFocus(fromId: string, direction: -1 | 1): void {
    const notes = store.notes();
    const index = notes.findIndex((note) => note.id === fromId);
    if (index < 0) return;
    const target = notes[index + direction];
    if (target) itemRefs[target.id]?.focus();
  }

  function displayTitle(note: Note): string {
    // 临时记事是默认文档：名字固定，不跟随正文首行
    if (note.id === SCRATCH_NOTE_ID) return store.t("scratchNote");
    return isUntitled(note) ? store.t("untitled") : note.title;
  }

  function subtitle(note: Note): string {
    if (note.id === SCRATCH_NOTE_ID) return store.t("scratchNoteHint");
    const relative: RelativeTime = relativeTime(note.updatedAt);
    switch (relative.kind) {
      case "never":
        return store.t("never");
      case "justNow":
        return store.t("justNow");
      case "minutes":
        return store.t("minutesAgo", { count: relative.count });
      case "hours":
        return store.t("hoursAgo", { count: relative.count });
      case "days":
        return store.t("daysAgo", { count: relative.count });
      default:
        return relative.date;
    }
  }

  function startRename(note: Note): void {
    editingId.set(note.id);
    editingTitle.set(note.title === "Untitled" ? "" : note.title);
    if (!unbindEscape) {
      unbindEscape = keymap.bind(
        "escape",
        () => {
          if (editingId() !== null) cancelRename();
        },
        { when: "always" },
      );
    }
  }

  function stopEscapeBinding(): void {
    unbindEscape?.();
    unbindEscape = null;
  }

  function commitRename(id: string): void {
    if (editingId() !== id) return;
    const title = editingTitle().trim();
    editingId.set(null);
    stopEscapeBinding();
    if (title !== "") void store.handleRename(id, title);
  }

  function cancelRename(): void {
    editingId.set(null);
    stopEscapeBinding();
  }

  cleanup(stopEscapeBinding);

  return (
    <List
      class="flex-1"
      testID="note-list"
      each={store.notes()}
      keyExtractor={(note) => note.id}
      estimatedItemSize={64}
      empty={
        <View class="px-4 py-8" testID="note-list-empty">
          <Text class="text-center text-sm text-muted-foreground">
            {store.query().trim() ? store.t("noSearchResults") : store.t("noNotes")}
          </Text>
        </View>
      }
    >
      {(note) => (
        <View
          class={`relative gap-1 border-b border-border px-3 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${
            note().id === store.activeNoteId() ? "bg-accent" : "hover:bg-muted"
          }`}
          onMouseEnter={() => hoveredId.set(note().id)}
          onMouseLeave={() => {
            if (hoveredId() === note().id) hoveredId.set(null);
          }}
        >
          <If when={note().id === store.activeNoteId()}>
            <View
              class="w-[3px] bg-primary"
              style={{ position: "absolute", left: 0, top: 0, bottom: 0 }}
              accessibilityElementsHidden
            />
          </If>
          <If
            when={editingId() === note().id}
            else={
              <View class="flex-row items-start gap-2">
                <View
                  testID={`note-item-${note().id}`}
                  class="flex-1 gap-1"
                  focusable
                  ref={(node) => {
                    itemRefs[note().id] = node;
                  }}
                  onPress={() => void store.selectNote(note().id)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      moveFocus(note().id, 1);
                    } else if (event.key === "ArrowUp") {
                      moveFocus(note().id, -1);
                    }
                  }}
                >
                  <Text class="truncate text-sm font-medium text-foreground">
                    {displayTitle(note())}
                  </Text>
                  <Text class="mt-1 text-xs text-muted-foreground">{subtitle(note())}</Text>
                </View>
                <If when={note().id !== SCRATCH_NOTE_ID}>
                  <View
                    class={`shrink-0 flex-row gap-0.5 transition-opacity duration-150 ease-out motion-reduce:transition-none ${
                      hoveredId() === note().id ? "opacity-100" : "opacity-0"
                    }`}
                  >
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-6 w-6 p-0"
                      tooltip={store.t("renameNote")}
                      testID={`note-rename-${note().id}`}
                      accessibilityLabel={store.t("renameNote")}
                      onPress={() => startRename(note())}
                    >
                      <PencilGlyph />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      class="h-6 w-6 p-0"
                      tooltip={store.t("deleteNote")}
                      testID={`note-delete-${note().id}`}
                      accessibilityLabel={store.t("deleteNote")}
                      onPress={() => store.requestDelete(note().id)}
                    >
                      <TrashGlyph color="danger-ink" />
                    </Button>
                  </View>
                </If>
              </View>
            }
          >
            <View class="flex-row items-center gap-1">
              <TextField
                class="flex-1"
                value={editingTitle()}
                onChange={editingTitle.set}
                onSubmit={() => commitRename(note().id)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    cancelRename();
                  }
                }}
                onBlur={() => commitRename(note().id)}
                testID={`note-title-input-${note().id}`}
                accessibilityLabel={store.t("renameNote")}
              />
            </View>
          </If>
        </View>
      )}
    </List>
  );
}
