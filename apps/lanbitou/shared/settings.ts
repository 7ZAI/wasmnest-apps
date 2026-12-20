/**
 * 设置与工作上下文的归一化（纯函数；非法 / 缺项一律回退默认值）
 */
import {
  DEFAULT_CONTEXT,
  DEFAULT_SETTINGS,
  MAX_AUTO_SAVE_DEBOUNCE,
  MAX_FONT_SIZE,
  MIN_AUTO_SAVE_DEBOUNCE,
  MIN_FONT_SIZE,
  type AutoSaveMode,
  type CursorPosition,
  type DividerPosition,
  type FontFamily,
  type Locale,
  type NoteSettings,
  type ThemeMode,
  type ViewMode,
  type WorkingContext,
} from "./types";

const AUTO_SAVE_MODES: AutoSaveMode[] = ["realtime", "onBlur", "manual"];
const THEMES: ThemeMode[] = ["system", "light", "dark"];
const POSITIONS: DividerPosition[] = ["top", "bottom", "cursor"];
const FONTS: FontFamily[] = ["monospace", "sans-serif", "serif"];
const LOCALES: Locale[] = ["zh-CN", "en"];
const VIEW_MODES: ViewMode[] = ["edit", "preview", "split"];
const INTERVALS = [0, 1, 5, 10, 30];

function pick<T extends string>(value: unknown, allowed: T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(max, Math.max(min, n));
}

/** 归一化设置（与 Rust 侧深合并互补） */
export function normalizeSettings(raw: unknown): NoteSettings {
  const base = DEFAULT_SETTINGS;
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const td = (r.timeDivider && typeof r.timeDivider === "object" ? r.timeDivider : {}) as Record<
    string,
    unknown
  >;

  return {
    autoSaveMode: pick(r.autoSaveMode, AUTO_SAVE_MODES, base.autoSaveMode),
    autoSaveDebounce: clamp(
      r.autoSaveDebounce,
      MIN_AUTO_SAVE_DEBOUNCE,
      MAX_AUTO_SAVE_DEBOUNCE,
      base.autoSaveDebounce,
    ),
    theme: pick(r.theme, THEMES, base.theme),
    fontSize: clamp(r.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, base.fontSize),
    fontFamily: pick(r.fontFamily, FONTS, base.fontFamily),
    language: pick(r.language, LOCALES, base.language),
    viewMode: pick(r.viewMode, VIEW_MODES, base.viewMode),
    timeDivider: {
      enabled: typeof td.enabled === "boolean" ? td.enabled : base.timeDivider.enabled,
      format:
        typeof td.format === "string" && td.format.trim() !== ""
          ? td.format
          : base.timeDivider.format,
      position: pick(td.position, POSITIONS, base.timeDivider.position),
      triggerInterval:
        typeof td.triggerInterval === "number" && INTERVALS.includes(td.triggerInterval)
          ? td.triggerInterval
          : base.timeDivider.triggerInterval,
    },
  };
}

/** 归一化工作上下文（缺项 / 非法值回退默认值） */
export function normalizeContext(raw: unknown): WorkingContext {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;

  const cursor = r.cursorPosition as Partial<CursorPosition> | null | undefined;
  const cursorPosition =
    cursor &&
    typeof cursor === "object" &&
    Number.isFinite(cursor.line) &&
    Number.isFinite(cursor.ch)
      ? { line: Number(cursor.line), ch: Number(cursor.ch) }
      : null;

  return {
    lastOpenedNoteId:
      typeof r.lastOpenedNoteId === "string" && r.lastOpenedNoteId !== ""
        ? r.lastOpenedNoteId
        : null,
    cursorPosition,
    scrollPosition: Number.isFinite(r.scrollPosition as number)
      ? Math.max(0, Number(r.scrollPosition))
      : null,
    lastEditTimestamp: Number.isFinite(r.lastEditTimestamp as number)
      ? Number(r.lastEditTimestamp)
      : null,
    deletedDividerNotes: Array.isArray(r.deletedDividerNotes)
      ? r.deletedDividerNotes.filter((id): id is string => typeof id === "string")
      : [],
  };
}

export { DEFAULT_CONTEXT, DEFAULT_SETTINGS };
