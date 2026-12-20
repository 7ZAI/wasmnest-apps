/**
 * 笔记列表纯逻辑：排序、合并、字数统计与相对时间分档
 */
import { SCRATCH_NOTE_ID, type Note } from "./types";
import { localDateString } from "./archive";

/** 排序：临时记事固定置顶，其余按更新时间倒序 */
export function sortNotes(list: Note[]): Note[] {
  return [...list].sort((a, b) => {
    if (a.id === SCRATCH_NOTE_ID) return -1;
    if (b.id === SCRATCH_NOTE_ID) return 1;
    return b.updatedAt - a.updatedAt;
  });
}

/** 按 id 合并并重排（存在则替换，否则追加） */
export function upsertNote(list: Note[], note: Note): Note[] {
  const index = list.findIndex((item) => item.id === note.id);
  const next = index >= 0 ? list.map((item) => (item.id === note.id ? note : item)) : [...list, note];
  return sortNotes(next);
}

/** 中文按字、拉丁按词计数（状态栏口径） */
export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const cjk = (trimmed.match(/[\u3400-\u4dbf\u4e00-\u9fff]/g) ?? []).length;
  const latin = trimmed
    .replace(/[\u3400-\u4dbf\u4e00-\u9fff]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return cjk + latin;
}

export type RelativeTime =
  | { kind: "never" }
  | { kind: "justNow" }
  | { kind: "minutes"; count: number }
  | { kind: "hours"; count: number }
  | { kind: "days"; count: number }
  | { kind: "date"; date: string };

/** 相对时间分档（列表副标题；7 天以内为相对时间，更早显示本地日期） */
export function relativeTime(timestamp: number, now: number = Date.now()): RelativeTime {
  if (!timestamp) return { kind: "never" };
  const diffMins = Math.floor((now - timestamp) / 60_000);
  if (diffMins < 1) return { kind: "justNow" };
  if (diffMins < 60) return { kind: "minutes", count: diffMins };
  const hours = Math.floor(diffMins / 60);
  if (hours < 24) return { kind: "hours", count: hours };
  const days = Math.floor(hours / 24);
  if (days < 7) return { kind: "days", count: days };
  return { kind: "date", date: localDateString(new Date(timestamp)) };
}

/** 笔记标题是否要走「无标题」兜底（临时记事永远显示固定名，不参与） */
export function isUntitled(note: Note): boolean {
  return note.id !== SCRATCH_NOTE_ID && (!note.title || note.title === "Untitled");
}
