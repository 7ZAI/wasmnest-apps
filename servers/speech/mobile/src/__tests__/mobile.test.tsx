import { expect, open, test } from "nsh/test";

function mobileSettings(overrides: Record<string, any> = {}) {
  return {
    remote: {
      enabled: false,
      provider: "openai-compatible",
      adapter: "openai-compatible",
      endpoint: "",
      model: "whisper-1",
      language: "auto",
      contextPrompt: "",
      allowInsecure: false,
      xfyun: { language: "auto" },
      ...overrides,
    },
  };
}

function mobileView(overrides: Record<string, any> = {}) {
  return {
    settings: mobileSettings(),
    readiness: { ready: false, reasons: ["not-enabled"], provider: "openai-compatible" },
    credentialState: "unset",
    ...overrides,
  };
}

function base64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let latin = "";
  for (const byte of bytes) latin += String.fromCharCode(byte);
  return btoa(latin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function shareUri(payload: Record<string, unknown>): string {
  return `wasmnest://speech-remote/v2/${base64Url(JSON.stringify(payload))}`;
}

function sharePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 2,
    provider: "openai-compatible",
    adapter: "openai-compatible",
    endpoint: "https://api.example.com/v1/audio/transcriptions",
    model: "whisper-1",
    language: "zh",
    contextPrompt: "",
    apiKey: "sk-share-12345678",
    appId: "",
    allowInsecure: false,
    generatedAt: 1,
    ...overrides,
  };
}

function makeHost(overrides: Record<string, any> = {}) {
  const state: Record<string, any> = {
    view: mobileView(),
    storage: {} as Record<string, string>,
    failStorageWrite: false,
    failSettingsSet: false,
    cryptoInitResponse: { ok: true, initialized: true },
    records: [] as unknown[],
    ...overrides,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.storage.get": (data: any) => state.storage[data.key] ?? null,
    "app.storage.set": (data: any) => {
      if (state.failStorageWrite) throw new Error("storage denied");
      state.storage[data.key] = data.value;
      return { ok: true };
    },
    "app.invoke": (data: any) => {
      const command = data?.command;
      const args = data?.args ?? {};
      switch (command) {
        case "speech.crypto-init":
          return state.cryptoInitResponse;
        case "speech.settings-get":
          return state.view;
        case "speech.channels-probe":
          return {
            readiness: state.view.readiness,
            credentialState: state.view.credentialState,
          };
        case "speech.records-list":
          return state.records;
        case "speech.settings-set": {
          if (state.failSettingsSet) throw new Error("internal: settings write failed");
          const provider = args.remote?.provider ?? state.view.settings.remote.provider;
          const ready =
            args.apiKey === "" || args.xfyun?.apiKey === ""
              ? false
              : Boolean(args.apiKey) ||
                Boolean(args.xfyun?.apiKey) ||
                state.view.credentialState === "set";
          state.view = {
            settings: mobileSettings({
              enabled: args.remote?.enabled ?? state.view.settings.remote.enabled,
              provider,
              endpoint: args.remote?.endpoint ?? state.view.settings.remote.endpoint,
              model: args.remote?.model ?? state.view.settings.remote.model,
              language: args.remote?.language ?? state.view.settings.remote.language,
              contextPrompt: args.remote?.contextPrompt ?? "",
              allowInsecure: args.allowInsecure === true,
            }),
            readiness: {
              ready,
              reasons: ready ? [] : ["no-credential"],
              provider,
            },
            credentialState: ready ? "set" : "unset",
          };
          return { ok: true, ...state.view };
        }
        default:
          throw new Error(`unexpected command: ${command}`);
      }
    },
  };
  return {
    state,
    host: {
      params: {
        appId: "com.wasmnest.speech",
        uiContract: "nsh-ui/1",
        initialRoute: "/",
        locale: "zh-CN",
        theme: { preset: "default", mode: "system", resolved: "light" },
        platform: "android",
        surface: "main",
        contribution: false,
        appsControl: false,
        assets: ["icon.svg"],
      },
      handlers,
    },
  };
}

function callsOf(app: any, command: string) {
  return app.host.calls().filter((call: any) => call.name === "app.invoke" && call.data?.command === command);
}

test("mobile initializes credential key first and shows mobile-only surface", async () => {
  const { state, host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-remote");
  await app.waitUntil(() => !app.shows("id:speech-loading"));
  expect(app.shows("id:speech-local-unavailable")).toBe(true);
  expect(app.shows("id:speech-import")).toBe(true);
  expect(app.shows("id:speech-test")).toBe(true);
  expect(app.shows("id:speech-diagnostics")).toBe(false);
  expect(app.texts().some((text) => text.includes("当前平台不支持页内测试录音"))).toBe(true);

  const init = callsOf(app, "speech.crypto-init");
  expect(init.length).toBe(1);
  expect(String(init[0].data.args.keyHex).length).toBe(64);
  expect(state.storage["speech.credential-key.v1"]).toBe(init[0].data.args.keyHex);
  // crypto-init 先于 settings-get
  const order = app.host.calls().map((call: any) => call.data?.command);
  expect(order.indexOf("speech.crypto-init")).toBeLessThan(order.indexOf("speech.settings-get"));
});

test("mobile save sends remote-only patch with nonces and updates readiness", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-remote");
  await app.waitUntil(() => !app.shows("id:speech-loading"));
  await app.press("id:speech-remote-enabled");
  await app.type("id:speech-endpoint", "https://api.example.com/v1/audio/transcriptions");
  await app.type("id:speech-api-key", "sk-test-12345678");
  await app.press("id:speech-save");
  await app.waitFor("id:speech-save-status");
  const patch = callsOf(app, "speech.settings-set")[0].data.args;
  expect(patch.remote.provider).toBe("openai-compatible");
  expect(patch.remote.enabled).toBe(true);
  expect(patch.apiKey).toBe("sk-test-12345678");
  expect(String(patch.apiKeyNonce).length).toBe(48);
  expect(patch.allowInsecure).toBe(false);
  await app.waitUntil(() => app.texts().some((text) => text.includes("就绪")));
});

test("mobile xfyun save requires credentials and sends appId/apiKey nonces", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-remote");
  await app.waitUntil(() => !app.shows("id:speech-loading"));
  await app.press("id:speech-provider-xfyun");
  await app.press("id:speech-remote-enabled");
  await app.press("id:speech-save");
  await app.waitFor("id:speech-form-error");
  expect(app.texts().some((text) => text.includes("APPID"))).toBe(true);
  expect(callsOf(app, "speech.settings-set").length).toBe(0);

  await app.type("id:speech-xfyun-appid", "appid123");
  await app.type("id:speech-xfyun-apikey", "k".repeat(32));
  await app.press("id:speech-save");
  await app.waitFor("id:speech-save-status");
  const patch = callsOf(app, "speech.settings-set")[0].data.args;
  expect(patch.remote.provider).toBe("xfyun-rtasr");
  expect(patch.xfyun.appId).toBe("appid123");
  expect(patch.xfyun.apiKey).toBe("k".repeat(32));
  expect(String(patch.xfyun.appIdNonce).length).toBe(48);
  expect(String(patch.xfyun.apiKeyNonce).length).toBe(48);
});

test("mobile refuses http public endpoint and requires explicit insecure confirmation", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-remote");
  await app.waitUntil(() => !app.shows("id:speech-loading"));
  await app.press("id:speech-remote-enabled");
  await app.type("id:speech-endpoint", "http://api.example.com/v1");
  await app.type("id:speech-api-key", "sk-test-12345678");
  await app.press("id:speech-save");
  await app.waitFor("id:speech-form-error");
  expect(app.texts().some((text) => text.includes("必须使用 https://"))).toBe(true);
  expect(callsOf(app, "speech.settings-set").length).toBe(0);
});

test("mobile pastes a share link, previews it and imports with credentials", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-import");
  await app.press("id:speech-import-scan");
  await app.waitFor("id:speech-scan-unavailable");
  expect(app.texts().some((text) => text.includes("暂不支持扫码导入"))).toBe(true);

  await app.type("id:speech-import-input", shareUri(sharePayload()));
  await app.press("id:speech-import-parse");
  await app.waitFor("id:speech-import-preview");
  expect(app.texts()).toContain("https://api.example.com/v1/audio/transcriptions");
  expect(app.texts().some((text) => text.includes("包含，导入后自动保存"))).toBe(true);

  await app.press("id:speech-import-confirm");
  await app.waitFor("id:speech-imported");
  expect(app.shows("id:speech-import-preview")).toBe(false);
  const patch = callsOf(app, "speech.settings-set")[0].data.args;
  expect(patch.remote.enabled).toBe(true);
  expect(patch.remote.provider).toBe("openai-compatible");
  expect(patch.apiKey).toBe("sk-share-12345678");
  expect(String(patch.apiKeyNonce).length).toBe(48);
});

test("mobile import cancel, invalid payload and backend failure are visible", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-import");
  await app.type("id:speech-import-input", shareUri(sharePayload()));
  await app.press("id:speech-import-parse");
  await app.waitFor("id:speech-import-preview");
  await app.press("id:speech-import-cancel");
  await app.waitUntil(() => !app.shows("id:speech-import-preview"));

  await app.clear("id:speech-import-input");
  await app.type("id:speech-import-input", "https://example.com/not-a-share");
  await app.press("id:speech-import-parse");
  await app.waitFor("id:speech-import-error");
  expect(app.texts().some((text) => text.includes("不是有效的语音配置二维码"))).toBe(true);
});

test("mobile credentials init failure and storage fallback are visible", async () => {
  const { host } = makeHost({
    cryptoInitResponse: { ok: false, error: { kind: "internal", message: "bad key" } },
  });
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-credential-init-error");
  expect(app.texts().some((text) => text.includes("凭据密钥初始化失败"))).toBe(true);

  const fallback = makeHost({ failStorageWrite: true });
  const app2 = await open("../../App.tsx", {
    host: fallback.host,
    width: 390,
    height: 844,
    platform: "android",
  });
  await app2.waitFor("id:speech-key-not-persisted");
  expect(app2.texts().some((text) => text.includes("本次运行有效"))).toBe(true);
});

test("mobile readiness reflects probe reasons and channel badge", async () => {
  const { host } = makeHost({
    view: mobileView({
      settings: mobileSettings({
        enabled: true,
        provider: "openai-compatible",
        endpoint: "https://api.example.com/v1/audio/transcriptions",
      }),
      readiness: { ready: false, reasons: ["no-credential"], provider: "openai-compatible" },
      credentialState: "unset",
    }),
  });
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-remote");
  await app.waitUntil(() => !app.shows("id:speech-loading"));
  expect(app.texts().some((text) => text.includes("凭据缺失"))).toBe(true);
  expect(app.texts().some((text) => text.includes("远端 · 不可用"))).toBe(true);
});
test("mobile status card exposes readiness probe and local-unavailable note", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-status");
  expect(app.shows("id:speech-probe")).toBe(true);
  expect(app.shows("id:speech-readiness")).toBe(true);
  expect(app.shows("id:speech-local-unavailable")).toBe(true);
  const before = callsOf(app, "speech.channels-probe").length;
  await app.press("id:speech-probe");
  await app.waitUntil(() => callsOf(app, "speech.channels-probe").length > before);
});

test("mobile records render as cards with metadata labels", async () => {
  const { host } = makeHost({
    records: [
      {
        id: "r1",
        createdAt: 1700000000000,
        channel: "remote",
        provider: "openai-compatible",
        modelId: "whisper-1",
        language: "zh",
        audioBytes: 1024,
        textChars: 12,
        elapsedMs: 1200,
        callerTag: "bedcode",
      },
    ],
  });
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-record-r1");
  expect(app.shows("id:speech-records")).toBe(true);
  expect(app.texts().some((text) => text.includes("whisper-1"))).toBe(true);
  expect(app.texts()).toContain("调用方");
  expect(app.texts()).toContain("bedcode");
});

test("mobile import backend failure keeps preview and shows explicit error", async () => {
  const { state, host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:speech-import");
  state.failSettingsSet = true;
  await app.type("id:speech-import-input", shareUri(sharePayload()));
  await app.press("id:speech-import-parse");
  await app.waitFor("id:speech-import-preview");
  await app.press("id:speech-import-confirm");
  await app.waitFor("id:speech-import-error");
  expect(app.shows("id:speech-import-preview")).toBe(true);
  expect(app.texts().some((text) => text.includes("内部错误"))).toBe(true);
});
