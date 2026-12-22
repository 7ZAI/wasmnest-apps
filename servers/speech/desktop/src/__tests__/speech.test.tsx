import { expect, open, test } from "nsh/test";

function desktopSettings(overrides: Record<string, any> = {}) {
  return {
    remote: {
      enabled: false,
      provider: "openai",
      endpoint: "",
      adapter: "openai-compatible",
      model: "whisper-1",
      language: "auto",
      ...overrides,
    },
  };
}

function desktopView(overrides: Record<string, any> = {}) {
  return {
    settings: desktopSettings(),
    hasKey: false,
    hasAppId: false,
    hasApiKey: false,
    ...overrides,
  };
}

function makeHost(overrides: Record<string, any> = {}) {
  const state: Record<string, any> = {
    view: desktopView(),
    channels: [] as unknown[],
    records: [] as unknown[],
    share: {
      uri: "wasmnest://speech-remote/v2/AAAA",
      provider: "openai-compatible",
      endpoint: "https://api.example.com/v1/audio/transcriptions",
      model: "whisper-1",
      language: "zh",
      insecureHttp: false,
      generatedAt: 1,
    },
    shareError: null as Error | null,
    captureStart: { provider: "xfyun-rtasr", sessionState: "streaming", sessionId: "s1" },
    capturePulls: [] as unknown[],
    captureStop: { jobId: "j1", state: "running", channel: "remote", provider: "xfyun-rtasr", modelId: "rtasr", elapsedMs: 0 },
    jobResult: { jobId: "j1", state: "completed", channel: "remote", provider: "xfyun-rtasr", modelId: "rtasr", elapsedMs: 1200, text: "完成结果", audioBytes: 1280 },
    failSettings: false as boolean,
    ...overrides,
  };
  let pullIndex = 0;
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.invoke": (data: any) => {
      const command = data?.command;
      const args = data?.args ?? {};
      switch (command) {
        case "speech.settings-get":
          if (state.failSettings) {
            throw Object.assign(
              new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r1" })),
              { code: "ERR_NSH_HOST_ERROR" },
            );
          }
          return state.view;
        case "speech.settings-set": {
          const provider = args.remote?.provider ?? state.view.settings.remote.provider;
          const nextSettings = desktopSettings({
            ...state.view.settings.remote,
            ...(args.remote ?? {}),
            provider,
          });
          const hasKey = args.apiKey === "" ? false : Boolean(args.apiKey) || state.view.hasKey;
          const hasAppId = args.xfyun?.appId === "" ? false : Boolean(args.xfyun?.appId) || state.view.hasAppId;
          const hasApiKey = args.xfyun?.apiKey === "" ? false : Boolean(args.xfyun?.apiKey) || state.view.hasApiKey;
          state.view = { settings: nextSettings, hasKey, hasAppId, hasApiKey };
          return state.view;
        }
        case "speech.channels-probe":
          return { channels: state.channels };
        case "speech.records-list":
          return state.records;
        case "speech.share-create":
          if (state.shareError) throw state.shareError;
          return state.share;
        case "speech.capture-start":
          return state.captureStart;
        case "speech.capture-pull": {
          const pulls = state.capturePulls;
          if (pulls.length === 0) {
            return { bytes: 0, level: null, truncated: false, provider: "xfyun-rtasr", sessionState: "streaming" };
          }
          const item = pulls[Math.min(pullIndex, pulls.length - 1)];
          pullIndex += 1;
          return item;
        }
        case "speech.capture-stop":
          return state.captureStop;
        case "speech.capture-abort":
          return true;
        case "speech.job-result":
          return state.jobResult;
        case "speech.job-cancel":
          return { ok: true };
        case "speech.replay-retry":
          return state.jobResult;
        case "speech.replay-clear":
          return { cleared: true };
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
        platform: "linux",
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

test("desktop loads settings, probe and records with remote-only surface", async () => {
  const { host } = makeHost({
    channels: [{ channel: "remote", available: true, readiness: "ready" }],
    records: [
      {
        id: "r1",
        createdAt: 1700000000000,
        channel: "remote",
        provider: "xfyun-rtasr",
        modelId: "rtasr",
        audioBytes: 1024,
        textChars: 12,
        elapsedMs: 2400,
        errorKind: "network",
        callerTag: "bedcode",
      },
      {
        id: "r2",
        createdAt: 1700000001000,
        channel: "remote",
        provider: "xfyun-rtasr",
        modelId: "rtasr",
        audioBytes: 2048,
        textChars: 0,
        elapsedMs: 1200,
        errorKind: "no-speech",
      },
    ],
  });
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-remote");
  expect(app.texts()).toContain("语音识别服务");
  expect(callsOf(app, "speech.settings-get").length).toBe(1);
  expect(callsOf(app, "speech.channels-probe").length).toBe(1);
  expect(callsOf(app, "speech.records-list").length).toBe(1);
  expect(app.texts().some((text) => text.includes("远端 · 可用"))).toBe(true);
  await app.waitFor("id:speech-record-r1");
  expect(app.texts().some((text) => text.includes("rtasr"))).toBe(true);
  expect(app.texts()).toContain("network");
  await app.waitFor("id:speech-record-r2");
  expect(app.texts()).toContain("未检测到语音");
  expect(app.texts().some((text) => text.includes("未检测到语音"))).toBe(true);
  expect(app.shows("id:speech-diagnostics")).toBe(true);
  expect(app.shows("id:speech-import")).toBe(false);
});

test("settings validation and save for xfyun and openai", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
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
  const first = callsOf(app, "speech.settings-set")[0].data.args;
  expect(first.remote.provider).toBe("xfyun-rtasr");
  expect(first.remote.enabled).toBe(true);
  expect(first.xfyun).toMatchObject({ appId: "appid123", apiKey: "k".repeat(32) });

  await app.press("id:speech-provider-openai");
  await app.waitUntil(() => app.texts().some((text) => text.includes("OpenAI 兼容")));
  await app.type("id:speech-endpoint", "https://api.example.com/v1/audio/transcriptions");
  await app.press("id:speech-save");
  await app.waitFor("id:speech-form-error");
  expect(app.texts().some((text) => text.includes("API Key"))).toBe(true);
  await app.type("id:speech-api-key", "sk-test-12345678");
  await app.press("id:speech-save");
  await app.waitUntil(() => callsOf(app, "speech.settings-set").length === 2);
  const second = callsOf(app, "speech.settings-set")[1].data.args;
  expect(second.remote.provider).toBe("openai");
  expect(second.apiKey).toBe("sk-test-12345678");
});

test("load failure is visible and refresh recovers", async () => {
  const { state, host } = makeHost({ failSettings: true });
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-error");
  expect(app.texts().some((text) => text.includes("ERR_PERMISSION_DENIED"))).toBe(true);
  state.failSettings = false;
  state.view = desktopView({
    settings: desktopSettings({
      enabled: true,
      provider: "openai",
      endpoint: "https://api.example.com/v1/audio/transcriptions",
    }),
    hasKey: true,
  });
  await app.press("id:speech-refresh");
  await app.waitFor("id:speech-api-key-clear");
  expect(app.shows("id:speech-error")).toBe(false);
});

test("share requires confirmation, renders QR, counts down 60s and closes", async () => {
  const { host } = makeHost({
    view: desktopView({
      settings: desktopSettings({
        enabled: true,
        provider: "openai",
        endpoint: "https://api.example.com/v1/audio/transcriptions",
      }),
      hasKey: true,
    }),
  });
  const app = await open("../../App.tsx", {
    host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-remote");
  await app.press("id:speech-share-create");
  await app.waitFor("id:speech-share-confirm-box");
  expect(app.texts().some((text) => text.includes("二维码含凭据"))).toBe(true);
  await app.press("id:speech-share-confirm");
  await app.waitFor("id:speech-share-qr");
  expect(callsOf(app, "speech.share-create").length).toBe(1);
  expect(app.texts().some((text) => text.includes("二维码将在 60 秒后自动隐藏"))).toBe(true);

  await app.clock!.runFor(10_000);
  await app.waitUntil(() => app.texts().some((text) => text.includes("二维码将在 50 秒后自动隐藏")));

  await app.clock!.runFor(51_000);
  await app.waitUntil(() => !app.shows("id:speech-share-qr"));
  expect(app.shows("id:speech-share-confirm")).toBe(false);
});

test("share close hides immediately and share errors are explicit", async () => {
  const readyView = desktopView({
    settings: desktopSettings({
      enabled: true,
      provider: "openai",
      endpoint: "https://api.example.com/v1/audio/transcriptions",
    }),
    hasKey: true,
  });
  const okHost = makeHost({ view: readyView });
  const app = await open("../../App.tsx", { host: okHost.host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-remote");
  await app.press("id:speech-share-create");
  await app.waitFor("id:speech-share-confirm");
  await app.press("id:speech-share-confirm");
  await app.waitFor("id:speech-share-qr");
  await app.press("id:speech-share-close");
  await app.waitUntil(() => !app.shows("id:speech-share-qr"));

  const failHost = makeHost({
    view: readyView,
    shareError: new Error("provider-not-configured: remote key missing"),
  });
  const app2 = await open("../../App.tsx", { host: failHost.host, width: 1200, height: 900, platform: "linux" });
  await app2.waitFor("id:speech-remote");
  await app2.press("id:speech-share-create");
  await app2.waitFor("id:speech-share-confirm");
  await app2.press("id:speech-share-confirm");
  await app2.waitFor("id:speech-share-error");
  expect(app2.texts().some((text) => text.includes("当前远端配置不完整"))).toBe(true);
  expect(app2.shows("id:speech-share-qr")).toBe(false);
});

test("share is blocked with a reason when config is incomplete", async () => {
  const { host } = makeHost({
    view: desktopView({
      settings: desktopSettings({
        enabled: true,
        provider: "openai",
        endpoint: "https://api.example.com/v1/audio/transcriptions",
      }),
      hasKey: false,
    }),
  });
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-share-blocked");
  expect(app.texts().some((text) => text.includes("请先保存 API Key 再分享"))).toBe(true);
  expect(app.enabled("id:speech-share-create")).toBe(false);
});

test("capture poll starts, streams partial text and stops into a job", async () => {
  const { state, host } = makeHost();
  state.capturePulls = [
    {
      bytes: 1280,
      level: { rms: 0.5, peak: 0.8, windowSamples: 1 },
      truncated: false,
      provider: "xfyun-rtasr",
      sessionState: "streaming",
      seq: 1,
      partialText: "你好世界",
      committedText: "你好",
      tentativeText: "世界",
    },
  ];
  const app = await open("../../App.tsx", {
    host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-diagnostics");
  await app.press("id:speech-record-start");
  await app.waitFor("id:speech-record-stop");
  expect(callsOf(app, "speech.capture-start").length).toBe(1);

  await app.clock!.runFor(120);
  await app.waitFor("id:speech-committed-text");
  const firstPulls = callsOf(app, "speech.capture-pull").length;
  await app.waitFor("id:speech-record-stop");
  await app.clock!.runFor(120);
  await app.waitUntil(() => callsOf(app, "speech.capture-pull").length > firstPulls);
  expect(callsOf(app, "speech.capture-pull").length).toBeGreaterThanOrEqual(2);
  expect(app.texts()).toContain("你好");
  expect(app.texts()).toContain("世界");
  expect(app.texts().some((text) => text.includes("识别中") || text.includes("streaming"))).toBe(true);
  expect(app.texts().some((text) => text.includes("已采集"))).toBe(true);

  await app.press("id:speech-record-stop");
  await app.waitFor("id:speech-job");
  expect(callsOf(app, "speech.capture-stop").length).toBe(1);
  await app.waitFor("id:speech-result");
  expect(app.texts()).toContain("完成结果");
  expect(app.texts()).toContain("rtasr");
  expect(app.shows("id:speech-record-stop")).toBe(false);
});

test("auto-finished capture keeps complete job metadata and rejects incomplete ones", async () => {
  const finished = {
    jobId: "j-auto",
    state: "completed",
    channel: "remote",
    provider: "xfyun-rtasr",
    modelId: "rtasr",
    language: "zh",
    text: "自动收尾的转写",
    elapsedMs: 4321,
    audioBytes: 8192,
  };
  const okHost = makeHost();
  okHost.state.jobResult = finished;
  okHost.state.capturePulls = [
    {
      bytes: 8192,
      level: null,
      truncated: false,
      ...finished,
      autoFinished: true,
    },
  ];
  const app = await open("../../App.tsx", {
    host: okHost.host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-diagnostics");
  await app.press("id:speech-record-start");
  await app.waitFor("id:speech-record-stop");
  await app.clock!.runFor(150);
  await app.waitFor("id:speech-job");
  expect(app.texts()).toContain("自动收尾的转写");
  expect(app.texts().some((text) => text.includes("rtasr"))).toBe(true);
  expect(app.shows("id:speech-record-stop")).toBe(false);

  const badHost = makeHost();
  badHost.state.capturePulls = [
    {
      bytes: 1280,
      level: null,
      truncated: false,
      jobId: "j-incomplete",
      state: "completed",
      autoFinished: true,
    },
  ];
  const app2 = await open("../../App.tsx", {
    host: badHost.host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app2.waitFor("id:speech-diagnostics");
  await app2.press("id:speech-record-start");
  await app2.waitFor("id:speech-record-stop");
  await app2.clock!.runFor(150);
  await app2.waitFor("id:speech-error");
  expect(app2.texts().some((text) => text.includes("incomplete job metadata"))).toBe(true);
  expect(app2.shows("id:speech-job")).toBe(false);
  expect(app2.shows("id:speech-record-stop")).toBe(false);
});

test("failed capture stops pulling, calls capture-stop and shows partial text", async () => {
  const failedJob = {
    jobId: "j-failed",
    state: "failed",
    channel: "remote",
    provider: "xfyun-rtasr",
    modelId: "rtasr",
    partialText: "今天天气",
    elapsedMs: 1200,
    audioBytes: 1280,
    error: { kind: "network", message: "connection lost" },
  };
  const { state, host } = makeHost({ captureStop: failedJob, jobResult: failedJob });
  state.capturePulls = [
    {
      bytes: 1280,
      level: null,
      truncated: false,
      provider: "xfyun-rtasr",
      sessionState: "failed",
      partialText: "今天天气",
      seq: 1,
      error: { kind: "network", message: "connection lost" },
    },
  ];
  const app = await open("../../App.tsx", {
    host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-diagnostics");
  await app.press("id:speech-record-start");
  await app.waitFor("id:speech-record-stop");
  await app.clock!.runFor(150);
  await app.waitFor("id:speech-job");
  expect(callsOf(app, "speech.capture-stop").length).toBe(1);
  expect(app.shows("id:speech-record-stop")).toBe(false);
  expect(app.texts().some((text) => text.includes("今天天气"))).toBe(true);
  expect(app.texts().some((text) => text.includes("失败"))).toBe(true);
  const pullsBefore = callsOf(app, "speech.capture-pull").length;
  await app.clock!.runFor(500);
  expect(callsOf(app, "speech.capture-pull").length).toBe(pullsBefore);
});

test("discard aborts capture and setActive(false) pauses polling", async () => {
  const { state, host } = makeHost();
  state.capturePulls = [
    {
      bytes: 1280,
      level: { rms: 0.2, peak: 0.4, windowSamples: 1 },
      truncated: false,
      provider: "xfyun-rtasr",
      sessionState: "streaming",
      seq: 1,
    },
  ];
  const app = await open("../../App.tsx", {
    host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-diagnostics");
  await app.press("id:speech-record-start");
  await app.waitFor("id:speech-record-stop");
  await app.clock!.runFor(100);
  const beforePause = callsOf(app, "speech.capture-pull").length;
  expect(beforePause).toBeGreaterThanOrEqual(1);

  await app.host.send("setActive", { active: false });
  await app.clock!.runFor(500);
  expect(callsOf(app, "speech.capture-pull").length).toBe(beforePause);

  await app.host.send("setActive", { active: true });
  await app.clock!.runFor(100);
  expect(callsOf(app, "speech.capture-pull").length).toBeGreaterThan(beforePause);

  await app.press("id:speech-record-abort");
  await app.waitUntil(() => callsOf(app, "speech.capture-abort").length === 1);
  expect(app.shows("id:speech-record-start")).toBe(true);
});

test("locale event switches copy to English", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-remote");
  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Speech Service");
  expect(app.texts()).toContain("Refresh");
});
test("desktop records render as a table with headers and per-row metadata", async () => {
  const { host } = makeHost({
    channels: [{ channel: "remote", available: true, readiness: "ready" }],
    records: [
      {
        id: "r1",
        createdAt: 1700000000000,
        channel: "remote",
        provider: "xfyun-rtasr",
        modelId: "rtasr",
        audioBytes: 1024,
        textChars: 12,
        elapsedMs: 2400,
        errorKind: "network",
      },
    ],
  });
  const app = await open("../../App.tsx", { host, width: 1200, height: 900, platform: "linux" });
  await app.waitFor("id:speech-records");
  await app.waitFor("id:speech-record-r1");
  for (const header of ["时间", "供应商", "模型", "字节", "字符", "耗时"]) {
    expect(app.texts()).toContain(header);
  }
  expect(app.texts().some((text) => text.includes("rtasr"))).toBe(true);
  expect(app.texts()).toContain("network");
});

test("recording shows capture level stats and recording badge", async () => {
  const { state, host } = makeHost();
  state.capturePulls = [
    {
      bytes: 2048,
      level: { rms: 0.42, peak: 0.7, windowSamples: 1 },
      truncated: false,
      provider: "xfyun-rtasr",
      sessionState: "streaming",
      seq: 1,
      partialText: "你好",
    },
  ];
  const app = await open("../../App.tsx", {
    host,
    width: 1200,
    height: 900,
    platform: "linux",
    clock: {},
  });
  await app.waitFor("id:speech-diagnostics");
  await app.press("id:speech-record-start");
  await app.waitFor("id:speech-record-stop");
  expect(app.shows("id:speech-recording-tag")).toBe(true);
  await app.clock!.runFor(120);
  await app.waitFor("id:speech-capture-stats");
  expect(app.texts().some((text) => text.includes("已采集"))).toBe(true);
  expect(app.texts().some((text) => text.includes("电平"))).toBe(true);
});
