import { roleI18nKey, sumValues, usageRatio } from "./format";
import type { PluginDisplayState, PluginKindRole, PluginRow } from "./types";

export type Tone = "success" | "warning" | "danger" | "neutral" | "info";

export function stateTone(state: PluginDisplayState): Tone {
  if (state === "running") return "success";
  if (state === "degraded" || state === "approval") return "warning";
  if (state === "error") return "danger";
  return "neutral";
}

export function roleText(kind: PluginKindRole, t: (key: string) => string): string {
  const key = roleI18nKey(kind);
  return key ? t(key) : "";
}

export function quotaMemoryOfRow(row: PluginRow): number | null {
  const raw = row.metrics.quota?.memory_bytes;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
}

export function memoryRatioOfRow(row: PluginRow): number | null {
  return usageRatio(row.metrics.memory_current_bytes, quotaMemoryOfRow(row));
}

export function memoryToneOfRatio(ratio: number | null): "ok" | "warn" | "danger" {
  if (ratio === null) return "ok";
  if (ratio >= 0.95) return "danger";
  if (ratio >= 0.8) return "warn";
  return "ok";
}

export function memoryToneOfRow(row: PluginRow): "ok" | "warn" | "danger" {
  return memoryToneOfRatio(memoryRatioOfRow(row));
}

export function trapTotalOf(row: PluginRow): number {
  return sumValues(row.metrics.trap_reasons);
}
