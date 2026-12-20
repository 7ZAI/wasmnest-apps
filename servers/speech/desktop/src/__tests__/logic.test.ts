import { describe, expect, test } from "nsh/test";
import {
  DEFAULT_FORM,
  XFYUN_DEFAULT_ENDPOINT,
  applyProviderChange,
  buildPatch,
  formFromSettings,
  validateForm,
  type SettingsForm,
} from "../../../shared/form";
import {
  endpointProblem,
  isPrivateHost,
  validateApiKey,
  validateDraft,
  validateXfyunApiKey,
  validateXfyunAppId,
  type SpeechDraft,
} from "../../../shared/validation";
import {
  SPEECH_SHARE_PREFIX,
  SPEECH_SHARE_PREFIX_V1,
  parseSpeechShare,
} from "../../../shared/speechShare";
import {
  buildMobilePatch,
  buildShareSavePatch,
  classifyServiceError,
  focusTargetForError,
  formatBytes,
  formatElapsed,
  formatTimestamp,
  isKnownErrorKind,
  isNoSpeech,
  normalizeChannels,
  normalizeRecords,
  normalizeSettingsView,
  readinessLabelKey,
  resolveCredentialKey,
  shareBlockedReasonKey,
  shareErrorKey,
  validateMobileForm,
} from "../../../shared/logic";
import { createQrMatrix, planQrCanvas } from "../../../shared/qr";
import { MESSAGES, normalizeLocale, translate } from "../../../shared/i18n";

function form(overrides: Partial<SettingsForm> = {}): SettingsForm {
  return { ...DEFAULT_FORM, ...overrides };
}

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let latin = "";
  for (const byte of bytes) latin += String.fromCharCode(byte);
  return btoa(latin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function share(payload: Record<string, unknown>, prefix = SPEECH_SHARE_PREFIX): string {
  return `${prefix}${base64Url(JSON.stringify(payload))}`;
}

function sharePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 2,
    provider: "openai-compatible",
    adapter: "openai-compatible",
    endpoint: "https://api.example.com/v1/audio/transcriptions",
    model: "whisper-1",
    language: "zh",
    contextPrompt: "专有名词：WasmNest",
    apiKey: "sk-test-12345678",
    appId: "",
    allowInsecure: false,
    generatedAt: 1_700_000_000_000,
    ...overrides,
  };
}

describe("speech settings form", () => {
  test("round-trips settings without credentials", () => {
    const next = formFromSettings({
      remote: {
        enabled: true,
        provider: "openai",
        endpoint: "https://api.example.com/v1/audio/transcriptions",
        adapter: "openai-compatible",
        model: "whisper-1",
        language: "zh",
      },
    });
    expect(next.remoteEnabled).toBe(true);
    expect(next.provider).toBe("openai");
    expect(next.remoteLanguage).toBe("zh");
    expect(next.apiKey).toBe("");
    expect(next.clearKey).toBe(false);
  });

  test("validates endpoint and key only when enabled", () => {
    expect(validateForm(form(), false)).toBeNull();
    expect(validateForm(form({ provider: "openai", remoteEnabled: true, endpoint: "" }), false)).toBe(
      "endpointRequired",
    );
    expect(
      validateForm(form({ provider: "openai", remoteEnabled: true, endpoint: "ftp://x" }), false),
    ).toBe("endpointInvalid");
    expect(
      validateForm(
        form({
          provider: "openai",
          remoteEnabled: true,
          endpoint: "https://api.example.com/v1/audio/transcriptions",
        }),
        false,
      ),
    ).toBe("apiKeyRequired");
    expect(
      validateForm(
        form({
          provider: "openai",
          remoteEnabled: true,
          endpoint: "https://api.example.com/v1/audio/transcriptions",
        }),
        true,
      ),
    ).toBeNull();
  });

  test("patch writes credentials only when typed or cleared", () => {
    const patch = buildPatch(form());
    expect("apiKey" in patch).toBe(false);
    expect("mode" in patch).toBe(false);
    expect("local" in patch).toBe(false);
    expect((patch.remote as { language: string }).language).toBe("auto");
    expect(buildPatch(form({ apiKey: "sk-1" })).apiKey).toBe("sk-1");
    expect(buildPatch(form({ clearKey: true })).apiKey).toBe("");
    const trimmed = buildPatch(
      form({
        endpoint: "  https://api.example.com/v1/audio/transcriptions  ",
        remoteModel: "  whisper-1  ",
      }),
    ) as { remote: { endpoint: string; model: string } };
    expect(trimmed.remote.endpoint).toBe("https://api.example.com/v1/audio/transcriptions");
    expect(trimmed.remote.model).toBe("whisper-1");
  });

  test("xfyun provider mapping and validation", () => {
    const next = formFromSettings({
      remote: {
        enabled: true,
        provider: "xfyun-rtasr",
        endpoint: XFYUN_DEFAULT_ENDPOINT,
        adapter: "openai-compatible",
        model: "rtasr",
        language: "auto",
        xfyun: { language: "zh" },
      },
    });
    expect(next.provider).toBe("xfyun-rtasr");
    expect(next.xfyunLanguage).toBe("zh");
    expect(next.xfyunAppId).toBe("");
    const base = form({
      remoteEnabled: true,
      provider: "xfyun-rtasr",
      endpoint: "https://api.example.com/v1/audio/transcriptions",
      xfyunAppId: "appid123",
      xfyunApiKey: "k".repeat(32),
    });
    expect(validateForm(base, false)).toBe("endpointSchemeInvalid");
    expect(validateForm({ ...base, endpoint: "wss://rtasr.xfyun.cn/v1/ws", xfyunAppId: "short" }, false)).toBe(
      "appIdInvalid",
    );
    expect(
      validateForm(
        { ...base, endpoint: "wss://rtasr.xfyun.cn/v1/ws", xfyunAppId: "", xfyunApiKey: "k".repeat(32) },
        false,
      ),
    ).toBe("appIdRequired");
    expect(
      validateForm(
        {
          ...base,
          endpoint: "wss://rtasr.xfyun.cn/v1/ws",
          xfyunAppId: "appid123",
          xfyunApiKey: "short",
        },
        false,
      ),
    ).toBe("apiKeyInvalid");
    expect(
      validateForm({ ...base, endpoint: "wss://rtasr.xfyun.cn/v1/ws" }, false, {
        appId: true,
        apiKey: true,
      }),
    ).toBeNull();
    const switched = form({ provider: "openai", endpoint: "https://api.example.com/v1" });
    applyProviderChange(switched, "xfyun-rtasr");
    expect(switched.endpoint).toBe(XFYUN_DEFAULT_ENDPOINT);
    expect(switched.remoteModel).toBe("rtasr");
  });
});

function draft(overrides: Partial<SpeechDraft> = {}): SpeechDraft {
  return {
    enabled: true,
    provider: "openai-compatible",
    adapter: "openai-compatible",
    endpoint: "https://api.example.com/v1/audio/transcriptions",
    model: "whisper-1",
    language: "auto",
    xfyunLanguage: "auto",
    contextPrompt: "",
    allowInsecure: false,
    ...overrides,
  };
}

describe("speech mobile validation", () => {
  test("draft validation covers endpoint, scheme, model and limits", () => {
    expect(validateDraft(draft())).toEqual([]);
    expect(validateDraft(draft({ endpoint: "  ", model: " " })).map((i) => i.key)).toEqual([
      "validation.endpointRequired",
      "validation.modelRequired",
    ]);
    expect(validateDraft(draft({ enabled: false, endpoint: "", model: "" }))).toEqual([]);
    expect(endpointProblem("api.example.com/v1", false)).toBe("validation.endpointInvalid");
    expect(endpointProblem("https:///v1", false)).toBe("validation.endpointInvalid");
    expect(endpointProblem("https://user:pass@api.example.com", false)).toBe(
      "validation.endpointInvalid",
    );
    expect(endpointProblem("wss://api.example.com", false)).toBe("validation.endpointScheme");
  });

  test("http is limited to private hosts and needs explicit confirmation", () => {
    for (const endpoint of [
      "http://localhost:8080/v1",
      "http://127.0.0.1:8080/v1",
      "http://10.0.0.2/v1",
      "http://172.20.1.2/v1",
      "http://192.168.1.2/v1",
      "http://[::1]:8080/v1",
    ]) {
      expect(endpointProblem(endpoint, false)).toBe("validation.insecureRequired");
      expect(endpointProblem(endpoint, true)).toBeNull();
    }
    expect(endpointProblem("http://api.example.com/v1", true)).toBe("validation.endpointScheme");
    expect(isPrivateHost("localhost")).toBe(true);
    expect(isPrivateHost("::1")).toBe(true);
    expect(isPrivateHost("172.16.0.1")).toBe(true);
    expect(isPrivateHost("172.32.0.1")).toBe(false);
    expect(isPrivateHost("8.8.8.8")).toBe(false);
    expect(endpointProblem("", false)).toBe("validation.endpointRequired");
  });

  test("language, adapter, prompt and credential validators", () => {
    expect(validateDraft(draft({ language: "zhongwen" })).map((i) => i.key)).toEqual([
      "validation.languageInvalid",
    ]);
    expect(validateDraft(draft({ adapter: "whisper" })).map((i) => i.key)).toEqual([
      "validation.adapterInvalid",
    ]);
    expect(validateDraft(draft({ contextPrompt: "字".repeat(4097) })).map((i) => i.key)).toEqual([
      "validation.promptTooLong",
    ]);
    expect(validateApiKey("")).toBeNull();
    expect(validateApiKey("short")).toBe("validation.apiKeyInvalid");
    expect(validateApiKey("sk-test-12345678")).toBeNull();
    expect(validateApiKey("x".repeat(513))).toBe("validation.apiKeyInvalid");
    expect(validateXfyunAppId("appid123")).toBeNull();
    expect(validateXfyunAppId("short")).toBe("validation.xfyunAppIdInvalid");
    expect(validateXfyunApiKey("k".repeat(32))).toBeNull();
    expect(validateXfyunApiKey("k".repeat(31))).toBe("validation.xfyunApiKeyInvalid");
  });

  test("mobile form validation and patch with nonces", () => {
    const stored = { hasKey: false, hasAppId: false, hasApiKey: false };
    expect(
      validateMobileForm(form({ remoteEnabled: true, provider: "openai", endpoint: "https://api.example.com/v1" }), stored),
    ).toBe("validation.apiKeyRequired");
    expect(
      validateMobileForm(
        form({
          remoteEnabled: true,
          provider: "openai",
          endpoint: "https://api.example.com/v1",
          apiKey: "sk-test-12345678",
        }),
        stored,
      ),
    ).toBeNull();
    const random = (bytes: number) => "a".repeat(bytes * 2);
    const patch = buildMobilePatch(
      form({
        remoteEnabled: true,
        provider: "openai",
        endpoint: " https://api.example.com/v1 ",
        apiKey: " sk-test-12345678 ",
        contextPrompt: " 提示 ",
      }),
      random,
    ) as Record<string, any>;
    expect(patch.remote.provider).toBe("openai-compatible");
    expect(patch.remote.endpoint).toBe("https://api.example.com/v1");
    expect(patch.apiKey).toBe("sk-test-12345678");
    expect(patch.apiKeyNonce).toBe("a".repeat(48));
    expect(patch.remote.contextPrompt).toBe("提示");
    expect(patch.allowInsecure).toBe(false);

    const xfyunPatch = buildMobilePatch(
      form({
        remoteEnabled: true,
        provider: "xfyun-rtasr",
        endpoint: "ws://rtasr.xfyun.cn/v1/ws",
        xfyunAppId: "appid123",
        xfyunApiKey: "k".repeat(32),
        clearKey: true,
      }),
      random,
    ) as Record<string, any>;
    expect(xfyunPatch.remote.provider).toBe("xfyun-rtasr");
    expect(xfyunPatch.xfyun.appId).toBe("appid123");
    expect(xfyunPatch.xfyun.appIdNonce).toBe("a".repeat(48));
    expect(xfyunPatch.apiKey).toBe("");

    const cleared = buildMobilePatch(
      form({ clearKey: true, clearXfyunAppId: true, clearXfyunApiKey: true }),
      random,
    ) as Record<string, any>;
    expect(cleared.apiKey).toBe("");
    expect(cleared.xfyun).toEqual({ appId: "", apiKey: "" });
  });
});

describe("speech share parsing and import patches", () => {
  test("parses v1/v2 openai and xfyun payloads", () => {
    const ok = parseSpeechShare(share(sharePayload()));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.share.provider).toBe("openai-compatible");
      expect(ok.share.apiKey).toBe("sk-test-12345678");
      expect(ok.share.generatedAt).toBe(1_700_000_000_000);
    }
    const xfyun = parseSpeechShare(
      share(
        sharePayload({
          provider: "xfyun-rtasr",
          endpoint: "ws://rtasr.xfyun.cn/v1/ws",
          model: "rtasr",
          apiKey: "abcdefghijklmnopqrstuvwxyz012345",
          appId: "appid123",
        }),
      ),
    );
    expect(xfyun.ok).toBe(true);
    if (xfyun.ok) expect(xfyun.share.appId).toBe("appid123");
    const v1 = parseSpeechShare(share(sharePayload({ v: 1, appId: undefined }), SPEECH_SHARE_PREFIX_V1));
    expect(v1.ok).toBe(true);
    expect(parseSpeechShare("https://example.com")).toEqual({
      ok: false,
      reason: "not-speech-share",
    });
    expect(parseSpeechShare(share(sharePayload({ v: 3 })))).toEqual({
      ok: false,
      reason: "unsupported-version",
    });
    expect(parseSpeechShare(`${SPEECH_SHARE_PREFIX}%%%`)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(parseSpeechShare(share(sharePayload({ provider: "other" }))).ok).toBe(false);
    expect(
      parseSpeechShare(share(sharePayload({ endpoint: "http://api.example.com/v1", allowInsecure: true }))).ok,
    ).toBe(false);
    const privateHttp = parseSpeechShare(
      share(sharePayload({ endpoint: "http://192.168.1.10:8080/v1", allowInsecure: true })),
    );
    expect(privateHttp.ok).toBe(true);
    expect(
      parseSpeechShare(
        share(
          sharePayload({
            provider: "xfyun-rtasr",
            endpoint: "wss://rtasr.xfyun.cn/v1/ws",
            model: "rtasr",
            appId: "appid123",
            apiKey: "abcdefghijklmnopqrstuvwxyz012345",
          }),
        ),
      ).ok,
    ).toBe(false);
  });

  test("share import patch carries credentials with nonces", () => {
    const parsed = parseSpeechShare(share(sharePayload()));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const random = (bytes: number) => "b".repeat(bytes * 2);
    const patch = buildShareSavePatch(parsed.share, random) as Record<string, any>;
    expect(patch.remote.enabled).toBe(true);
    expect(patch.remote.provider).toBe("openai-compatible");
    expect(patch.apiKey).toBe("sk-test-12345678");
    expect(patch.apiKeyNonce).toBe("b".repeat(48));

    const xf = parseSpeechShare(
      share(
        sharePayload({
          provider: "xfyun-rtasr",
          endpoint: "ws://rtasr.xfyun.cn/v1/ws",
          model: "rtasr",
          apiKey: "abcdefghijklmnopqrstuvwxyz012345",
          appId: "appid123",
        }),
      ),
    );
    expect(xf.ok).toBe(true);
    if (xf.ok) {
      const xpatch = buildShareSavePatch(xf.share, random) as Record<string, any>;
      expect(xpatch.xfyun.appId).toBe("appid123");
      expect(xpatch.xfyun.apiKey).toBe("abcdefghijklmnopqrstuvwxyz012345");
      expect(xpatch.xfyun.appIdNonce).toBe("b".repeat(48));
      expect(xpatch.remote.xfyun.language).toBe("zh");
    }
  });
});

describe("speech payload normalization and errors", () => {
  test("normalizes desktop and mobile settings views", () => {
    const desktop = normalizeSettingsView(
      {
        settings: {
          remote: {
            enabled: true,
            provider: "openai",
            endpoint: "https://e",
            adapter: "openai-compatible",
            model: "whisper-1",
            language: "zh",
          },
        },
        hasKey: true,
        hasAppId: false,
        hasApiKey: false,
      },
      true,
    );
    expect(desktop?.hasKey).toBe(true);
    expect(desktop?.settings.remote.provider).toBe("openai");

    const mobile = normalizeSettingsView(
      {
        settings: {
          remote: {
            enabled: true,
            provider: "openai-compatible",
            endpoint: "https://e",
            model: "whisper-1",
            language: "auto",
            contextPrompt: "p",
            allowInsecure: true,
          },
        },
        readiness: { ready: false, reasons: ["no-credential"], provider: "openai-compatible" },
        credentialState: "unset",
      },
      false,
    );
    expect(mobile?.settings.remote.provider).toBe("openai");
    expect(mobile?.readiness).toBe("missing-credentials");
    expect(mobile?.hasKey).toBe(false);
    expect(normalizeSettingsView({ ok: false }, false)).toBeNull();

    expect(normalizeChannels({ channels: [{ channel: "remote", available: true }] })).toHaveLength(1);
    expect(normalizeChannels({ readiness: {} })).toBeNull();

    const records = normalizeRecords([
      {
        id: "r1",
        createdAt: 1,
        channel: "remote",
        modelId: "rtasr",
        audioBytes: 10,
        textChars: 2,
        elapsedMs: 3,
        caller: "bedcode",
      },
    ]);
    expect(records?.[0].callerTag).toBe("bedcode");
    expect(normalizeRecords("nope")).toBeNull();
  });

  test("error classification and display helpers", () => {
    expect(classifyServiceError("auth-failed: bad key")).toEqual({
      kind: "auth-failed",
      message: "auth-failed: bad key",
    });
    expect(classifyServiceError(new Error("network: offline")).kind).toBe("network");
    expect(classifyServiceError({ kind: "rate-limited", message: "slow" })).toEqual({
      kind: "rate-limited",
      message: "slow",
    });
    expect(classifyServiceError(new Error("boom")).kind).toBe("internal");
    expect(isKnownErrorKind("auth-failed")).toBe(true);
    expect(isNoSpeech("no-speech")).toBe(true);
    expect(readinessLabelKey("missing-credentials")).toBe("readinessMissingCredentials");
    expect(readinessLabelKey("weird")).toBe("channelUnknown");
    expect(focusTargetForError("auth-failed: bad")).toBe("credentials");
    expect(focusTargetForError("clock-unavailable: clock")).toBe("readiness");
    expect(focusTargetForError("capture-already-running")).toBeNull();
    expect(formatBytes(1024)).toBe("1.0 KiB");
    expect(formatBytes(-1)).toBe("—");
    expect(formatElapsed(0)).toBe("—");
    expect(formatElapsed(2400)).toBe("2.4 s");
    expect(formatTimestamp(0)).toBe("—");
  });

  test("share block reasons and error mapping", () => {
    expect(shareBlockedReasonKey(null)).toBe("shareNoConfig");
    const base = normalizeSettingsView(
      {
        settings: {
          remote: {
            enabled: true,
            provider: "openai",
            endpoint: "https://e",
            adapter: "openai-compatible",
            model: "whisper-1",
            language: "auto",
          },
        },
        hasKey: false,
        hasAppId: false,
        hasApiKey: false,
      },
      true,
    );
    expect(shareBlockedReasonKey(base)).toBe("shareNoKey");
    expect(shareBlockedReasonKey({ ...base!, hasKey: true })).toBeNull();
    expect(shareErrorKey("provider-not-configured: x").key).toBe("shareErrorNotConfigured");
    expect(shareErrorKey("invalid-settings: bad").message).toBe("bad");
    expect(shareErrorKey("boom").key).toBe("shareErrorGeneric");
  });
});

describe("speech mobile credential key", () => {
  test("reuses valid keys, replaces corrupt ones and degrades to session", async () => {
    const valid = "cd".repeat(32);
    const stored: { value: string | null } = { value: valid };
    const reused = await resolveCredentialKey(
      async () => stored.value,
      async () => true,
      () => "ab".repeat(32),
    );
    expect(reused).toEqual({ keyHex: valid, persisted: true, replaced: false });
    stored.value = "broken";
    const replaced = await resolveCredentialKey(
      async () => stored.value,
      async () => true,
      () => "ab".repeat(32),
    );
    expect(replaced).toEqual({ keyHex: "ab".repeat(32), persisted: true, replaced: true });
    const session = await resolveCredentialKey(
      async () => null,
      async () => {
        throw new Error("denied");
      },
      () => "ab".repeat(32),
    );
    expect(session.persisted).toBe(false);
  });
});

describe("speech QR encoder", () => {
  test("encodes byte data into a valid QR matrix with finder patterns", () => {
    const matrix = createQrMatrix("hi");
    expect(matrix.version).toBe(1);
    expect(matrix.size).toBe(21);
    expect(matrix.data.length).toBe(21 * 21);
    // 左上定位图案：7x7 边框 + 中心 3x3
    expect(matrix.data[0]).toBe(1);
    expect(matrix.data[6]).toBe(1);
    expect(matrix.data[8 * 21 + 2]).toBe(1);
    expect(matrix.data[3 * 21 + 3]).toBe(1);
    const again = createQrMatrix("hi");
    expect([...again.data]).toEqual([...matrix.data]);
    // 较长的分享 URI 会自动选择更高版本
    const long = createQrMatrix("wasmnest://speech-remote/v2/" + "a".repeat(200));
    expect(long.size).toBeGreaterThan(21);
    expect(long.size).toBe(long.version * 4 + 17);
  });

  test("canvas plan keeps modules crisp and bounded", () => {
    const plan = planQrCanvas(21, 2);
    expect(plan.totalModules).toBe(25);
    expect(plan.cell).toBe(8);
    expect(plan.size).toBe(200);
    expect(plan.cssSize).toBe(100);
    const dense = planQrCanvas(105, 3);
    expect(dense.cssSize).toBeLessThanOrEqual(420);
    expect(planQrCanvas(Number.NaN, 0).totalModules).toBe(25);
  });
});

describe("speech i18n catalogues", () => {
  test("zh-CN and en cover every error kind and stay in sync", () => {
    const zh = MESSAGES["zh-CN"] as Record<string, string>;
    const en = MESSAGES.en as Record<string, string>;
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const kind of [
      "auth-failed",
      "rate-limited",
      "network",
      "provider-error",
      "protocol-mismatch",
      "audio-invalid",
      "audio-too-large",
      "invalid-settings",
      "provider-not-configured",
      "no-channel",
      "audio-unsupported-local",
      "internal",
    ]) {
      expect(zh[`errors.${kind}`]).toBeTruthy();
      expect(en[`errors.${kind}`]).toBeTruthy();
    }
    expect(zh["errors.auth-failed"]).toContain("IP 白名单");
    expect(zh["errors.auth-failed"]).toContain("系统时间");
    expect(en["errors.auth-failed"].toLowerCase()).toContain("whitelist");
    expect(en["errors.rate-limited"].toLowerCase()).toContain("quota");
    expect(zh["errors.network"]).toContain("宿主版本");
    for (const retired of ["xfyunApiSecret", "xfyunDwa", "previewTitle"]) {
      expect(retired in zh).toBe(false);
    }
    expect(normalizeLocale("en-US")).toBe("en");
    expect(translate("zh-CN", "shareExpires", { seconds: 30 })).toBe(
      "二维码将在 30 秒后自动隐藏",
    );
  });
});
