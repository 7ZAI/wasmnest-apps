/** Shared host error helpers for file-transfer. */
import type { HostBridge } from "../../../shared/nsh-sdk/index";

export interface HostFailure {
  code: string;
  detail: string;
}

export function parseErrorEnvelope(error: unknown): HostFailure {
  if (error instanceof Error) {
    const raw = error.message;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const params = (parsed.params ?? {}) as Record<string, unknown>;
      if (typeof parsed.message === "string") {
        try {
          const inner = JSON.parse(parsed.message) as Record<string, unknown>;
          const innerParams = (inner.params ?? {}) as Record<string, unknown>;
          const code =
            typeof innerParams.upstream_code === "string"
              ? innerParams.upstream_code
              : typeof inner.code === "string"
                ? inner.code
                : "";
          const detail =
            typeof innerParams.detail === "string"
              ? innerParams.detail
              : typeof inner.message === "string"
                ? inner.message
                : "";
          if (code || detail) return { code: code || "unknown", detail };
        } catch {
          // fall through to outer envelope
        }
      }
      const code =
        typeof params.upstream_code === "string"
          ? params.upstream_code
          : typeof parsed.code === "string"
            ? parsed.code
            : "";
      const detail =
        typeof params.detail === "string"
          ? params.detail
          : typeof parsed.message === "string"
            ? parsed.message
            : raw;
      if (code || detail) return { code: code || "unknown", detail };
    } catch {
      return { code: "unknown", detail: raw };
    }
  }
  if (typeof error === "string") return { code: "unknown", detail: error };
  return { code: "unknown", detail: String(error ?? "") };
}

export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    const rec = error as Record<string, unknown>;
    for (const key of ["message", "error", "detail"] as const) {
      const value = rec[key];
      if (typeof value === "string" && value.length > 0) return value;
      if (value && typeof value === "object") {
        const nested = (value as Record<string, unknown>).message;
        if (typeof nested === "string" && nested.length > 0) return nested;
      }
    }
    try {
      return JSON.stringify(error);
    } catch {
      // fall through
    }
  }
  return String(error ?? "");
}

export function isCancelledError(error: unknown): boolean {
  return errorText(error).toLowerCase().includes("cancel");
}

export function isUnsupportedError(error: unknown): boolean {
  const message = errorText(error).toLowerCase();
  return message.includes("not supported") || message.includes("unsupported");
}

export function isNeedsAllFilesAccess(error: unknown): boolean {
  return errorText(error).includes("needs_all_files_access");
}

async function invoke<T>(bridge: HostBridge, command: string, args?: unknown): Promise<T> {
  return bridge.appInvoke<T>(command, args ?? null);
}

export async function callCli(bridge: HostBridge, command: string, args?: unknown): Promise<unknown> {
  return invoke(bridge, command, args);
}
