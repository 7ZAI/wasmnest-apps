import { describe, expect, test } from "nsh/test";
import {
  DEFAULT_FORM,
  DEFAULT_LOCAL_ENDPOINT,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  applyProviderChange,
  buildPatch,
  defaultSettings,
  formFromSettings,
  parseMaxTokens,
  presetOf,
  switchProvider,
  validateForm,
} from "../../../shared/form";
import {
  errorFromPayload,
  errorI18nKey,
  kindOf,
  normalizeError,
} from "../../../shared/errors";
import { formatBytes, formatElapsed, formatTime } from "../../../shared/format";
import {
  isCredentialKeyHex,
  randomHex,
  resolveCredentialKey,
  type CredentialKeyStorage,
} from "../../../shared/credentialKey";
import { createTranslator, MESSAGES, normalizeLocale, translate } from "../../../shared/i18n";
import { jobStatus, record } from "../../../shared/__tests__/fixtures";

describe("vision form logic", () => {
  test("defaults to auto with local Ollama and Qwen remote", () => {
    const settings = defaultSettings();
    expect(settings.mode).toBe("auto");
    expect(settings.local.enabled).toBe(true);
    expect(settings.remote.provider).toBe("qwen");
    expect(settings.remote.maxTokens).toBe(1024);
    expect(DEFAULT_LOCAL_ENDPOINT).toBe("http://127.0.0.1:11434/api/chat");
  });

  test("formFromSettings never pre-fills credential inputs", () => {
    const form = formFromSettings({
      mode: "remote-only",
      local: { enabled: false, endpoint: "", model: "" },
      remote: { enabled: true, provider: "zhipu", endpoint: "", model: "", maxTokens: 512 },
    });
    expect(form.apiKey).toBe("");
    expect(form.localApiKey).toBe("");
    expect(form.mode).toBe("remote-only");
    expect(form.provider).toBe("zhipu");
    expect(form.maxTokens).toBe("512");
  });

  test("desktop buildPatch only sends credentials when typed or cleared", () => {
    const untouched = buildPatch({ ...DEFAULT_FORM });
    expect(untouched.apiKey).toBeUndefined();
    expect(untouched.localApiKey).toBeUndefined();

    const typed = buildPatch({ ...DEFAULT_FORM, apiKey: "  sk-x  ", localApiKey: " local " });
    expect(typed.apiKey).toBe("sk-x");
    expect(typed.localApiKey).toBe("local");

    const cleared = buildPatch({ ...DEFAULT_FORM, apiKey: "sk-x", clearApiKey: true });
    expect(cleared.apiKey).toBe("");

    const localCleared = buildPatch({ ...DEFAULT_FORM, localApiKey: "k", clearLocalKey: true });
    expect(localCleared.localApiKey).toBe("");
  });

  test("mobile buildPatch keeps remote fields only and attaches nonceHex for a new key", () => {
    const mobile = buildPatch(
      { ...DEFAULT_FORM, remoteEnabled: true, provider: "zhipu", apiKey: " sk-m ", maxTokens: " 256 " },
      { mobile: true, nonceHex: "00".repeat(24) },
    );
    expect(mobile.local).toBeUndefined();
    expect(mobile.mode).toBe("remote-only");
    expect(mobile.apiKey).toBe("sk-m");
    expect(mobile.nonceHex).toBe("00".repeat(24));
    expect((mobile.remote as any).maxTokens).toBe(256);

    const clear = buildPatch(
      { ...DEFAULT_FORM, remoteEnabled: false, apiKey: "sk-m", clearApiKey: true },
      { mobile: true, nonceHex: "11".repeat(24) },
    );
    expect(clear.mode).toBe("auto");
    expect(clear.apiKey).toBe("");
    expect(clear.nonceHex).toBeUndefined();

    const untouched = buildPatch({ ...DEFAULT_FORM }, { mobile: true });
    expect(untouched.apiKey).toBeUndefined();
    expect(untouched.nonceHex).toBeUndefined();
  });

  test("trims endpoints and parses max tokens", () => {
    const patch = buildPatch({
      ...DEFAULT_FORM,
      localEndpoint: "  http://127.0.0.1:11434/api/chat  ",
      maxTokens: " 256 ",
    }) as { local: { endpoint: string }; remote: { maxTokens: number } };
    expect(patch.local.endpoint).toBe("http://127.0.0.1:11434/api/chat");
    expect(patch.remote.maxTokens).toBe(256);
    expect(parseMaxTokens("")).toBe(1024);
    expect(parseMaxTokens("abc")).toBe(1024);
  });

  test("validates endpoints and token range only for enabled channels", () => {
    expect(validateForm(DEFAULT_FORM, true, true)).toBeNull();
    expect(validateForm({ ...DEFAULT_FORM, localEndpoint: "localhost:11434" }, false, true)).toBe(
      "endpointSchemeInvalid",
    );
    expect(
      validateForm(
        { ...DEFAULT_FORM, remoteEnabled: true, maxTokens: String(MAX_MAX_TOKENS + 1) },
        false,
        true,
      ),
    ).toBe("maxTokensInvalid");
    expect(
      validateForm(
        { ...DEFAULT_FORM, remoteEnabled: true, maxTokens: String(MIN_MAX_TOKENS - 1) },
        false,
        true,
      ),
    ).toBe("maxTokensInvalid");
  });

  test("requires an api key only when none is stored", () => {
    const remote = {
      ...DEFAULT_FORM,
      remoteEnabled: true,
      provider: "doubao" as const,
      apiKey: "",
    };
    expect(validateForm(remote, false, false)).toBe("apiKeyRequired");
    expect(validateForm(remote, false, true)).toBeNull();
    expect(validateForm({ ...remote, apiKey: "key" }, false, false)).toBeNull();
  });

  test("mobile validation skips the local channel and requires remote credentials", () => {
    const form = {
      ...DEFAULT_FORM,
      mode: "remote-only" as const,
      localEnabled: true,
      localEndpoint: "bad",
      remoteEnabled: true,
      apiKey: "",
    };
    expect(validateForm(form, false, false, { mobile: true })).toBe("apiKeyRequired");
    expect(validateForm({ ...form, apiKey: "key" }, false, false, { mobile: true })).toBeNull();
    expect(validateForm(form, false, true, { mobile: true })).toBeNull();
  });

  test("does not validate the local endpoint in remote-only mode", () => {
    const form = { ...DEFAULT_FORM, mode: "remote-only" as const, localEndpoint: "bad" };
    expect(validateForm(form, false, true)).toBeNull();
  });

  test("provider presets cover the four domestic providers", () => {
    expect(presetOf("qwen").endpoint).toContain("dashscope.aliyuncs.com");
    expect(presetOf("zhipu").endpoint).toContain("bigmodel.cn");
    expect(presetOf("doubao").endpoint).toContain("volces.com");
    expect(presetOf("hunyuan").endpoint).toContain("tencentmaas.com");
  });

  test("switching provider keeps user-entered endpoints but never carries keys", () => {
    const custom = {
      ...DEFAULT_FORM,
      provider: "qwen" as const,
      endpoint: "https://proxy.example/v1",
      apiKey: "sk-a",
      clearApiKey: true,
    };
    applyProviderChange(custom, "zhipu");
    expect(custom.provider).toBe("zhipu");
    expect(custom.endpoint).toBe("https://proxy.example/v1");

    const next = switchProvider(
      { ...DEFAULT_FORM, provider: "qwen", apiKey: "sk-a", clearApiKey: true },
      "zhipu",
    );
    expect(next.provider).toBe("zhipu");
    expect(next.apiKey).toBe("");
    expect(next.clearApiKey).toBe(false);

    const presetValue = {
      ...DEFAULT_FORM,
      provider: "qwen" as const,
      endpoint: presetOf("qwen").endpoint,
    };
    applyProviderChange(presetValue, "doubao");
    expect(presetValue.endpoint).toBe("");
  });
});

describe("vision error mapping", () => {
  test("extracts stable kinds from backend strings and payloads", () => {
    expect(kindOf("auth-failed: bad key")).toBe("auth-failed");
    expect(kindOf("no kind here")).toBe("");
    expect(errorI18nKey("auth-failed: bad key")).toBe("errorAuthFailed");
    expect(errorI18nKey("image-too-large: 9mb")).toBe("errorImageTooLarge");
    expect(errorI18nKey("weird-error: x")).toBe("errorProviderError");
    expect(errorI18nKey(new Error("network: offline"))).toBe("errorNetwork");
    expect(errorI18nKey("pick-unavailable: no picker")).toBe("errorPickUnavailable");
    expect(errorI18nKey("image-read-failed: binary")).toBe("errorImageReadFailed");
  });

  test("error payloads keep kind and message", () => {
    const payload = {
      ok: false as const,
      error: { kind: "pick-unavailable", message: "picker missing" },
    };
    expect(errorFromPayload(payload)).toEqual({
      kind: "pick-unavailable",
      message: "picker missing",
    });
    expect(normalizeError(payload)).toEqual({
      kind: "pick-unavailable",
      message: "picker missing",
    });
  });

  test("host envelopes are described by code without leaking raw JSON", () => {
    const envelope = Object.assign(
      new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r-1" })),
      { code: "ERR_NSH_HOST_ERROR" },
    );
    const normalized = normalizeError(envelope);
    expect(normalized.kind).toBe("permission-denied");
    expect(normalized.message).toContain("ERR_PERMISSION_DENIED");
    expect(normalized.message).not.toContain("request_id");
    expect(errorI18nKey(normalized)).toBe("errorPermissionDenied");
  });
});

describe("vision i18n and formatting", () => {
  test("catalogs share keys and interpolate params", () => {
    expect(Object.keys(MESSAGES["zh-CN"]).sort()).toEqual(Object.keys(MESSAGES.en).sort());
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(translate("zh-CN", "resultMeta", { channel: "remote", provider: "qwen", model: "m", elapsed: 12, size: "1 KB" }))
      .toContain("remote");
    const t = createTranslator(() => "en");
    expect(t("title")).toBe("Image Recognition");
  });

  test("formatters keep missing values honest", () => {
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatTime(0)).toBe("—");
    expect(formatElapsed(0)).toBe("—");
    expect(formatElapsed(120)).toBe("120 ms");
    expect(record().callerTag).toBe("vision-service-page");
    expect(jobStatus().state).toBe("completed");
  });
});

describe("vision credential key", () => {
  function memoryStorage(initial: Record<string, unknown> = {}, failRead = false, failWrite = false): CredentialKeyStorage {
    const data: Record<string, unknown> = { ...initial };
    return {
      async get(key: string) {
        if (failRead) throw new Error("read failed");
        return data[key] ?? null;
      },
      async set(key: string, value: string) {
        if (failWrite) throw new Error("write failed");
        data[key] = value;
      },
    };
  }

  test("randomHex produces the requested byte length in lowercase hex", () => {
    const value = randomHex(32);
    expect(value).toHaveLength(64);
    expect(isCredentialKeyHex(value)).toBe(true);
    expect(() => randomHex(0)).toThrow();
  });

  test("reuses a valid persisted key without generating", async () => {
    const key = "ab".repeat(32);
    const storage = memoryStorage({ "com.wasmnest.vision.credential-key.v1": key });
    let generated = false;
    const resolved = await resolveCredentialKey(storage, () => {
      generated = true;
      return "cd".repeat(32);
    });
    expect(resolved).toEqual({ keyHex: key, persisted: true, replaced: false });
    expect(generated).toBe(false);
  });

  test("generates, persists and replaces corrupt keys", async () => {
    const fresh = await resolveCredentialKey(memoryStorage(), () => "EF".repeat(32));
    expect(fresh).toEqual({ keyHex: "ef".repeat(32), persisted: true, replaced: false });

    const replaced = await resolveCredentialKey(
      memoryStorage({ "com.wasmnest.vision.credential-key.v1": "junk" }),
      () => "12".repeat(32),
    );
    expect(replaced.replaced).toBe(true);
    expect(replaced.persisted).toBe(true);
    expect(replaced.keyHex).toBe("12".repeat(32));
  });

  test("degrades to a session key when storage is unavailable", async () => {
    const noRead = await resolveCredentialKey(memoryStorage({}, true, false), () => "34".repeat(32));
    expect(noRead).toEqual({ keyHex: "34".repeat(32), persisted: true, replaced: false });
    const noWrite = await resolveCredentialKey(memoryStorage({}, false, true), () => "34".repeat(32));
    expect(noWrite).toEqual({ keyHex: "34".repeat(32), persisted: false, replaced: false });
    const none = await resolveCredentialKey(null, () => "34".repeat(32));
    expect(none.persisted).toBe(false);
    await expect(resolveCredentialKey(null, () => "not-hex")).rejects.toThrow(/32 bytes/);
  });
});
