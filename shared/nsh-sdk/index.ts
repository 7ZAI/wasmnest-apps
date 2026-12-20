// NSH app-side host bridge for WasmNest plugins.
// Mirrors the host's closed `nsh-ui/1` HostChannel contract: `host.call` /
// `host.post` / `host.on` only. No DOM, no webview credential, no token.

import { host as nshHost, setColorScheme } from "nsh";

export const UI_CONTRACT = "nsh-ui/1";

export interface ThemeSnapshot {
  preset: string;
  mode: string;
  resolved: "light" | "dark";
}

/** Launch parameters the host passes as `host.params`. */
export interface LaunchParams {
  appId: string;
  uiContract: string;
  initialRoute: string | null;
  locale: string;
  theme: ThemeSnapshot;
  platform: string;
  surface: string;
  contribution: boolean;
  appsControl: boolean;
  assets: string[];
}

export interface HostCallOptions {
  timeout?: number;
}

/** Link crypto mode accepted by `app.linkCrypto.set`. */
export type LinkCryptoMode = "inherit" | "preferred" | "required" | "off";

/** Projection of `app.linkCrypto.get` / `app.linkCrypto.set`. */
export interface LinkCryptoPolicy {
  app_id: string;
  mode: LinkCryptoMode;
  allow_plaintext_fallback: boolean;
}

/** Result of `app.update.check`; requires the `updates:check` permission. */
export interface AppUpdateCheck {
  app_id: string;
  available: boolean;
  current_version: string;
  latest_version: string | null;
}

/** Plugin projection returned by `host.plugin_list_loaded` / `apps.list`. */
export interface HostPluginInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  icon: string | null;
  state: string;
  service: boolean;
  background_transport: boolean;
  has_ui: boolean;
  ui_contract: string | null;
  permissions: string[];
  contributes: Record<string, unknown>;
}

/** Request accepted by `host.save_file` (content is written after the user picks a path). */
export interface SaveFileRequest {
  content: string;
  title?: string;
  defaultName?: string;
  filters?: string[];
}

export type SaveFileResult = { saved: false } | { saved: true; path: string };

/** The subset of `nsh`'s `host` the bridge uses; tests pass a fake host. */
export interface HostLike {
  readonly params: Record<string, unknown>;
  call<T = unknown>(name: string, data?: unknown | null, options?: HostCallOptions | null): Promise<T>;
  post(name: string, data?: unknown | null): void;
  on(name: string, listener: (data: unknown) => void): () => void;
}

export interface ParsedHostError {
  code: string;
  message: string;
  requestId: string | null;
  params: Record<string, unknown> | null;
}

const DEFAULT_THEME: ThemeSnapshot = { preset: "default", mode: "system", resolved: "light" };

export function applyResolvedTheme(theme: Pick<ThemeSnapshot, "resolved">): void {
  try {
    if (typeof setColorScheme === "function") {
      setColorScheme(theme.resolved === "dark" ? "dark" : "light");
    }
  } catch {
    // Non-UI test hosts may not expose the appearance API.
  }
}

export function launchParams(host: HostLike = nshHost as unknown as HostLike): LaunchParams {
  const raw = (host.params ?? {}) as Record<string, unknown>;
  const theme = (raw.theme ?? {}) as Partial<ThemeSnapshot>;
  return {
    appId: typeof raw.appId === "string" ? raw.appId : "",
    uiContract: typeof raw.uiContract === "string" ? raw.uiContract : UI_CONTRACT,
    initialRoute: typeof raw.initialRoute === "string" ? raw.initialRoute : null,
    locale: typeof raw.locale === "string" ? raw.locale : "zh-CN",
    theme: {
      preset: typeof theme.preset === "string" ? theme.preset : DEFAULT_THEME.preset,
      mode: typeof theme.mode === "string" ? theme.mode : DEFAULT_THEME.mode,
      resolved: theme.resolved === "dark" ? "dark" : "light",
    },
    platform: typeof raw.platform === "string" ? raw.platform : "linux",
    surface: typeof raw.surface === "string" ? raw.surface : "main",
    contribution: raw.contribution === true,
    appsControl: raw.appsControl === true,
    assets: Array.isArray(raw.assets) ? raw.assets.filter((a): a is string => typeof a === "string") : [],
  };
}

/**
 * Host errors carry the `{code, request_id, params?}` envelope in the error
 * message (NSH wraps rejections as `ERR_NSH_HOST_ERROR`); parse it back.
 */
export function parseHostError(error: unknown): ParsedHostError {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  const fallback: ParsedHostError = {
    code: typeof code === "string" ? code : "ERR_HOST_CALL",
    message,
    requestId: null,
    params: null,
  };
  try {
    const parsed = JSON.parse(message) as Record<string, unknown>;
    if (typeof parsed.code === "string") {
      return {
        code: parsed.code,
        message,
        requestId: typeof parsed.request_id === "string" ? parsed.request_id : null,
        params:
          parsed.params && typeof parsed.params === "object"
            ? (parsed.params as Record<string, unknown>)
            : null,
      };
    }
  } catch {
    // Not an envelope: keep the original error.
  }
  return fallback;
}

/** User-facing text for a host failure: the envelope code when present, else the message. */
export function describeHostError(error: unknown): string {
  const parsed = parseHostError(error);
  if (parsed.code !== "ERR_HOST_CALL" && parsed.code !== "ERR_NSH_HOST_ERROR") {
    const name = typeof parsed.params?.name === "string" ? ` (${parsed.params.name})` : "";
    return `${parsed.code}${name}`;
  }
  if (parsed.code === "ERR_NSH_HOST_ERROR") {
    try {
      const inner = JSON.parse(parsed.message) as Record<string, unknown>;
      if (typeof inner.code === "string") {
        const name = typeof (inner.params as Record<string, unknown> | undefined)?.name === "string"
          ? ` (${String((inner.params as Record<string, unknown>).name)})`
          : "";
        return `${inner.code}${name}`;
      }
    } catch {
      // Fall through to the raw message.
    }
  }
  return parsed.message;
}

/** Typed bridge to the host channel; every call is bound to this app id by the host. */
export class HostBridge {
  readonly host: HostLike;
  readonly params: LaunchParams;

  constructor(host: HostLike = nshHost as unknown as HostLike) {
    this.host = host;
    this.params = launchParams(host);
    applyResolvedTheme(this.params.theme);
    this.host.on("theme", (data) => {
      const theme = data as Partial<ThemeSnapshot> | null;
      if (theme && (theme.resolved === "light" || theme.resolved === "dark")) {
        applyResolvedTheme({ resolved: theme.resolved });
      }
    });
  }

  private call<T>(name: string, data?: unknown, options?: HostCallOptions): Promise<T> {
    return this.host.call<T>(name, data ?? null, options ?? null);
  }

  /** Plugin-side command of this app (`app.invoke`). */
  appInvoke<T = unknown>(
    command: string,
    args: unknown = null,
    options?: HostCallOptions,
  ): Promise<T> {
    return this.call<T>("app.invoke", { command, args }, options);
  }

  /** Subscribes to a host-pushed plugin event topic (the host's allowlist decides topics). */
  onPluginEvent(topic: string, handler: (data: unknown) => void): () => void {
    return this.host.on(topic, handler);
  }

  storageGet<T = unknown>(key: string): Promise<T | null> {
    return this.call<T | null>("app.storage.get", { key });
  }

  storageSet(key: string, value: unknown): Promise<{ ok: boolean }> {
    return this.call("app.storage.set", { key, value });
  }

  storageDelete(key: string): Promise<{ ok: boolean }> {
    return this.call("app.storage.delete", { key });
  }

  /** Allowlisted read-only host functions (`host.*`). */
  hostCall<T = unknown>(name: string, params: unknown = {}): Promise<T> {
    return this.call<T>(name, params);
  }

  /** Current link-crypto policy for this app (`app.linkCrypto.get`). */
  linkCryptoGet(): Promise<LinkCryptoPolicy> {
    return this.call("app.linkCrypto.get", {});
  }

  /** Stores this app's link-crypto policy; `required` cannot allow plaintext fallback. */
  linkCryptoSet(
    mode: LinkCryptoMode,
    allowPlaintextFallback = false,
  ): Promise<LinkCryptoPolicy> {
    return this.call("app.linkCrypto.set", {
      mode,
      allow_plaintext_fallback: allowPlaintextFallback,
    });
  }

  /** Checks this app's update feed (`app.update.check`, needs `updates:check`). */
  checkForUpdate(): Promise<AppUpdateCheck> {
    return this.call("app.update.check", {});
  }

  /** Lists enabled apps and their contributions (`apps.list`, needs `apps:control`). */
  appsList(): Promise<HostPluginInfo[]> {
    return this.call("apps.list", {});
  }

  /** Invokes another app's command (`apps.invoke`, needs `apps:control`). */
  appsInvoke<T = unknown>(
    appId: string,
    command: string,
    args: unknown = null,
  ): Promise<T> {
    return this.call("apps.invoke", { appId, command, args });
  }

  /** Asks the shell to open another app's surface (`apps.open`, needs `apps:control`). */
  appsOpen(appId: string): Promise<{ ok: boolean; app_id: string }> {
    return this.call("apps.open", { appId });
  }

  /** Copies text through the host (`host.clipboard_write`; ≤ 1 MiB). */
  clipboardWrite(text: string): Promise<{ ok: boolean }> {
    return this.call("host.clipboard_write", { text });
  }

  /** Opens a validated external URL in the system browser (`host.open_external_url`). */
  openExternalUrl(url: string): Promise<{ ok: boolean }> {
    return this.call("host.open_external_url", { url });
  }

  /** Saves text through the host's native save dialog (`host.save_file`; ≤ 8 MiB). */
  saveFile(request: SaveFileRequest): Promise<SaveFileResult> {
    return this.call("host.save_file", request);
  }

  /** Lists loaded plugins (`host.plugin_list_loaded`). */
  pluginListLoaded(): Promise<HostPluginInfo[]> {
    return this.call("host.plugin_list_loaded", {});
  }

  /** Reads shell settings (`host.get_app_settings`). */
  getAppSettings<T = unknown>(): Promise<T> {
    return this.call("host.get_app_settings", {});
  }

  /** Reports the current in-memory route to the shell (no reply). */
  reportRoute(route: string): void {
    this.host.post("route", { route });
  }

  /** Answers a `backRequest`; `consumed=false` falls back to the platform. */
  backResult(requestId: number, consumed: boolean): Promise<{ ok: boolean }> {
    return this.call("app.backResult", { id: requestId, consumed });
  }

  onBackRequest(handler: (requestId: number) => void): () => void {
    return this.host.on("backRequest", (data) => {
      const requestId = (data as { requestId?: unknown } | null)?.requestId;
      if (typeof requestId === "number") handler(requestId);
    });
  }

  onActiveChange(handler: (active: boolean) => void): () => void {
    return this.host.on("setActive", (data) => {
      const active = (data as { active?: unknown } | null)?.active;
      if (typeof active === "boolean") handler(active);
    });
  }

  onRouteChange(handler: (route: string) => void): () => void {
    return this.host.on("setRoute", (data) => {
      const route = (data as { route?: unknown } | null)?.route;
      if (typeof route === "string") handler(route);
    });
  }

  onLocaleChange(handler: (locale: string) => void): () => void {
    return this.host.on("locale", (data) => {
      const locale = (data as { locale?: unknown } | null)?.locale;
      if (typeof locale === "string") handler(locale);
    });
  }

  onThemeChange(handler: (theme: ThemeSnapshot) => void): () => void {
    return this.host.on("theme", (data) => {
      const theme = data as Partial<ThemeSnapshot> | null;
      if (theme && typeof theme.preset === "string") {
        handler({
          preset: theme.preset,
          mode: typeof theme.mode === "string" ? theme.mode : "system",
          resolved: theme.resolved === "dark" ? "dark" : "light",
        });
      }
    });
  }

  onOverlayStateChange(handler: (active: boolean, kind: string) => void): () => void {
    return this.host.on("overlayState", (data) => {
      const state = data as { active?: unknown; kind?: unknown } | null;
      if (state && typeof state.active === "boolean" && typeof state.kind === "string") {
        handler(state.active, state.kind);
      }
    });
  }
}

export function createHostBridge(host?: HostLike): HostBridge {
  return new HostBridge(host);
}
