/**
 * 终端设置的可选项与纯函数（主题 / 字体 / 字号 / 行距 / 光标）。
 *
 * 只暴露 NSH `Terminal` 组件真正支持的属性：`fontFamily` / `fontSize` /
 * `lineHeight` / `cursorClass`。终端主题色板由平台固定（宿主内置 ANSI 16 色，
 * 前景 / 背景跟随应用主题），因此不提供主题切换项，只在面板里显式说明。
 */
export const TERMINAL_FONT_SIZES = [8, 10, 12, 14, 16, 18, 20] as const;

export const DEFAULT_FONT_SIZE = 13;

/** 行高倍率：18 / 13 ≈ 1.38，取 1.4 作为默认档，对应平台默认行高。 */
export const DEFAULT_LINE_HEIGHT_RATIO = 1.4;

export const TERMINAL_LINE_HEIGHT_RATIOS = [1.2, 1.4, 1.6, 1.8] as const;

export type TerminalCursorShape = "block" | "bar";

export const DEFAULT_CURSOR_SHAPE: TerminalCursorShape = "block";

/** 字体栈：空串 = 跟随主题等宽字体（平台默认）；其余给出可回退的等宽栈。 */
export interface FontFamilyOption {
  value: string;
  label: string;
}

export const TERMINAL_FONT_FAMILIES: readonly FontFamilyOption[] = [
  { value: "", label: "" },
  { value: '"DejaVu Sans Mono", monospace', label: "DejaVu Sans Mono" },
  { value: '"Noto Sans Mono", monospace', label: "Noto Sans Mono" },
  { value: '"Ubuntu Mono", monospace', label: "Ubuntu Mono" },
  { value: "monospace", label: "Monospace" },
];

export interface TerminalSettingsValues {
  fontFamily: string;
  fontSize: number;
  lineHeightRatio: number;
  cursorShape: TerminalCursorShape;
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettingsValues = {
  fontFamily: "",
  fontSize: DEFAULT_FONT_SIZE,
  lineHeightRatio: DEFAULT_LINE_HEIGHT_RATIO,
  cursorShape: DEFAULT_CURSOR_SHAPE,
};

export function clampFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_FONT_SIZE;
  return Math.min(24, Math.max(8, Math.round(value)));
}

/** 行高 = 字号 × 倍率（取整），并保证不小于字号本身。 */
export function computeLineHeight(fontSize: number, ratio: number): number {
  const safeSize = clampFontSize(fontSize);
  const safeRatio = Number.isFinite(ratio)
    ? Math.min(2.2, Math.max(1, ratio))
    : DEFAULT_LINE_HEIGHT_RATIO;
  return Math.max(safeSize, Math.round(safeSize * safeRatio));
}

/** 光标形状 → `Terminal.cursorClass`（一个单元宽的光标方块 / 竖线）。 */
export function cursorClassForShape(shape: TerminalCursorShape): string {
  return shape === "bar" ? "bg-foreground/80 w-0.5" : "bg-foreground/60 w-full";
}

export function normalizeFontFamily(value: unknown): string {
  if (typeof value !== "string") return "";
  return TERMINAL_FONT_FAMILIES.some((option) => option.value === value) ? value : "";
}

export function normalizeCursorShape(value: unknown): TerminalCursorShape {
  return value === "bar" ? "bar" : "block";
}

/** 把任意行高倍率吸附到最近的可用档位（无可信输入时回落默认档）。 */
export function normalizeLineHeightRatio(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_LINE_HEIGHT_RATIO;
  let best: number = TERMINAL_LINE_HEIGHT_RATIOS[0] ?? DEFAULT_LINE_HEIGHT_RATIO;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const ratio of TERMINAL_LINE_HEIGHT_RATIOS) {
    const diff = Math.abs(ratio - num);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = ratio;
    }
  }
  return best;
}

export function normalizeFontSize(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return clampFontSize(num);
}