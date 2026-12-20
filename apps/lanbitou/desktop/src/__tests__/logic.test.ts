import { describe, expect, test } from "nsh/test";
import { archiveRange, formatArchiveSize, localDateString } from "../../../shared/archive";
import { AutoSaveController } from "../../../shared/autoSave";
import en from "../../../shared/i18n/en";
import { normalizeLocale, translate } from "../../../shared/i18n/index";
import zhCN from "../../../shared/i18n/zh-CN";
import {
  countWords,
  isUntitled,
  relativeTime,
  sortNotes,
  upsertNote,
} from "../../../shared/notes";
import { normalizeContext, normalizeSettings } from "../../../shared/settings";
import {
  buildInsertion,
  countDividers,
  dividerRemoved,
  formatDivider,
  insertAtCursor,
  shouldAutoInsert,
} from "../../../shared/timeDivider";
import {
  DEFAULT_CONTEXT,
  DEFAULT_SETTINGS,
  SCRATCH_NOTE_ID,
  type AutoSaveMode,
  type Note,
  type TimeDividerSettings,
} from "../../../shared/types";

function note(id: string, overrides: Partial<Note> = {}): Note {
  return {
    id,
    title: `title-${id}`,
    content: `content-${id}`,
    createdAt: 1000,
    updatedAt: 1000,
    filePath: `/notes/${id}.md`,
    ...overrides,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

describe("lanbitou pure logic", () => {
  test("time divider formats templates and localizes the weekday", () => {
    const date = new Date(2026, 10, 2, 14, 30, 15);
    expect(formatDivider(date, "--- {{date}} {{weekday}} {{time}} ---", "zh-CN")).toBe(
      "--- 2026-11-02 周一 14:30 ---",
    );
    expect(formatDivider(date, "{{datetime}}", "zh-CN")).toBe("2026-11-02 14:30:15");
    expect(formatDivider(date, "{{timestamp}}", "zh-CN")).toBe(
      String(Math.floor(date.getTime() / 1000)),
    );
    expect(formatDivider(date, "{{weekday}}", "en")).toBe("Mon");
    expect(formatDivider(date, "{{unknown}}", "zh-CN")).toBe("{{unknown}}");
  });

  test("divider detection counts, custom formats and manual removal", () => {
    const format = "--- {{date}} {{weekday}} {{time}} ---";
    const content = `正文\n\n--- 2026-11-02 周一 14:30 ---\n\n更多`;
    expect(countDividers(content, format)).toBe(1);
    expect(countDividers("正文\n## 2026-11-02 14:30\n", "## {{date}} {{time}}")).toBe(1);
    const before = "正文\n\n--- 2026-11-02 周一 14:30 ---\n";
    const after = "正文\n";
    expect(dividerRemoved(before, after, format)).toBe(true);
    expect(dividerRemoved(after, before, format)).toBe(false);
  });

  test("shouldAutoInsert respects switch, interval, deleted notes and timestamp", () => {
    const now = 1_700_000_000_000;
    const settings = (overrides: Partial<TimeDividerSettings> = {}): TimeDividerSettings => ({
      enabled: true,
      format: "--- {{date}} {{weekday}} {{time}} ---",
      position: "bottom",
      triggerInterval: 5,
      ...overrides,
    });
    const base = {
      settings: settings(),
      noteId: "note-1",
      deletedDividerNotes: [] as string[],
      lastEditTimestamp: now - 6 * 60_000,
      now,
    };
    expect(shouldAutoInsert(base)).toBe(true);
    expect(shouldAutoInsert({ ...base, lastEditTimestamp: now - 60_000 })).toBe(false);
    expect(shouldAutoInsert({ ...base, settings: settings({ enabled: false }) })).toBe(false);
    expect(shouldAutoInsert({ ...base, settings: settings({ triggerInterval: 0 }) })).toBe(false);
    expect(shouldAutoInsert({ ...base, deletedDividerNotes: ["note-1"] })).toBe(false);
    expect(shouldAutoInsert({ ...base, lastEditTimestamp: null })).toBe(false);
  });

  test("divider insertion handles top, bottom and cursor positions", () => {
    expect(buildInsertion("正文", "DIV", "bottom", null).content).toBe("正文\n\nDIV");
    expect(buildInsertion("正文", "DIV", "top", null).content).toBe("DIV\n\n正文");
    expect(buildInsertion("", "DIV", "bottom", null).content).toBe("DIV");
    expect(buildInsertion("   ", "DIV", "top", null).content).toBe("DIV");
    const inserted = buildInsertion("abc", "DIV", "cursor", { line: 1, ch: 1 });
    expect(inserted.content).toBe("aDIVbc");
    expect(inserted.cursor).toEqual({ line: 1, ch: 4 });
    const multi = insertAtCursor("ab\ncd", "X\nY", { line: 1, ch: 1 });
    expect(multi.content).toBe("aX\nYb\ncd");
    expect(multi.cursor).toEqual({ line: 2, ch: 1 });
    expect(insertAtCursor("ab", "Z", { line: 99, ch: 99 }).content).toBe("abZ");
  });

  test("archive helpers format dates, ranges and sizes", () => {
    expect(localDateString(new Date(2026, 10, 4, 0, 30))).toBe("2026-11-04");
    expect(archiveRange("2026-10-01_2026-11-04")).toEqual({
      start: "2026-10-01",
      end: "2026-11-04",
    });
    expect(archiveRange("2026-11-04")).toEqual({ start: "2026-11-04", end: "2026-11-04" });
    expect(archiveRange("2026-11-04_2")).toEqual({ start: "2026-11-04", end: "2026-11-04" });
    expect(archiveRange("notes")).toBeNull();
    expect(archiveRange("2026-11_2026-11-04")).toBeNull();
    expect(formatArchiveSize(0)).toBe("0 B");
    expect(formatArchiveSize(512)).toBe("512 B");
    expect(formatArchiveSize(2048)).toBe("2.0 KB");
    expect(formatArchiveSize(12 * 1024)).toBe("12 KB");
    expect(formatArchiveSize(3.5 * 1024 * 1024)).toBe("3.5 MB");
    expect(formatArchiveSize(Number.NaN)).toBe("0 B");
    expect(formatArchiveSize(-1)).toBe("0 B");
  });

  test("normalizeSettings falls back on missing or invalid values and clamps numbers", () => {
    expect(normalizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const settings = normalizeSettings({
      autoSaveMode: "bogus",
      theme: "neon",
      fontFamily: "comic",
      language: "fr",
      viewMode: "bogus",
      timeDivider: { position: "left", triggerInterval: 7, format: "   " },
    });
    expect(settings.autoSaveMode).toBe("realtime");
    expect(settings.theme).toBe("system");
    expect(settings.fontFamily).toBe("monospace");
    expect(settings.language).toBe("zh-CN");
    expect(settings.viewMode).toBe("split");
    expect(settings.timeDivider.position).toBe("bottom");
    expect(settings.timeDivider.triggerInterval).toBe(5);
    expect(settings.timeDivider.format).toBe(DEFAULT_SETTINGS.timeDivider.format);
    expect(normalizeSettings({ fontSize: 99 }).fontSize).toBe(24);
    expect(normalizeSettings({ fontSize: 2 }).fontSize).toBe(12);
    expect(normalizeSettings({ autoSaveDebounce: 1 }).autoSaveDebounce).toBe(100);
    expect(normalizeSettings({ autoSaveDebounce: 99_999 }).autoSaveDebounce).toBe(5000);
    const valid = normalizeSettings({
      autoSaveMode: "onBlur",
      autoSaveDebounce: 800,
      theme: "dark",
      fontSize: 18,
      fontFamily: "serif",
      language: "en",
      viewMode: "preview",
      timeDivider: { enabled: false, format: "## {{date}}", position: "cursor", triggerInterval: 15 },
    });
    expect(valid.autoSaveMode).toBe("onBlur");
    expect(valid.autoSaveDebounce).toBe(800);
    expect(valid.theme).toBe("dark");
    expect(valid.fontSize).toBe(18);
    expect(valid.fontFamily).toBe("serif");
    expect(valid.language).toBe("en");
    expect(valid.viewMode).toBe("preview");
    expect(valid.timeDivider).toEqual({
      enabled: false,
      format: "## {{date}}",
      position: "cursor",
      triggerInterval: 5,
    });
  });

  test("normalizeContext rejects malformed values and keeps valid cursor", () => {
    expect(normalizeContext(null)).toEqual(DEFAULT_CONTEXT);
    expect(normalizeContext({ cursorPosition: { line: "x" }, scrollPosition: -4 })).toEqual({
      ...DEFAULT_CONTEXT,
      cursorPosition: null,
      scrollPosition: 0,
    });
    const context = normalizeContext({
      lastOpenedNoteId: "a",
      cursorPosition: { line: 3, ch: 2 },
      scrollPosition: 40,
      lastEditTimestamp: 123,
      deletedDividerNotes: ["a", 5, "b"],
    });
    expect(context).toEqual({
      lastOpenedNoteId: "a",
      cursorPosition: { line: 3, ch: 2 },
      scrollPosition: 40,
      lastEditTimestamp: 123,
      deletedDividerNotes: ["a", "b"],
    });
  });

  test("note list helpers pin the scratchpad, merge and count words", () => {
    const sorted = sortNotes([
      note("a", { updatedAt: 9 }),
      { ...note(SCRATCH_NOTE_ID, { updatedAt: 1 }), title: "--- 2026-01-01 ---" },
      note("b", { updatedAt: 5 }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual([SCRATCH_NOTE_ID, "a", "b"]);
    const merged = upsertNote([note("a"), note("b")], note("a", { title: "新", updatedAt: 2000 }));
    expect(merged.length).toBe(2);
    expect(merged[0].title).toBe("新");
    expect(merged[1].id).toBe("b");
    expect(countWords("")).toBe(0);
    expect(countWords("你好 world")).toBe(3);
    expect(isUntitled(note("a", { title: "Untitled" }))).toBe(true);
    expect(isUntitled(note("a", { title: "真实标题" }))).toBe(false);
    expect(isUntitled({ ...note(SCRATCH_NOTE_ID), title: "Untitled" })).toBe(false);
  });

  test("relative time buckets stay stable across boundaries", () => {
    const now = 1_000_000_000;
    expect(relativeTime(0, now)).toEqual({ kind: "never" });
    expect(relativeTime(now - 10_000, now)).toEqual({ kind: "justNow" });
    expect(relativeTime(now - 5 * 60_000, now)).toEqual({ kind: "minutes", count: 5 });
    expect(relativeTime(now - 3 * 3_600_000, now)).toEqual({ kind: "hours", count: 3 });
    expect(relativeTime(now - 3 * 86_400_000, now)).toEqual({ kind: "days", count: 3 });
    const old = relativeTime(now - 10 * 86_400_000, now);
    expect(old.kind).toBe("date");
  });

  test("auto save realtime debounces, resets and saves the latest content", async () => {
    const tasks: Array<{ fn: () => void; delay: number; cancelled: boolean }> = [];
    const saved: Array<[string, string]> = [];
    const controller = new AutoSaveController({
      mode: () => "realtime",
      debounceMs: () => 500,
      save: async (id, content) => {
        saved.push([id, content]);
      },
      scheduler: (fn, delay) => {
        const task = { fn, delay, cancelled: false };
        tasks.push(task);
        return task;
      },
      clearScheduler: (handle) => {
        (handle as { cancelled: boolean }).cancelled = true;
      },
    });
    controller.schedule("note-1", "a");
    controller.schedule("note-1", "abc");
    expect(controller.status).toBe("unsaved");
    expect(tasks.filter((task) => !task.cancelled).length).toBe(1);
    expect(tasks[tasks.length - 1].delay).toBe(500);
    tasks[tasks.length - 1].fn();
    await settle();
    expect(saved).toEqual([["note-1", "abc"]]);
    expect(controller.status).toBe("saved");
    expect(controller.hasPending()).toBe(false);
  });

  test("auto save onBlur and manual modes only save when asked", async () => {
    const saved: Array<[string, string]> = [];
    let mode: AutoSaveMode = "onBlur";
    const controller = new AutoSaveController({
      mode: () => mode,
      debounceMs: () => 500,
      save: async (id, content) => {
        saved.push([id, content]);
      },
      scheduler: () => ({}),
      clearScheduler: () => {},
    });
    controller.schedule("n", "abc");
    expect(saved.length).toBe(0);
    controller.flushOnBlur();
    await settle();
    expect(saved).toEqual([["n", "abc"]]);

    mode = "manual";
    controller.schedule("n", "manual-content");
    expect(saved.length).toBe(1);
    expect(await controller.saveNow("n", "manual-content")).toBe(true);
    expect(saved[saved.length - 1]).toEqual(["n", "manual-content"]);
    expect(controller.status).toBe("saved");
  });

  test("auto save failure keeps pending content and sets error", async () => {
    const controller = new AutoSaveController({
      mode: () => "manual",
      debounceMs: () => 500,
      save: async () => {
        throw new Error("disk full");
      },
      scheduler: () => ({}),
      clearScheduler: () => {},
    });
    controller.schedule("n", "重要内容");
    const ok = await controller.saveNow("n", "重要内容");
    expect(ok).toBe(false);
    expect(controller.status).toBe("error");
    expect(controller.lastError).toBe("disk full");
    expect(controller.hasPending()).toBe(true);
  });

  test("auto save serializes writes and keeps newer pending content", async () => {
    const order: string[] = [];
    let releaseFirst: (() => void) | null = null;
    const controller = new AutoSaveController({
      mode: () => "manual",
      debounceMs: () => 500,
      save: async (_id, content) => {
        order.push(content);
        if (content === "A") {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
      },
      scheduler: () => ({}),
      clearScheduler: () => {},
    });
    const first = controller.saveNow("n", "A");
    const second = controller.saveNow("n", "AB");
    await settle();
    expect(order).toEqual(["A"]);
    controller.schedule("n", "ABC");
    releaseFirst!();
    await first;
    expect(controller.hasPending()).toBe(true);
    expect(controller.status).toBe("unsaved");
    await second;
    expect(order).toEqual(["A", "AB"]);
    controller.schedule("n", "ABC");
    await controller.saveNow("n", "ABC");
    await settle();
    expect(order).toEqual(["A", "AB", "ABC"]);
  });

  test("auto save clamps debounce delay to [100, 5000]", () => {
    const delays: number[] = [];
    const controller = new AutoSaveController({
      mode: () => "realtime",
      debounceMs: () => 10_000,
      save: async () => {},
      scheduler: (_fn, delay) => {
        delays.push(delay);
        return {};
      },
      clearScheduler: () => {},
    });
    controller.schedule("n", "x");
    expect(delays).toEqual([5000]);
  });

  test("i18n catalogues keep zh-CN and en keys, values and placeholders in sync", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zhCN).sort());
    const placeholders = (value: string) => (value.match(/\{[a-zA-Z]+\}/g) ?? []).sort();
    for (const key of Object.keys(zhCN) as (keyof typeof zhCN)[]) {
      expect(typeof zhCN[key]).toBe("string");
      expect(zhCN[key].trim().length > 0).toBe(true);
      expect(en[key].trim().length > 0).toBe(true);
      expect(placeholders(en[key])).toEqual(placeholders(zhCN[key]));
    }
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale(undefined)).toBe("zh-CN");
    expect(translate("en", "minutesAgo", { count: 3 })).toBe("3 min ago");
    expect(translate("zh-CN", "deleteConfirmBody", { title: "笔记" })).toContain("笔记");
    expect(translate("zh-CN", "missing.key")).toBe("missing.key");
  });
});
