import { describe, expect, test } from "nsh/test";
import {
  TERMINAL_FONT_FAMILIES,
  TERMINAL_FONT_SIZES,
  TERMINAL_LINE_HEIGHT_RATIOS,
  clampFontSize,
  computeLineHeight,
  cursorClassForShape,
  normalizeCursorShape,
  normalizeFontFamily,
  normalizeLineHeightRatio,
  normalizeFontSize,
} from "../../shared/terminal/settings";

describe("终端设置可选项", () => {
  test("字号 / 行距 / 字体档位可用且默认项在列", () => {
    expect(TERMINAL_FONT_SIZES).toContain(8);
    expect(TERMINAL_FONT_SIZES).toContain(20);
    expect(TERMINAL_LINE_HEIGHT_RATIOS).toContain(1.6);
    expect(TERMINAL_FONT_FAMILIES.length).toBeGreaterThan(1);
    expect(TERMINAL_FONT_FAMILIES[0]?.value).toBe("");
  });

  test("字号夹取在 8..24 且非数字回落默认", () => {
    expect(clampFontSize(5)).toBe(8);
    expect(clampFontSize(30)).toBe(24);
    expect(clampFontSize(Number.NaN)).toBe(13);
    expect(clampFontSize(14.6)).toBe(15);
  });

  test("行高 = 字号 × 倍率，且不小于字号", () => {
    expect(computeLineHeight(13, 1.4)).toBe(18);
    expect(computeLineHeight(20, 1.2)).toBe(24);
    expect(computeLineHeight(8, 1.0)).toBe(8);
    expect(computeLineHeight(13, 0.5)).toBe(13);
  });

  test("光标形状映射到语义类", () => {
    expect(cursorClassForShape("bar")).toContain("w-0.5");
    expect(cursorClassForShape("block")).toContain("w-full");
  });

  test("设置值归一化（非法输入回落安全默认）", () => {
    expect(normalizeCursorShape("bar")).toBe("bar");
    expect(normalizeCursorShape("weird")).toBe("block");
    expect(normalizeFontFamily("monospace")).toBe("monospace");
    expect(normalizeFontFamily("serif")).toBe("");
    expect(normalizeLineHeightRatio(1.5)).toBe(1.4);
    expect(normalizeLineHeightRatio(1.7)).toBe(1.6);
    expect(normalizeFontSize("16")).toBe(16);
    expect(normalizeFontSize("abc")).toBe(13);
  });
});