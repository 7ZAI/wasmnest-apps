/**
 * Lanbitou NSH signal store：笔记 / 归档 / 设置 / 工作上下文 / 自动保存 / 剪贴板
 *
 * 所有持久化经 Rust 命令面（`app.invoke`），前端不碰文件系统。界面只读这里的
 * signal 与调用这里的方法；宿主事件（back / locale / theme / active）由
 * `LanbitouApp` 接线进来。
 */
import { computed, setColorScheme, signal, type Accessor, type Signal } from "nsh";
import type { EditorRef } from "nsh/base";
import {
  describeHostError,
  type HostBridge,
} from "../../../shared/nsh-sdk/index";
import { localDateString } from "./archive";
import { AutoSaveController } from "./autoSave";
import { normalizeLocale, translate, type AppLocale } from "./i18n";
import { normalizeContext, normalizeSettings } from "./settings";
import {
  buildInsertion,
  dividerRemoved,
  formatDivider,
  insertAtCursor,
  shouldAutoInsert,
} from "./timeDivider";
import {
  countWords,
  sortNotes,
  upsertNote,
} from "./notes";
import {
  DEFAULT_CONTEXT,
  DEFAULT_SETTINGS,
  PREVIEW_DEBOUNCE_MS,
  SCRATCH_NOTE_ID,
  type Archive,
  type ArchiveDetail,
  type CursorPosition,
  type Locale,
  type Note,
  type NoteSettings,
  type SaveStatus,
  type SidebarTab,
  type ViewMode,
  type WorkingContext,
} from "./types";

export interface ArchiveOutcome {
  archive: Archive;
  source: Note;
}

export interface EditorHandles {
  active: () => EditorRef | undefined;
  archive: () => EditorRef | undefined;
}

const CONTEXT_SAVE_DEBOUNCE_MS = 300;
const SEARCH_DEBOUNCE_MS = 200;
const TOAST_MS = 2400;

function afterFrame(fn: () => void): void {
  requestAnimationFrame(() => fn());
}

export function createLanbitouStore(bridge: HostBridge, editors: EditorHandles) {
  // ==================== 基础状态 ====================
  const locale = signal<AppLocale>(normalizeLocale(bridge.params.locale));
  const t = (key: string, params?: Record<string, unknown>): string =>
    translate(locale(), key, params);

  const settings = signal<NoteSettings>(normalizeSettings(DEFAULT_SETTINGS));
  const settingsLoaded = signal(false);
  const viewMode = signal<ViewMode>("split");
  const showSidebar = signal(true);
  const sidebarTab = signal<SidebarTab>("notes");

  const notes = signal<Note[]>([]);
  const activeNoteId = signal<string | null>(null);
  const query = signal("");
  const searchInput = signal("");
  const loading = signal(false);
  const listError = signal<string | null>(null);

  const archives = signal<Archive[]>([]);
  const archivesLoading = signal(false);

  const context = signal<WorkingContext>(normalizeContext(DEFAULT_CONTEXT));
  const editorContent = signal("");
  const previewContent = signal("");
  const archiveView = signal<ArchiveDetail | null>(null);

  const showSettings = signal(false);
  const deleteTarget = signal<Note | null>(null);
  const archiveConfirm = signal(false);
  const archiving = signal(false);
  const toast = signal("");
  const saveStatus = signal<SaveStatus>("idle");
  const saveError = signal<string | null>(null);

  const activeNote: Accessor<Note | null> = computed(
    () => notes().find((note) => note.id === activeNoteId()) ?? null,
  );
  const scratchNote: Accessor<Note | null> = computed(
    () => notes().find((note) => note.id === SCRATCH_NOTE_ID) ?? null,
  );
  const canArchive: Accessor<boolean> = computed(() => {
    if (activeNote()?.id === SCRATCH_NOTE_ID) return editorContent().trim().length > 0;
    return (scratchNote()?.content.trim().length ?? 0) > 0;
  });
  const displayContent: Accessor<string> = computed(
    () => archiveView()?.content ?? editorContent(),
  );
  const charCount: Accessor<number> = computed(() => displayContent().length);
  const wordCount: Accessor<number> = computed(() => countWords(displayContent()));

  // ==================== 定时器与监听 ====================
  let previousContent = "";
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let previewTimer: ReturnType<typeof setTimeout> | null = null;
  let contextTimer: ReturnType<typeof setTimeout> | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  const disposers: Array<() => void> = [];

  function clearTimer(handle: ReturnType<typeof setTimeout> | null): null {
    if (handle) clearTimeout(handle);
    return null;
  }

  // ==================== 主题 / 语言 ====================
  function applyTheme(): void {
    try {
      setColorScheme(settings().theme);
    } catch {
      // 无头 / 非 UI 宿主没有外观 API：主题跟随宿主即可
    }
  }

  function applyLocale(next: Locale): void {
    locale.set(normalizeLocale(next));
  }

  // ==================== 自动保存 ====================
  const autoSave = new AutoSaveController({
    mode: () => settings().autoSaveMode,
    debounceMs: () => settings().autoSaveDebounce,
    save: async (id, content) => {
      await saveNote(id, content);
    },
    onChange: () => {
      saveStatus.set(autoSave.status);
      saveError.set(autoSave.lastError);
    },
  });

  // ==================== Toast ====================
  function showToast(message: string): void {
    toast.set(message);
    toastTimer = clearTimer(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toast.set("");
    }, TOAST_MS);
  }

  // ==================== 工作上下文 ====================
  function cancelContextSave(): void {
    contextTimer = clearTimer(contextTimer);
  }

  function scheduleContextSave(): void {
    cancelContextSave();
    contextTimer = setTimeout(() => {
      contextTimer = null;
      void bridge
        .appInvoke("lanbitou.save-context", { context: context() })
        .catch((error) => {
          console.error("[Lanbitou] save context failed:", error);
        });
    }, CONTEXT_SAVE_DEBOUNCE_MS);
  }

  function patchContext(partial: Partial<WorkingContext>): void {
    context.set({ ...context(), ...partial });
    scheduleContextSave();
  }

  async function flushContext(): Promise<void> {
    cancelContextSave();
    await bridge.appInvoke("lanbitou.save-context", { context: context() });
  }

  function markDividerDeleted(noteId: string): void {
    if (context().deletedDividerNotes.includes(noteId)) return;
    patchContext({ deletedDividerNotes: [...context().deletedDividerNotes, noteId] });
  }

  async function loadContext(): Promise<void> {
    const raw = await bridge.appInvoke("lanbitou.read-context");
    context.set(normalizeContext(raw));
  }

  // ==================== 设置 ====================
  async function loadSettings(): Promise<void> {
    const raw = await bridge.appInvoke("lanbitou.read-settings");
    settings.set(normalizeSettings(raw));
    settingsLoaded.set(true);
  }

  async function saveSettings(next: NoteSettings): Promise<void> {
    const normalized = normalizeSettings(next);
    await bridge.appInvoke("lanbitou.save-settings", { settings: normalized });
    settings.set(normalized);
    applyLocale(normalized.language);
    applyTheme();
  }

  function setViewMode(mode: ViewMode): void {
    viewMode.set(mode);
    if (!settingsLoaded() || settings().viewMode === mode) return;
    void saveSettings({ ...settings(), viewMode: mode }).catch((error) => {
      console.error("[Lanbitou] persist view mode failed:", error);
    });
  }

  // ==================== 笔记命令 ====================
  function setNotesFromResult(result: unknown): void {
    notes.set(sortNotes((Array.isArray(result) ? result : []) as Note[]));
  }

  async function refresh(): Promise<void> {
    const needle = query().trim();
    const result = needle
      ? await bridge.appInvoke("lanbitou.search-notes", { query: needle })
      : await bridge.appInvoke("lanbitou.list-notes");
    setNotesFromResult(result);
  }

  async function loadNotes(): Promise<void> {
    loading.set(true);
    listError.set(null);
    try {
      await refresh();
    } catch (error) {
      listError.set(describeHostError(error));
    } finally {
      loading.set(false);
    }
  }

  function scheduleSearch(value: string): void {
    searchTimer = clearTimer(searchTimer);
    searchTimer = setTimeout(() => {
      searchTimer = null;
      query.set(value);
      void refresh().catch((error) => {
        listError.set(describeHostError(error));
      });
    }, SEARCH_DEBOUNCE_MS);
  }

  function setSearchInput(value: string): void {
    searchInput.set(value);
    scheduleSearch(value);
  }

  function clearSearch(): void {
    searchTimer = clearTimer(searchTimer);
    searchInput.set("");
    query.set("");
    void refresh().catch((error) => {
      listError.set(describeHostError(error));
    });
  }

  async function upsertFromCommand(command: string, args: unknown = null): Promise<Note> {
    const note = await bridge.appInvoke<Note>(command, args);
    notes.set(upsertNote(notes(), note));
    return note;
  }

  async function openNote(id: string): Promise<Note> {
    const note = await bridge.appInvoke<Note>("lanbitou.open-note", { id });
    notes.set(upsertNote(notes(), note));
    return note;
  }

  async function saveNote(id: string, content: string): Promise<Note> {
    return upsertFromCommand("lanbitou.save-note", { id, content });
  }

  async function createNote(): Promise<Note> {
    const note = await bridge.appInvoke<Note>("lanbitou.create-note");
    searchTimer = clearTimer(searchTimer);
    searchInput.set("");
    query.set("");
    notes.set(upsertNote(notes(), note));
    activeNoteId.set(note.id);
    return note;
  }

  async function renameNote(id: string, title: string): Promise<Note> {
    return upsertFromCommand("lanbitou.rename-note", { id, title });
  }

  async function ensureScratch(): Promise<Note> {
    return upsertFromCommand("lanbitou.ensure-scratch");
  }

  async function loadArchives(): Promise<void> {
    archivesLoading.set(true);
    try {
      const result = (await bridge.appInvoke("lanbitou.list-archives")) as Archive[];
      archives.set(Array.isArray(result) ? [...result] : []);
    } finally {
      archivesLoading.set(false);
    }
  }

  async function archiveScratch(today: string, fallbackStart: string): Promise<ArchiveOutcome> {
    const outcome = await bridge.appInvoke<ArchiveOutcome>("lanbitou.archive-scratch", {
      today,
      fallbackStart,
    });
    notes.set(upsertNote(notes(), outcome.source));
    archives.set([
      outcome.archive,
      ...archives().filter((archive) => archive.id !== outcome.archive.id),
    ]);
    return outcome;
  }

  async function openArchive(id: string): Promise<ArchiveDetail> {
    return bridge.appInvoke<ArchiveDetail>("lanbitou.open-archive", { id });
  }

  // ==================== 编辑器内容与保存 ====================
  function cancelPreview(): void {
    previewTimer = clearTimer(previewTimer);
  }

  function schedulePreview(value: string): void {
    cancelPreview();
    previewTimer = setTimeout(() => {
      previewTimer = null;
      previewContent.set(value);
    }, PREVIEW_DEBOUNCE_MS);
  }

  function loadNoteIntoEditor(note: Note): void {
    cancelPreview();
    editorContent.set(note.content);
    previewContent.set(note.content);
    previousContent = note.content;
  }

  function applyContent(content: string, cursor: CursorPosition | null): void {
    cancelPreview();
    editorContent.set(content);
    previewContent.set(content);
    previousContent = content;
    if (cursor) setEditorCursor(cursor);
  }

  function onContentChange(value: string): void {
    const previous = previousContent;
    // 程序化写入（打开笔记 / 自动插入分隔符）会回流同值事件：不算用户编辑
    if (value === previous) return;
    const prev = previous;
    previousContent = value;
    editorContent.set(value);
    schedulePreview(value);

    const noteId = activeNoteId();
    if (!noteId) return;

    if (dividerRemoved(prev, value, settings().timeDivider.format)) {
      markDividerDeleted(noteId);
    }
    patchContext({ lastEditTimestamp: Date.now() });
    autoSave.schedule(noteId, value);
  }

  async function saveActive(): Promise<boolean> {
    const note = activeNote();
    if (!note) return false;
    const ok = await autoSave.saveNow(note.id, editorContent());
    if (!ok) showToast(t("saveFailed"));
    else patchContext({ lastEditTimestamp: Date.now() });
    return ok;
  }

  async function flushPendingSave(): Promise<boolean> {
    if (!activeNoteId() || !autoSave.hasPending()) return true;
    return saveActive();
  }

  // ==================== 编辑器光标 / 滚动 ====================
  async function readActiveCursor(): Promise<CursorPosition | null> {
    const editor = editors.active();
    if (!editor) return null;
    try {
      const selections = await editor.selections();
      const last = selections[selections.length - 1];
      if (!last) return null;
      return { line: last.head.line + 1, ch: last.head.column };
    } catch {
      return null;
    }
  }

  function setEditorCursor(cursor: CursorPosition): void {
    const editor = editors.active();
    if (!editor) return;
    const position = {
      line: Math.max(0, cursor.line - 1),
      column: Math.max(0, cursor.ch),
    };
    editor.setSelections([{ anchor: position, head: position }]);
  }

  function focusActiveEditor(): void {
    afterFrame(() => editors.active()?.focus());
  }

  function onEditorSelection(selections: Array<{ head: { line: number; column: number } }>): void {
    const last = selections[selections.length - 1];
    if (!last) return;
    patchContext({ cursorPosition: { line: last.head.line + 1, ch: last.head.column } });
  }

  function onEditorScroll(offsetY: number): void {
    patchContext({ scrollPosition: Math.round(offsetY) });
  }

  // ==================== 笔记操作 ====================
  async function selectNote(id: string): Promise<void> {
    if (id === activeNoteId() && archiveView() === null) return;
    if (!(await flushPendingSave())) return;
    archiveView.set(null);

    try {
      const note = await openNote(id);
      activeNoteId.set(id);
      loadNoteIntoEditor(note);
      patchContext({ lastOpenedNoteId: id });
      focusActiveEditor();
      void maybeAutoInsertDivider(note);
    } catch (error) {
      showToast(t("openFailed"));
      console.error("[Lanbitou] open note failed:", error);
    }
  }

  async function handleCreate(): Promise<void> {
    if (!(await flushPendingSave())) return;
    archiveView.set(null);
    try {
      const note = await createNote();
      loadNoteIntoEditor(note);
      patchContext({ lastOpenedNoteId: note.id, cursorPosition: null, scrollPosition: null });
      focusActiveEditor();
    } catch (error) {
      console.error("[Lanbitou] create note failed:", error);
      showToast(t("saveFailed"));
    }
  }

  function requestDeleteActive(): void {
    if (activeNote()) deleteTarget.set(activeNote());
  }

  function requestDelete(id: string): void {
    deleteTarget.set(notes().find((note) => note.id === id) ?? null);
  }

  function cancelDelete(): void {
    deleteTarget.set(null);
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget();
    deleteTarget.set(null);
    if (!target) return;

    const deletingActive = activeNoteId() === target.id;
    if (deletingActive) autoSave.cancel();

    try {
      await bridge.appInvoke("lanbitou.delete-note", { id: target.id });
      notes.set(notes().filter((note) => note.id !== target.id));
      if (activeNoteId() === target.id) {
        activeNoteId.set(notes()[0]?.id ?? null);
      }
    } catch (error) {
      console.error("[Lanbitou] delete note failed:", error);
      showToast(t("saveFailed"));
      return;
    }

    if (deletingActive) {
      cancelPreview();
      editorContent.set("");
      previewContent.set("");
      previousContent = "";
      const nextId = activeNoteId();
      if (nextId) {
        try {
          const note = await openNote(nextId);
          loadNoteIntoEditor(note);
          focusActiveEditor();
        } catch (error) {
          console.error("[Lanbitou] reopen after delete failed:", error);
        }
      }
    }
    patchContext({
      lastOpenedNoteId: activeNoteId(),
      cursorPosition: null,
      scrollPosition: null,
    });
  }

  async function handleRename(id: string, title: string): Promise<void> {
    // 重命名 = 从磁盘读正文、改首行、写回：先把待保存内容落盘，
    // 否则磁盘旧内容会覆盖编辑器里尚未保存的编辑
    if (!(await flushPendingSave())) return;
    try {
      const note = await renameNote(id, title);
      if (id === activeNoteId()) {
        loadNoteIntoEditor(note);
        // 重命名已由 Rust 落盘：再存一次同内容只为同步保存状态
        await autoSave.saveNow(id, note.content);
      }
    } catch (error) {
      console.error("[Lanbitou] rename failed:", error);
      showToast(t("saveFailed"));
    }
  }

  // ==================== 归档 ====================
  function switchTab(tab: SidebarTab): void {
    sidebarTab.set(tab);
    if (tab === "notes" && archiveView()) closeArchive();
  }

  async function handleOpenArchive(id: string): Promise<void> {
    if (archiveView()?.archive.id === id) return;
    if (!(await flushPendingSave())) return;
    try {
      const detail = await openArchive(id);
      archiveView.set(detail);
      cancelPreview();
      previewContent.set(detail.content);
      sidebarTab.set("archives");
    } catch (error) {
      console.error("[Lanbitou] open archive failed:", error);
      showToast(t("openArchiveFailed"));
    }
  }

  function closeArchive(): void {
    archiveView.set(null);
    focusActiveEditor();
  }

  function requestArchive(): void {
    if (!canArchive() || archiving()) return;
    archiveConfirm.set(true);
  }

  function cancelArchiveConfirm(): void {
    archiveConfirm.set(false);
  }

  async function confirmArchive(): Promise<void> {
    archiveConfirm.set(false);
    if (archiving()) return;
    archiving.set(true);
    try {
      if (!(await flushPendingSave())) return;
      const createdAt = scratchNote()?.createdAt ?? 0;
      const outcome = await archiveScratch(
        localDateString(),
        localDateString(createdAt > 0 ? new Date(createdAt) : new Date()),
      );
      if (activeNoteId() === SCRATCH_NOTE_ID) {
        autoSave.cancel();
        loadNoteIntoEditor(outcome.source);
      }
      patchContext({ lastEditTimestamp: null });
      showToast(t("archivedTo", { name: outcome.archive.title }));
      await loadArchives();
    } catch (error) {
      console.error("[Lanbitou] archive failed:", error);
      showToast(t("archiveFailed"));
    } finally {
      archiving.set(false);
    }
  }

  // ==================== 时间分隔符 ====================
  function dividerText(): string {
    return formatDivider(new Date(), settings().timeDivider.format, locale());
  }

  async function insertDividerAtCursor(): Promise<void> {
    const note = activeNote();
    if (!note) return;
    const cursor = await readActiveCursor();
    const result = insertAtCursor(editorContent(), dividerText(), cursor);
    applyContent(result.content, result.cursor);
    void autoSave.saveNow(note.id, result.content);
  }

  async function maybeAutoInsertDivider(note: Note): Promise<void> {
    const td = settings().timeDivider;
    const now = Date.now();
    if (
      !shouldAutoInsert({
        settings: td,
        noteId: note.id,
        deletedDividerNotes: context().deletedDividerNotes,
        lastEditTimestamp: context().lastEditTimestamp,
        now,
      })
    ) {
      return;
    }

    const cursor = td.position === "cursor" ? await readActiveCursor() : null;
    const result = buildInsertion(editorContent(), dividerText(), td.position, cursor);
    applyContent(result.content, result.cursor);
    void autoSave.saveNow(note.id, result.content);
  }

  // ==================== 剪贴板 ====================
  async function readClipboard(): Promise<string | null> {
    const result = (await bridge.appInvoke("lanbitou.clipboard-read")) as
      | { text?: string | null }
      | null;
    return typeof result?.text === "string" ? result.text : null;
  }

  async function writeClipboard(text: string): Promise<void> {
    await bridge.appInvoke("lanbitou.clipboard-write", { text });
  }

  async function copySelection(): Promise<void> {
    // 归档面也要能复制：从归档编辑器取选区
    const editor = archiveView() ? editors.archive() : editors.active();
    if (!editor) return;
    let selection = "";
    try {
      selection = await editor.selectedText();
    } catch {
      return;
    }
    if (!selection) return;
    try {
      await writeClipboard(selection);
      showToast(t("copied"));
    } catch (error) {
      console.error("[Lanbitou] clipboard write failed:", error);
      showToast(t("saveFailed"));
    }
  }

  async function pasteFromClipboard(): Promise<void> {
    if (archiveView()) return;
    try {
      const text = await readClipboard();
      if (!text) {
        showToast(t("pasteEmpty"));
        return;
      }
      editors.active()?.insert(text);
    } catch (error) {
      console.error("[Lanbitou] clipboard read failed:", error);
      showToast(t("clipboardReadFailed"));
    }
  }

  // ==================== 设置界面 ====================
  function openSettings(): void {
    showSettings.set(true);
  }

  function closeSettings(): void {
    applyLocale(settings().language);
    showSettings.set(false);
  }

  async function saveNextSettings(next: NoteSettings): Promise<void> {
    try {
      await saveSettings(next);
      showSettings.set(false);
    } catch (error) {
      console.error("[Lanbitou] save settings failed:", error);
      showToast(t("saveFailed"));
    }
  }

  // ==================== 返回键 ====================
  function handleBack(): boolean {
    if (deleteTarget()) {
      deleteTarget.set(null);
      return true;
    }
    if (archiveConfirm()) {
      archiveConfirm.set(false);
      return true;
    }
    if (showSettings()) {
      closeSettings();
      return true;
    }
    if (archiveView()) {
      closeArchive();
      return true;
    }
    return false;
  }

  // ==================== 生命周期 ====================
  async function restoreSession(): Promise<void> {
    // 默认进入临时记事；上次的光标 / 滚动只在它仍是当前文档时恢复
    const target = scratchNote() ?? notes()[0] ?? null;
    if (!target) return;

    const note = await openNote(target.id);
    activeNoteId.set(note.id);
    loadNoteIntoEditor(note);
    patchContext({ lastOpenedNoteId: note.id });

    const restore = context().lastOpenedNoteId === note.id;
    const cursor = context().cursorPosition;
    const scroll = context().scrollPosition;
    afterFrame(() => {
      const editor = editors.active();
      if (restore) {
        if (cursor) setEditorCursor(cursor);
        if (scroll !== null) editor?.setScrollOffset({ x: 0, y: scroll });
      }
      editor?.focus();
      void maybeAutoInsertDivider(note);
    });
  }

  async function init(): Promise<void> {
    try {
      await Promise.all([loadSettings(), loadContext()]);
    } catch (error) {
      console.error("[Lanbitou] load settings/context failed:", error);
    }
    applyLocale(settings().language);
    viewMode.set(settings().viewMode);
    applyTheme();

    try {
      await loadNotes();
      await ensureScratch();
      await restoreSession();
    } catch (error) {
      console.error("[Lanbitou] initial load failed:", error);
      showToast(t("saveFailed"));
    }

    try {
      await loadArchives();
    } catch (error) {
      // 归档列表读失败不阻断编辑（侧栏显示空态 + 控制台留痕）
      console.error("[Lanbitou] load archives failed:", error);
    }
  }

  function attachBridgeEvents(): void {
    disposers.push(
      bridge.onLocaleChange((next) => {
        locale.set(normalizeLocale(next));
      }),
    );
    disposers.push(
      bridge.onBackRequest((requestId) => {
        const consumed = handleBack();
        void bridge.backResult(requestId, consumed).catch((error) => {
          console.error("[Lanbitou] backResult failed:", error);
        });
      }),
    );
    disposers.push(
      bridge.onActiveChange((active) => {
        // 后台暂停防抖计时器（恢复时编辑器/手动保存仍可继续）
        if (!active) {
          cancelPreview();
        }
      }),
    );
  }

  function dispose(): void {
    searchTimer = clearTimer(searchTimer);
    previewTimer = clearTimer(previewTimer);
    contextTimer = clearTimer(contextTimer);
    toastTimer = clearTimer(toastTimer);
    for (const disposeFn of disposers) disposeFn();
    disposers.length = 0;
    // 卸载前落盘：待保存正文 + 工作上下文
    if (activeNoteId() && autoSave.hasPending()) {
      void autoSave.saveNow(activeNoteId()!, editorContent()).catch(() => {});
    }
    void flushContext().catch((error) => {
      console.error("[Lanbitou] flush context failed:", error);
    });
  }

  return {
    // 状态
    locale,
    t,
    settings,
    settingsLoaded,
    viewMode,
    showSidebar,
    sidebarTab,
    notes,
    activeNoteId,
    activeNote,
    scratchNote,
    query,
    searchInput,
    loading,
    listError,
    archives,
    archivesLoading,
    context,
    editorContent,
    previewContent,
    archiveView,
    showSettings,
    deleteTarget,
    archiveConfirm,
    archiving,
    toast,
    saveStatus,
    saveError,
    canArchive,
    displayContent,
    charCount,
    wordCount,
    // 函数
    init,
    attachBridgeEvents,
    dispose,
    setViewMode,
    setSearchInput,
    clearSearch,
    handleCreate,
    selectNote,
    saveActive,
    requestDelete,
    requestDeleteActive,
    cancelDelete,
    confirmDelete,
    handleRename,
    onContentChange,
    onEditorSelection,
    onEditorScroll,
    onEditorBlur: () => autoSave.flushOnBlur(),
    insertDividerAtCursor,
    copySelection,
    pasteFromClipboard,
    switchTab,
    handleOpenArchive,
    closeArchive,
    requestArchive,
    cancelArchiveConfirm,
    confirmArchive,
    openSettings,
    closeSettings,
    saveNextSettings,
    applyLocale,
    handleBack,
  };
}

export type LanbitouStore = ReturnType<typeof createLanbitouStore>;
