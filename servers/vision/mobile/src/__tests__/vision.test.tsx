import { expect, open, test } from "nsh/test";
import {
  MOBILE_PARAMS,
  PEER_IMAGE,
  mobileProbeView,
  mobileSettingsView,
  record,
} from "../../../shared/__tests__/fixtures";

type InvokeCall = { command: string; args: any };

function makeHost(overrides: Record<string, unknown> = {}) {
  const storage: Record<string, unknown> = {};
  const state = {
    settingsView: mobileSettingsView() as any,
    probeView: mobileProbeView() as any,
    records: [record()] as any[],
    calls: [] as InvokeCall[],
    storageSetCalls: [] as any[],
    pick: {
      ok: true,
      mime: PEER_IMAGE.mime,
      dataBase64: PEER_IMAGE.dataBase64,
      bytes: PEER_IMAGE.bytes,
    } as any,
    recognize: {
      ok: true,
      jobId: "vj-m",
      state: "completed",
      text: "一只猫",
      model: "qwen-vl-max-latest",
      elapsedMs: 120,
      imageBytes: 12,
    } as any,
    failStorageSet: false as boolean,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.storage.get": (data: any) => storage[data.key] ?? null,
    "app.storage.set": (data: any) => {
      if (state.failStorageSet) {
        throw Object.assign(
          new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r-1" })),
          { code: "ERR_NSH_HOST_ERROR" },
        );
      }
      state.storageSetCalls.push(data);
      storage[data.key] = data.value;
      return { ok: true };
    },
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = data?.args;
      state.calls.push({ command, args });
      switch (command) {
        case "vision.crypto-init":
          return { ok: true };
        case "vision.settings-get":
          return state.settingsView;
        case "vision.settings-set": {
          const patch = args as any;
          const next = {
            ...state.settingsView,
            settings: {
              ...state.settingsView.settings,
              ...(patch.mode ? { mode: patch.mode } : {}),
              remote: { ...state.settingsView.settings.remote, ...(patch.remote ?? {}) },
            },
          };
          if (patch.apiKey === "") next.credentialState = "unset";
          else if (typeof patch.apiKey === "string" && patch.apiKey) next.credentialState = "set";
          next.readiness = next.settings.remote.enabled ? "ready" : "not-enabled";
          state.settingsView = next;
          return next;
        }
        case "vision.channels-probe":
          return state.probeView;
        case "vision.records-list":
          return { ok: true, records: state.records };
        case "vision.pick-image":
          return state.pick;
        case "vision.recognize-remote":
          return state.recognize;
        default:
          throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND" })), {
            code: "ERR_NSH_HOST_ERROR",
          });
      }
    },
    ...overrides,
  };
  return { state, storage, host: { params: MOBILE_PARAMS, handlers } };
}

async function openMobile(overrides: Record<string, unknown> = {}) {
  const harness = makeHost(overrides);
  const app = await open("../../App.tsx", {
    host: harness.host,
    width: 390,
    height: 844,
    platform: "android",
  });
  return { ...harness, app };
}

test("mobile initializes the credential key, then loads settings, probe and records", async () => {
  const { app, state, storage } = await openMobile();
  await app.waitFor("id:vision-remote-card");
  await app.waitFor("id:vision-readiness");
  await app.waitFor("id:vision-header-readiness");
  await app.waitFor("id:vision-probe-endpoint");
  expect(app.shows("id:vision-refresh")).toBe(false);
  expect(app.texts()).toContain("图像识别服务");
  expect(app.texts()).toContain("移动端不支持本地识别");
  expect(app.texts()).toContain("就绪");
  expect(app.shows("id:vision-local-card")).toBe(false);
  expect(app.shows("id:vision-mode-card")).toBe(false);

  const provider = app.layout("id:vision-provider-trigger")!;
  const maxTokens = app.layout("id:vision-max-tokens")!;
  expect(maxTokens.y).toBeGreaterThan(provider.y);
  expect(maxTokens.x).toBe(provider.x);
  const remoteCard = app.layout("id:vision-remote-card")!;
  const saveButton = app.layout("id:vision-save")!;
  expect(saveButton.y).toBeGreaterThan(provider.y);
  expect(saveButton.y).toBeLessThan(remoteCard.y + remoteCard.height);
  await app.waitFor("id:vision-record-vj-1");
  await app.waitFor("id:vision-record-status-vj-1");

  const init = state.calls.find((call) => call.command === "vision.crypto-init");
  expect(init).toBeDefined();
  expect(init?.args.keyHex).toMatch(/^[0-9a-f]{64}$/);
  expect(storage["com.wasmnest.vision.credential-key.v1"]).toBe(init?.args.keyHex);
  expect(state.calls.map((call) => call.command)).toContain("vision.settings-get");
  expect(state.calls.map((call) => call.command)).toContain("vision.channels-probe");
  expect(state.calls.map((call) => call.command)).toContain("vision.records-list");

  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Image Recognition");
});

test("mobile save attaches nonceHex for a new key and omits it when clearing", async () => {
  const { app, state } = await openMobile();
  await app.waitFor("id:vision-remote-card");
  await app.type("id:vision-api-key", "sk-mobile");
  await app.press("id:vision-save");
  await app.waitFor("id:vision-saved");
  const save = state.calls.find((call) => call.command === "vision.settings-set");
  expect(save?.args.apiKey).toBe("sk-mobile");
  expect(save?.args.nonceHex).toMatch(/^[0-9a-f]{48}$/);
  expect(save?.args.mode).toBe("remote-only");
  expect(save?.args.local).toBeUndefined();

  await app.press("id:vision-clear-api-key");
  await app.press("id:vision-save");
  await app.waitUntil(
    () =>
      state.calls.filter((call) => call.command === "vision.settings-set").length >= 2,
  );
  const saves = state.calls.filter((call) => call.command === "vision.settings-set");
  expect(saves[1].args.apiKey).toBe("");
  expect(saves[1].args.nonceHex).toBeUndefined();
});

test("mobile pick image failure points at the unavailable host picker", async () => {
  const { app, state } = await openMobile();
  state.pick = {
    ok: false,
    error: {
      kind: "pick-unavailable",
      message: "system file picker is not wired on the Android NSH host yet",
    },
  };
  await app.waitFor("id:vision-test-card");
  await app.press("id:vision-pick-image");
  await app.waitFor("id:vision-error");
  expect(app.texts().some((text) => text.includes("没有可用的图片选择器"))).toBe(true);
  expect(app.texts().some((text) => text.includes("system file picker is not wired"))).toBe(true);
});

test("mobile test recognition calls recognize-remote once and shows the result", async () => {
  const { app, state } = await openMobile();
  await app.waitFor("id:vision-test-card");
  await app.press("id:vision-pick-image");
  await app.waitFor("id:vision-image-info");
  await app.type("id:vision-prompt", "描述");
  await app.press("id:vision-recognize");
  await app.waitFor("id:vision-result");
  expect(app.texts()).toContain("一只猫");
  expect(app.texts().some((text) => text.includes("通道 remote"))).toBe(true);

  const call = state.calls.find((item) => item.command === "vision.recognize-remote");
  expect(call?.args).toMatchObject({
    image: { mime: "image/png", dataBase64: "iVBORw0KGgo=" },
    prompt: "描述",
    callerTag: "vision-service-page",
  });
  expect(state.calls.some((item) => item.command === "vision.recognize-result")).toBe(false);
});

test("mobile recognition failure payload maps to its i18n copy", async () => {
  const { app, state } = await openMobile();
  state.recognize = {
    ok: false,
    state: "failed",
    error: { kind: "local-unavailable-on-mobile", message: "mobile has no local vision" },
  };
  await app.waitFor("id:vision-test-card");
  await app.press("id:vision-pick-image");
  await app.waitFor("id:vision-image-info");
  await app.press("id:vision-recognize");
  await app.waitFor("id:vision-error");
  expect(app.texts().some((text) => text.includes("本地通道不可用"))).toBe(true);
});

test("mobile storage failure degrades to a session-only credential key", async () => {
  const harness = makeHost();
  harness.state.failStorageSet = true;
  const app = await open("../../App.tsx", {
    host: harness.host,
    width: 390,
    height: 844,
    platform: "android",
  });
  await app.waitFor("id:vision-key-session-only");
  expect(app.texts().some((text) => text.includes("本次会话有效"))).toBe(true);
  expect(harness.state.calls.some((call) => call.command === "vision.crypto-init")).toBe(true);
});

test("unreadable credential state is visible and requires a new key to save", async () => {
  const harness = makeHost();
  harness.state.settingsView = mobileSettingsView({
    credentialState: "unreadable",
    readiness: "credential-unreadable",
  });
  harness.state.probeView = mobileProbeView({
    credentialState: "unreadable",
    readiness: "credential-unreadable",
    channels: [
      { channel: "local", available: false, readiness: "unsupported-on-mobile" },
      {
        channel: "remote",
        available: false,
        readiness: "credential-unreadable",
        provider: "qwen",
        endpoint: "https://dashscope.aliyuncs.com/",
        model: "qwen-vl-max-latest",
        credentials: "unreadable",
      },
    ],
  });
  const app = await open("../../App.tsx", {
    host: harness.host,
    width: 390,
    height: 844,
    platform: "android",
  });
  await app.waitFor("id:vision-credential-unreadable");
  expect(app.texts()).toContain("凭据不可读");
  await app.press("id:vision-save");
  await app.waitFor("id:vision-form-error");
  expect(app.texts().some((text) => text.includes("首次配置该供应商时必须填写 API Key"))).toBe(true);
});
