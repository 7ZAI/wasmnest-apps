/**
 * 应用主题色板：色板元数据（色块预览）与运行时主题 token 映射。
 *
 * 色板是应用自持的外观选择，只作用于本应用界面；深浅色仍跟随宿主。
 * `warm` 直接使用 `theme.json` 内置主题（返回 null 交 `setTheme(null)` 还原），
 * 其余色板在基础 token 上覆盖页面 / 卡片 / 主色 / 文字 / 边框等语义值。
 */
import type { Theme } from "nsh";
import type { AppPalette } from "../types";

export interface PaletteSwatches {
  page: string;
  card: string;
  primary: string;
}

export interface PaletteMeta {
  labelKey: string;
  swatches: PaletteSwatches;
}

export const PALETTE_META: Record<AppPalette, PaletteMeta> = {
  warm: {
    labelKey: "appearance.paletteWarm",
    swatches: { page: "#f5f4f0", card: "#fdfcfa", primary: "#1d1a14" },
  },
  cool: {
    labelKey: "appearance.paletteCool",
    swatches: { page: "#f3f5f7", card: "#fbfcfd", primary: "#2563eb" },
  },
  forest: {
    labelKey: "appearance.paletteForest",
    swatches: { page: "#f6f5ef", card: "#fdfcf7", primary: "#3e6b4f" },
  },
  ocean: {
    labelKey: "appearance.paletteOcean",
    swatches: { page: "#f2f7f9", card: "#fafcfd", primary: "#0e7490" },
  },
  sunset: {
    labelKey: "appearance.paletteSunset",
    swatches: { page: "#fbf5ef", card: "#fefaf5", primary: "#d9532a" },
  },
  violet: {
    labelKey: "appearance.paletteViolet",
    swatches: { page: "#f7f5fb", card: "#fcfbfe", primary: "#6d4fc6" },
  },
};

const FONT_SANS =
  "Noto Sans, PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif";
const FONT_MONO = "Noto Sans Mono, DejaVu Sans Mono, monospace";

const BASE_LIGHT: Record<string, string | number> = {
  background: "#f5f4f0",
  foreground: "#26231b",
  card: "#fdfcfa",
  "card-foreground": "#26231b",
  popover: "#fdfcfa",
  "popover-foreground": "#26231b",
  primary: "#1d1a14",
  "primary-foreground": "#fdfcfa",
  secondary: "#efede7",
  "secondary-foreground": "#26231b",
  muted: "#efede7",
  "muted-foreground": "#736b58",
  accent: "#e7e4dc",
  "accent-foreground": "#26231b",
  destructive: "#ef4444",
  border: "#e4e1d8",
  input: "#d6d2c4",
  ring: "#2563eb",
  "chart-1": "#2563eb",
  "chart-2": "#22c55e",
  "chart-3": "#f59e0b",
  "chart-4": "#ef4444",
  "chart-5": "#8b5cf6",
  radius: "10px",
  "font-sans": FONT_SANS,
  "font-mono": FONT_MONO,
  "surface-highlight": "#ffffff",
  "selection-solid": "#1d1a14",
  "selection-solid-ink": "#fdfcfa",
  info: "#2563eb",
  success: "#22c55e",
  warning: "#f59e0b",
  "success-ink": "#166534",
  "warning-ink": "#92400e",
  "danger-ink": "#b91c1c",
  "info-ink": "#1d4ed8",
  "text-secondary": "#5e584c",
  "bg-hover": "#e7e4dc",
  "border-strong": "#d6d2c4",
  "success-light": "rgba(34, 197, 94, 0.14)",
  "warning-light": "rgba(245, 158, 11, 0.16)",
  "danger-light": "rgba(239, 68, 68, 0.12)",
  "info-light": "rgba(37, 99, 235, 0.12)",
  "brand-foreground": "#ffffff",
};

const BASE_DARK: Record<string, string | number> = {
  background: "#15130f",
  foreground: "#ece8dc",
  card: "#1d1a15",
  "card-foreground": "#ece8dc",
  popover: "#1d1a15",
  "popover-foreground": "#ece8dc",
  primary: "#ece8dc",
  "primary-foreground": "#15130f",
  secondary: "#26221b",
  "secondary-foreground": "#ece8dc",
  muted: "#191712",
  "muted-foreground": "#948c79",
  accent: "#2a261e",
  "accent-foreground": "#ece8dc",
  destructive: "#ef4444",
  border: "#2e2a22",
  input: "#3c372b",
  ring: "#60a5fa",
  "chart-1": "#60a5fa",
  "chart-2": "#4ade80",
  "chart-3": "#fbbf24",
  "chart-4": "#f87171",
  "chart-5": "#a78bfa",
  radius: "10px",
  "font-sans": FONT_SANS,
  "font-mono": FONT_MONO,
  "surface-highlight": "#2a261e",
  "selection-solid": "#1d1a14",
  "selection-solid-ink": "#fdfcfa",
  info: "#60a5fa",
  success: "#22c55e",
  warning: "#f59e0b",
  "success-ink": "#4ade80",
  "warning-ink": "#fbbf24",
  "danger-ink": "#f87171",
  "info-ink": "#93c5fd",
  "text-secondary": "#aaa393",
  "bg-hover": "#2a261e",
  "border-strong": "#3c372b",
  "success-light": "rgba(34, 197, 94, 0.15)",
  "warning-light": "rgba(245, 158, 11, 0.15)",
  "danger-light": "rgba(239, 68, 68, 0.15)",
  "info-light": "rgba(96, 165, 250, 0.14)",
  "brand-foreground": "#ffffff",
};

interface PaletteColors {
  page: string;
  sidebar: string;
  card: string;
  hover: string;
  surfaceHighlight: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  border: string;
  borderStrong: string;
  borderInput: string;
  primary: string;
  primaryContrast: string;
}

function paletteTokens(colors: PaletteColors): Record<string, string | number> {
  return {
    background: colors.page,
    foreground: colors.textPrimary,
    card: colors.card,
    "card-foreground": colors.textPrimary,
    popover: colors.card,
    "popover-foreground": colors.textPrimary,
    primary: colors.primary,
    "primary-foreground": colors.primaryContrast,
    secondary: colors.sidebar,
    "secondary-foreground": colors.textPrimary,
    muted: colors.sidebar,
    "muted-foreground": colors.textTertiary,
    accent: colors.hover,
    "accent-foreground": colors.textPrimary,
    border: colors.border,
    input: colors.borderInput,
    ring: colors.primary,
    "surface-highlight": colors.surfaceHighlight,
    "selection-solid": colors.primary,
    "selection-solid-ink": colors.primaryContrast,
    "text-secondary": colors.textSecondary,
    "bg-hover": colors.hover,
    "border-strong": colors.borderStrong,
  };
}

const PALETTE_OVERRIDES: Record<
  Exclude<AppPalette, "warm">,
  { light: Record<string, string | number>; dark: Record<string, string | number> }
> = {
  cool: {
    light: paletteTokens({
      page: "#f3f5f7",
      sidebar: "#eceef2",
      card: "#fbfcfd",
      hover: "#e4e8ee",
      surfaceHighlight: "#ffffff",
      textPrimary: "#1f2937",
      textSecondary: "#545964",
      textTertiary: "#646c7b",
      border: "#e2e6ec",
      borderStrong: "#c9d1dc",
      borderInput: "#c9d1dc",
      primary: "#2563eb",
      primaryContrast: "#ffffff",
    }),
    dark: paletteTokens({
      page: "#0f172a",
      sidebar: "#131c2e",
      card: "#1a2438",
      hover: "#26334d",
      surfaceHighlight: "#26334d",
      textPrimary: "#e2e8f0",
      textSecondary: "#a8b4c5",
      textTertiary: "#8f9cae",
      border: "#283548",
      borderStrong: "#3b4a63",
      borderInput: "#3b4a63",
      primary: "#93c5fd",
      primaryContrast: "#0f172a",
    }),
  },
  forest: {
    light: paletteTokens({
      page: "#f6f5ef",
      sidebar: "#efeee6",
      card: "#fdfcf7",
      hover: "#e8e6db",
      surfaceHighlight: "#ffffff",
      textPrimary: "#23281f",
      textSecondary: "#565a51",
      textTertiary: "#6a6e5f",
      border: "#e2e1d6",
      borderStrong: "#cfd0c0",
      borderInput: "#cfd0c0",
      primary: "#3e6b4f",
      primaryContrast: "#fdfcf7",
    }),
    dark: paletteTokens({
      page: "#101713",
      sidebar: "#141d18",
      card: "#1a241f",
      hover: "#243128",
      surfaceHighlight: "#243128",
      textPrimary: "#e6ede4",
      textSecondary: "#a3b0a9",
      textTertiary: "#899890",
      border: "#27332c",
      borderStrong: "#37463d",
      borderInput: "#37463d",
      primary: "#86c49b",
      primaryContrast: "#101713",
    }),
  },
  ocean: {
    light: paletteTokens({
      page: "#f2f7f9",
      sidebar: "#e9f0f4",
      card: "#fafcfd",
      hover: "#dfeaef",
      surfaceHighlight: "#ffffff",
      textPrimary: "#1b2b33",
      textSecondary: "#4b5c65",
      textTertiary: "#5b707b",
      border: "#dde6eb",
      borderStrong: "#c4d3db",
      borderInput: "#c4d3db",
      primary: "#0e7490",
      primaryContrast: "#ffffff",
    }),
    dark: paletteTokens({
      page: "#0b1620",
      sidebar: "#0f1d29",
      card: "#152430",
      hover: "#1e303f",
      surfaceHighlight: "#1e303f",
      textPrimary: "#e2eef4",
      textSecondary: "#9ab0bc",
      textTertiary: "#8198a7",
      border: "#1f323f",
      borderStrong: "#2e4556",
      borderInput: "#2e4556",
      primary: "#5fd0e8",
      primaryContrast: "#0b1620",
    }),
  },
  sunset: {
    light: paletteTokens({
      page: "#fbf5ef",
      sidebar: "#f6ece2",
      card: "#fefaf5",
      hover: "#f0e2d4",
      surfaceHighlight: "#ffffff",
      textPrimary: "#33281f",
      textSecondary: "#66564a",
      textTertiary: "#7d6854",
      border: "#ede2d6",
      borderStrong: "#dfcbb8",
      borderInput: "#dfcbb8",
      primary: "#d9532a",
      primaryContrast: "#fefaf5",
    }),
    dark: paletteTokens({
      page: "#1b1210",
      sidebar: "#211613",
      card: "#2a1d18",
      hover: "#382722",
      surfaceHighlight: "#382722",
      textPrimary: "#f5e9e2",
      textSecondary: "#bba49a",
      textTertiary: "#a68c80",
      border: "#3a2b26",
      borderStrong: "#4e3a32",
      borderInput: "#4e3a32",
      primary: "#f5a383",
      primaryContrast: "#1b1210",
    }),
  },
  violet: {
    light: paletteTokens({
      page: "#f7f5fb",
      sidebar: "#f0edf7",
      card: "#fcfbfe",
      hover: "#e9e4f4",
      surfaceHighlight: "#ffffff",
      textPrimary: "#2a2533",
      textSecondary: "#5c5768",
      textTertiary: "#726788",
      border: "#e5e0ee",
      borderStrong: "#d3cce2",
      borderInput: "#d3cce2",
      primary: "#6d4fc6",
      primaryContrast: "#fcfbfe",
    }),
    dark: paletteTokens({
      page: "#141020",
      sidebar: "#19132a",
      card: "#201936",
      hover: "#2c2247",
      surfaceHighlight: "#2c2247",
      textPrimary: "#ece8f6",
      textSecondary: "#aba0c5",
      textTertiary: "#928aa8",
      border: "#2e2647",
      borderStrong: "#3e3560",
      borderInput: "#3e3560",
      primary: "#b9a6f7",
      primaryContrast: "#141020",
    }),
  },
};

/** 色板对应的完整运行时主题；`warm` 返回 null，交 `setTheme(null)` 还原内置主题。 */
export function paletteTheme(palette: AppPalette): Theme | null {
  if (palette === "warm") return null;
  const overrides = PALETTE_OVERRIDES[palette];
  return {
    cssVars: {
      light: { ...BASE_LIGHT, ...overrides.light },
      dark: { ...BASE_DARK, ...overrides.dark },
    },
  };
}
