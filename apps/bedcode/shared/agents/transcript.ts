/**
 * 会话日志转写展示模型：工具卡切片、折叠阈值、截断提示、token 明细与原始行模型。
 *
 * 与 Tauri 版 `SessionTranscript.vue` 同口径：聊天行倒序（最新回复在最上面），
 * 助手正文为 Markdown，用户 / 系统 / 思考 / 工具行按纯文本渲染；超阈值与思考行
 * 默认收起，展开态由调用方以事件下标集合持有，切页签不丢、换会话重置。
 */
import type { NormalizedEventView } from "./types";

export const COLLAPSE_THRESHOLD_CHARS = 500;
export const COLLAPSE_THRESHOLD_TOOL_CHARS = 400;
export const RAW_LINE_COLLAPSE_CHARS = 1000;
const TRUNCATION_MIN_CAP = 120;

const TOOL_KINDS = new Set(["tool", "tool_use", "tool_result"]);
const NON_TEXT_TOKEN_RE = /\[non-text(?::([A-Za-z0-9_.-]{1,40}))?\]/g;

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export interface ToolCard {
  head: string;
  body: string;
  isError: boolean;
}

export interface ChatRow {
  event: NormalizedEventView;
  index: number;
  card: ToolCard | null;
  collapsible: boolean;
  collapsed: boolean;
  isMd: boolean;
  bodyText: string;
  truncated: boolean;
  hasTokens: boolean;
  hasBody: boolean;
}

export interface RawRow {
  index: number;
  long: boolean;
  collapsed: boolean;
  text: string;
}

/** epoch ms → 本地「HH:mm:ss」标签（事件流时间列用） */
export function formatEventTime(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return "";
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** 把 guest 的非文本块占位 token 换成本地化文案；整组匹配避免篡改真实输出 */
export function renderNonTextBlocks(text: string, t: Translate): string {
  if (!text.includes("[non-text")) return text;
  return text.replace(NON_TEXT_TOKEN_RE, (_match, kind: string | undefined) =>
    kind ? t("hub.lg.nonTextBlock", { kind }) : t("hub.lg.nonTextBlockUnknown"),
  );
}

function localize(body: string, t?: Translate): string {
  return t ? renderNonTextBlocks(body, t) : body;
}

function hasErrorMark(value: string): boolean {
  return /\(error\)\s*$/i.test(value.trim());
}

/** 工具事件文本切成「卡头（类型 · 名称）+ 卡身（参数 / 输出）」 */
export function splitToolText(text: string, t?: Translate): ToolCard {
  const segments = text.split(" · ");
  if (segments.length === 1) {
    return { head: "", body: localize(text, t), isError: hasErrorMark(text) };
  }
  const first = segments[0] ?? "";
  const kind = first.trim();
  const tail = segments.slice(1);
  let head: string;
  let body: string;
  if (!TOOL_KINDS.has(kind)) {
    head = first;
    body = tail.join(" · ");
  } else if (kind === "tool_result") {
    head = tail.length >= 2 ? segments.slice(0, 2).join(" · ") : kind;
    body = (tail.length >= 2 ? tail.slice(1) : tail).join(" · ");
  } else {
    head = segments.slice(0, 2).join(" · ");
    body = tail.slice(1).join(" · ");
  }
  return { head, body: localize(body, t), isError: hasErrorMark(head) };
}

/** guest 在真截断时补省略号；长度条件滤掉自然收尾的省略号 */
export function looksTruncated(text: string): boolean {
  if (!text.endsWith("…")) return false;
  const parts = text.split(" · ");
  if (parts.length === 1) return (parts[0]?.length ?? 0) > TRUNCATION_MIN_CAP;
  const isToolRow = TOOL_KINDS.has((parts[0] ?? "").trim());
  return (isToolRow ? (parts[parts.length - 1]?.length ?? 0) : text.length) > TRUNCATION_MIN_CAP;
}

/** 助手事件的 token 明细（↑ 输入 ↓ 输出 ⚡ 缓存读 +缓存写 ◈ 推理） */
export function tokenMeta(
  event: NormalizedEventView,
  formatTokens: (value: number) => string,
): string {
  const tokens = event.tokens;
  if (!tokens) return "";
  return [
    `↑ ${formatTokens(tokens.input)}`,
    `↓ ${formatTokens(tokens.output)}`,
    `⚡ ${formatTokens(tokens.cacheRead)}`,
    `+${formatTokens(tokens.cacheWrite)}`,
    tokens.reasoning > 0 ? `◈ ${formatTokens(tokens.reasoning)}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 折叠态助手正文的纯文本预览（剥排版标记，避免 3 行 clamp 数不准块级子元素） */
export function markdownPlainPreview(src: string): string {
  return src
    .split("\n")
    .map((line) =>
      line
        .replace(/^ {0,3}(?:`{3,}|~{3,})[ \t]*([^`\n]*)$/, "$1")
        .replace(/^ {0,3}#{1,6}[ \t]+/, "")
        .replace(/^ {0,3}>[ \t]?/, "")
        .replace(/^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+/, "")
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
        .replace(/`+/g, "")
        .replace(/\*\*\*|\*\*|__|~~/g, ""),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 构造倒序聊天行模型（下标仍为原始事件下标，保证折叠态稳定） */
export function buildChatRows(
  events: readonly NormalizedEventView[],
  expanded: ReadonlySet<number>,
  t: Translate,
): ChatRow[] {
  return events
    .map((event, index) => {
      const card = event.role === "tool" ? splitToolText(event.text, t) : null;
      const isThinking = event.role === "thinking";
      const collapsible = isThinking
        ? event.text.trim().length > 0
        : event.role === "assistant"
          ? event.text.length > COLLAPSE_THRESHOLD_CHARS
          : card
            ? card.body.length > COLLAPSE_THRESHOLD_TOOL_CHARS
            : false;
      const collapsed = collapsible && !expanded.has(index);
      const isMd = event.role === "assistant";
      const bodyText = isMd
        ? collapsed
          ? markdownPlainPreview(event.text)
          : event.text
        : card
          ? card.body
          : isThinking
            ? event.text
            : renderNonTextBlocks(event.text, t);
      const tokens = event.tokens;
      const hasTokens =
        !!tokens &&
        tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite + tokens.reasoning > 0;
      const empty = isMd && !event.text.trim() && !hasTokens;
      return {
        event,
        index,
        card,
        collapsible,
        collapsed,
        isMd,
        bodyText,
        truncated: looksTruncated(event.text),
        hasTokens,
        hasBody: !!bodyText || collapsible || hasTokens || looksTruncated(event.text),
        empty,
      };
    })
    .filter((row) => !row.empty)
    .reverse();
}

/** 构造原始 JSONL 行模型（超阈值行折叠时只放截断预览，避免长行铺满首屏） */
export function buildRawRows(raw: readonly string[], expanded: ReadonlySet<number>): RawRow[] {
  return raw.map((line, index) => {
    const long = line.length > RAW_LINE_COLLAPSE_CHARS;
    const isExpanded = long && expanded.has(index);
    return {
      index,
      long,
      collapsed: long && !isExpanded,
      text: isExpanded ? line : line.slice(0, RAW_LINE_COLLAPSE_CHARS),
    };
  });
}
