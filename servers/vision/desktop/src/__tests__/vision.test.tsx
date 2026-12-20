import { expect, open, test } from "nsh/test";
import {
  DESKTOP_PARAMS,
  PEER_IMAGE,
  desktopProbeView,
  desktopSettingsView,
  jobResult,
  jobStatus,
  record,
} from "../../../shared/__tests__/fixtures";

type InvokeCall = { command: string; args: any };

function makeHost(overrides: Record<string, unknown> = {}) {
  const state = {
    settingsView: desktopSettingsView() as any,
    probeView: desktopProbeView() as any,
    records: [record()] as any[],
    calls: [] as InvokeCall[],
    pick: { mime: PEER_IMAGE.mime, dataBase64: PEER_IMAGE.dataBase64, bytes: PEER_IMAGE.bytes } as any,
    submit: jobStatus() as any,
    result: jobResult() as any,
    failEnvelope: false as boolean,
    settingsGet: null as any,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.storage.get": () => null,
    "app.storage.set": () => ({ ok: true }),
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = data?.args;
      state.calls.push({ command, args });
      if (state.failEnvelope) {
        throw Object.assign(
          new Error(
            JSON.stringify({
              code: "ERR_PERMISSION_DENIED",
              request_id: "req-9",
              params: { name: "app.invoke" },
            }),
          ),
          { code: "ERR_NSH_HOST_ERROR" },
        );
      }
      switch (command) {
        case "vision.settings-get":
          if (state.settingsGet) return state.settingsGet;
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
          if (patch.apiKey === "") next.hasRemoteKey = false;
          else if (typeof patch.apiKey === "string" && patch.apiKey) next.hasRemoteKey = true;
          state.settingsView = next;
          return next;
        }
        case "vision.channels-probe":
          return state.probeView;
        case "vision.records-list":
          return state.records;
        case "vision.pick-image":
          return state.pick;
        case "vision.recognize-submit":
          return state.submit;
        case "vision.recognize-result":
          return state.result;
        default:
          throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND" })), {
            code: "ERR_NSH_HOST_ERROR",
          });
      }
    },
    ...overrides,
  };
  return { state, host: { params: DESKTOP_PARAMS, handlers } };
}

async function openDesktop(overrides: Record<string, unknown> = {}) {
  const harness = makeHost(overrides);
  const app = await open("../../App.tsx", {
    host: harness.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  return { ...harness, app };
}

test("renders settings, probe and records through app.invoke", async () => {
  const { app, state } = await openDesktop();
  await app.waitFor("id:vision-local-card");
  await app.waitFor("id:vision-readiness");
  expect(app.texts()).toContain("图像识别服务");
  expect(app.texts()).toContain("本地服务");
  expect(app.texts()).toContain("远端供应商");
  expect(app.texts()).toContain("未启用");
  await app.waitFor("id:vision-record-vj-1");
  expect(app.texts().some((text) => text.includes("qwen-vl-max-latest"))).toBe(true);
  expect(app.texts().some((text) => text.includes("3 字符数"))).toBe(true);

  const commands = state.calls.map((call) => call.command);
  expect(commands).toContain("vision.settings-get");
  expect(commands).toContain("vision.channels-probe");
  expect(commands).toContain("vision.records-list");
  expect(state.calls.find((call) => call.command === "vision.records-list")?.args).toEqual({
    limit: 50,
  });
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/"),
  ).toBe(true);

  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Image Recognition");
});

test("load failure is visible; host envelopes are described by code", async () => {
  const structured = await openDesktop({
    "app.invoke": (data: any) => {
      if (data?.command === "vision.settings-get") {
        return { ok: false, error: { kind: "auth-failed", message: "bad key" } };
      }
      throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND" })), {
        code: "ERR_NSH_HOST_ERROR",
      });
    },
  });
  await structured.app.waitFor("id:vision-error");
  expect(structured.app.texts().some((text) => text.includes("供应商鉴权失败"))).toBe(true);

  const envelope = makeHost();
  envelope.state.failEnvelope = true;
  const app = await open("../../App.tsx", {
    host: envelope.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:vision-error");
  expect(app.texts().some((text) => text.includes("ERR_PERMISSION_DENIED"))).toBe(true);
  expect(app.texts().every((text) => !text.includes("request_id"))).toBe(true);
});

test("save validates missing key, sends the patch and shows saved", async () => {
  const { app, state } = await openDesktop();
  await app.waitFor("id:vision-remote-card");
  await app.press("id:vision-remote-enabled");
  await app.press("id:vision-save");
  await app.waitFor("id:vision-form-error");
  expect(app.texts().some((text) => text.includes("首次配置该供应商时必须填写 API Key"))).toBe(true);
  expect(state.calls.some((call) => call.command === "vision.settings-set")).toBe(false);

  await app.type("id:vision-api-key", "sk-test");
  await app.press("id:vision-save");
  await app.waitFor("id:vision-saved");
  const save = state.calls.find((call) => call.command === "vision.settings-set");
  expect(save?.args.remote).toMatchObject({ enabled: true, provider: "qwen" });
  expect(save?.args.apiKey).toBe("sk-test");
  expect(save?.args.local).toMatchObject({ enabled: true });
});

test("provider select changes provider and does not carry the typed key", async () => {
  const { app, state } = await openDesktop();
  await app.waitFor("id:vision-remote-card");
  await app.type("id:vision-api-key", "sk-old");
  expect(app.value("id:vision-api-key")).toBe("sk-old");

  await app.press("id:vision-provider-trigger");
  await app.waitFor("text:智谱 · GLM 视觉");
  await app.press("text:智谱 · GLM 视觉");
  await app.waitUntil(() => app.value("id:vision-api-key") === "");

  await app.press("id:vision-remote-enabled");
  await app.type("id:vision-api-key", "sk-new");
  await app.press("id:vision-save");
  await app.waitFor("id:vision-saved");
  const save = state.calls.find((call) => call.command === "vision.settings-set");
  expect(save?.args.remote.provider).toBe("zhipu");
  expect(save?.args.apiKey).toBe("sk-new");
});

test("pick image then recognize keeps the two-phase command sequence", async () => {
  const { app, state } = await openDesktop();
  await app.waitFor("id:vision-test-card");
  await app.press("id:vision-pick-image");
  await app.waitFor("id:vision-image-info");
  expect(app.texts().some((text) => text.includes("image/png"))).toBe(true);
  expect(app.texts().some((text) => text.includes("12 B"))).toBe(true);

  await app.type("id:vision-prompt", "描述图片");
  await app.press("id:vision-recognize");
  await app.waitFor("id:vision-result");
  expect(app.texts()).toContain("一只猫");
  expect(app.texts().some((text) => text.includes("通道 remote"))).toBe(true);

  const submit = state.calls.find((call) => call.command === "vision.recognize-submit");
  expect(submit?.args).toMatchObject({
    image: { mime: "image/png", dataBase64: "iVBORw0KGgo=" },
    prompt: "描述图片",
    callerTag: "vision-service-page",
  });
  const result = state.calls.find((call) => call.command === "vision.recognize-result");
  expect(result?.args).toEqual({ jobId: "vj-1" });
});

test("pick and recognition failures show stable classification", async () => {
  const pickFailure = await openDesktop();
  pickFailure.state.pick = {
    ok: false,
    error: { kind: "pick-unavailable", message: "host picker unavailable" },
  };
  await pickFailure.app.waitFor("id:vision-test-card");
  await pickFailure.app.press("id:vision-pick-image");
  await pickFailure.app.waitFor("id:vision-error");
  expect(pickFailure.app.texts().some((text) => text.includes("没有可用的图片选择器"))).toBe(true);

  const authFailure = await openDesktop();
  authFailure.state.submit = {
    ok: false,
    state: "failed",
    error: { kind: "auth-failed", message: "provider auth failed: bad key" },
  };
  await authFailure.app.waitFor("id:vision-test-card");
  await authFailure.app.press("id:vision-pick-image");
  await authFailure.app.waitFor("id:vision-image-info");
  await authFailure.app.press("id:vision-recognize");
  await authFailure.app.waitFor("id:vision-error");
  expect(authFailure.app.texts().some((text) => text.includes("供应商鉴权失败"))).toBe(true);
});

test("clearing a stored key sends an empty apiKey", async () => {
  const harness = makeHost();
  harness.state.settingsView = desktopSettingsView({ hasRemoteKey: true });
  const app = await open("../../App.tsx", {
    host: harness.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:vision-clear-api-key");
  await app.press("id:vision-clear-api-key");
  if (!harness.state.settingsView.settings.remote.enabled) {
    await app.press("id:vision-remote-enabled");
  }
  await app.press("id:vision-save");
  await app.waitUntil(() =>
    harness.state.calls.some((call) => call.command === "vision.settings-set"),
  );
  const save = harness.state.calls.find((call) => call.command === "vision.settings-set");
  expect(save?.args.apiKey).toBe("");
});
