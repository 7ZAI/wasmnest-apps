/**
 * 文件内查找与跳行的纯逻辑（无界面依赖，便于单测）。
 *
 * 查找只回答「哪些行命中、共几处」，跳转只把用户输入的行号夹进合法范围；
 * 真正的滚动与高亮交给代码区（Editor 的行定位 API）。这样渲染层不重复解析文本。
 */

export interface SearchResult {
  /** 命中的行号（从 0 起），按出现顺序，逐处展开 */
  hits: Array<{ line: number; column: number }>;
  /** 命中总处数 */
  total: number;
}

export function searchLines(content: string, query: string, caseSensitive = false): SearchResult {
  const hits: Array<{ line: number; column: number }> = [];
  if (!query) return { hits, total: 0 };
  const needle = caseSensitive ? query : query.toLowerCase();
  const lines = content.split("\n");
  lines.forEach((line, index) => {
    const haystack = caseSensitive ? line : line.toLowerCase();
    let from = 0;
    let found = haystack.indexOf(needle, from);
    while (found >= 0) {
      hits.push({ line: index, column: found });
      from = found + Math.max(1, needle.length);
      found = haystack.indexOf(needle, from);
    }
  });
  return { hits, total: hits.length };
}

/** 把 1 起的跳行输入夹进 [1, lineCount]，非法输入返回 null。 */
export function parseGotoLine(value: string, lineCount: number): number | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(parsed)) return null;
  const clamped = Math.min(Math.max(parsed, 1), Math.max(1, lineCount));
  return clamped;
}