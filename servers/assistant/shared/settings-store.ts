/**
 * Nest 应用设置面板状态（`surface: settings_panel` 贡献面 · 窄白名单）
 *
 * 只经 `app.invoke`：模型供应商 CRUD / 密钥槽状态 / 通用设置（动效、上下文条数、
 * 摘要阈值）/ 清空数据。贡献面不具 `host.*` 白名单，故不提供文件导出（导出在主会话
 * 页设置抽屉，经 `host.save_file` 保存）。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import { describeHostError } from "../../../shared/nsh-sdk/index";
import { ensureEncryptionKey } from "./crypto";
import { createTranslator, normalizeLocale, type AssistantLocale, type Translate } from "./i18n";
import type { AssistantEnv } from "./env";
import { readProviderSecret } from "./env";
import {
  deleteProvider as deleteProviderOp,
  listProviders,
  setDefaultProvider as setDefaultProviderOp,
  upsertProvider as upsertProviderOp,
} from "./provider-ops";
import {
  ASSISTANT_CLEAR_DATA_COMMAND,
  ASSISTANT_SETTINGS_GET_COMMAND,
  ASSISTANT_SETTINGS_SET_COMMAND,
  CONTEXT_LIMIT_SETTING,
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_SUMMARY_THRESHOLD,
  SUMMARY_THRESHOLD_SETTING,
  type ProviderRecord,
} from "./types";

export interface SettingsStoreOptions {
  env: AssistantEnv;
  locale?: string;
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export interface SettingsStore {
  t: Translate;
  locale: Signal<AssistantLocale>;
  setLocale: (locale: string) => void;
  loading: Accessor<boolean>;
  loadError: Signal<string>;
  providers: Accessor<ProviderRecord[]>;
  keySet: Accessor<Record<string, boolean>>;
  keyStatusError: Signal<string>;
  saveError: Signal<string>;
  saved: Signal<boolean>;
  motionEnabled: Signal<boolean>;
  contextLimit: Signal<string>;
  summaryThreshold: Signal<string>;
  generalError: Accessor<boolean>;
  savingGeneral: Signal<boolean>;
  clearArmed: Signal<boolean>;
  clearNotice: Signal<string>;
  load: () => Promise<void>;
  upsertProvider: (
    provider: ProviderRecord,
    apiKey: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteProvider: (id: string) => Promise<void>;
  setDefaultProvider: (id: string) => Promise<void>;
  refreshProviders: () => Promise<void>;
  saveGeneral: () => Promise<void>;
  clearData: () => Promise<void>;
}

function hostText(error: unknown): string {
  if (error instanceof Error) {
    const fromHost = describeHostError(error);
    return fromHost && fromHost !== "ERR_NSH_HOST_ERROR" ? fromHost : error.message;
  }
  if (typeof error === "string") return error;
  return describeHostError(error);
}

export function createSettingsStore(options: SettingsStoreOptions): SettingsStore {
  const { env } = options;
  const locale = signal<AssistantLocale>(normalizeLocale(options.locale ?? env.bridge.params.locale));
  const t = createTranslator(() => locale());
  const loading = signal(true);
  const loadError = signal("");
  const providers = signal<ProviderRecord[]>([]);
  const keySet = signal<Record<string, boolean>>({});
  const keyStatusError = signal("");
  const saveError = signal("");
  const saved = signal(false);
  const motionEnabled = signal(true);
  const contextLimit = signal(String(DEFAULT_CONTEXT_LIMIT));
  const summaryThreshold = signal(String(DEFAULT_SUMMARY_THRESHOLD));
  const savingGeneral = signal(false);
  const clearArmed = signal(false);
  const clearNotice = signal("");

  const generalError = computed(() => {
    const context = Number(contextLimit());
    if (!Number.isInteger(context) || context < 1 || context > 200) return true;
    const summary = Number(summaryThreshold());
    if (!Number.isInteger(summary) || summary < 1 || summary > 500) return true;
    return false;
  });

  async function refreshKeySet(): Promise<void> {
    keyStatusError.set("");
    const next: Record<string, boolean> = {};
    await Promise.all(
      providers().map(async (provider) => {
        try {
          next[provider.id] = (await readProviderSecret(env.invoke, provider.id)) !== null;
        } catch (error) {
          next[provider.id] = false;
          const message = hostText(error);
          if (!keyStatusError()) keyStatusError.set(message);
        }
      }),
    );
    keySet.set(next);
  }

  async function refreshProviders(): Promise<void> {
    providers.set(await listProviders(env.invoke));
    await refreshKeySet();
  }

  async function readSetting(key: string): Promise<string | null> {
    const res = await env.invoke<{ value: string | null }>(ASSISTANT_SETTINGS_GET_COMMAND, {
      key,
    });
    return res?.value ?? null;
  }

  async function load(): Promise<void> {
    loading.set(true);
    loadError.set("");
    try {
      const crypto = await ensureEncryptionKey(env.invoke);
      if (!crypto?.ok) throw new Error(t("assistant.crypto.errorRuntime"));
      await refreshProviders();
      const prefs = await env.prefs.read();
      motionEnabled.set(prefs?.motionEnabled ?? true);
      const context = await readSetting(CONTEXT_LIMIT_SETTING);
      if (context) contextLimit.set(context);
      const summary = await readSetting(SUMMARY_THRESHOLD_SETTING);
      if (summary) summaryThreshold.set(summary);
    } catch (error) {
      loadError.set(hostText(error));
    } finally {
      loading.set(false);
    }
  }

  async function upsertProvider(
    provider: ProviderRecord,
    apiKey: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    saveError.set("");
    try {
      await upsertProviderOp(env.invoke, provider, apiKey);
      await refreshProviders();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: hostText(error) };
    }
  }

  async function deleteProvider(id: string): Promise<void> {
    saveError.set("");
    try {
      await deleteProviderOp(env.invoke, id);
      await refreshProviders();
    } catch (error) {
      saveError.set(hostText(error));
    }
  }

  async function setDefaultProvider(id: string): Promise<void> {
    saveError.set("");
    try {
      await setDefaultProviderOp(env.invoke, id);
      await refreshProviders();
    } catch (error) {
      saveError.set(hostText(error));
    }
  }

  async function setSetting(key: string, value: string): Promise<void> {
    await env.invoke(ASSISTANT_SETTINGS_SET_COMMAND, { key, value });
  }

  async function saveGeneral(): Promise<void> {
    if (generalError() || savingGeneral()) return;
    savingGeneral.set(true);
    saveError.set("");
    saved.set(false);
    try {
      const current = await env.prefs.read();
      await env.prefs.write({ ...(current ?? {}), motionEnabled: motionEnabled() });
      await setSetting(CONTEXT_LIMIT_SETTING, contextLimit().trim());
      await setSetting(SUMMARY_THRESHOLD_SETTING, summaryThreshold().trim());
      saved.set(true);
    } catch (error) {
      saveError.set(hostText(error));
    } finally {
      savingGeneral.set(false);
    }
  }

  async function clearData(): Promise<void> {
    saveError.set("");
    clearNotice.set("");
    if (!clearArmed()) {
      clearArmed.set(true);
      return;
    }
    try {
      await env.invoke(ASSISTANT_CLEAR_DATA_COMMAND, {});
      clearArmed.set(false);
      clearNotice.set(t("assistant.settings.clearDataDone"));
    } catch (error) {
      saveError.set(t("assistant.settings.clearDataFailed", { message: hostText(error) }));
    }
  }

  function setLocale(next: string): void {
    locale.set(normalizeLocale(next));
  }

  return {
    t,
    locale,
    setLocale,
    loading,
    loadError,
    providers,
    keySet,
    keyStatusError,
    saveError,
    saved,
    motionEnabled,
    contextLimit,
    summaryThreshold,
    generalError,
    savingGeneral,
    clearArmed,
    clearNotice,
    load,
    upsertProvider,
    deleteProvider,
    setDefaultProvider,
    refreshProviders,
    saveGeneral,
    clearData,
  };
}
