import { expect, open, test } from "nsh/test";
import { RELAY_CONTROL_PROTOCOL } from "../../../shared/relay/relayImport";

const PEER_ID = "12D3KooWEgB32or8rjD4jBv6KdABzehxstZ4oFVJV934U9GU387H";
const FINGERPRINT = "d842779d48acb8694b01b0091b72e4b81f7a52bad4bca0ee03cf14e3c689cadb";
const ADDR = `/dns4/relay.example.com/tcp/4001/p2p/${PEER_ID}`;
const BEDCODE = "com.wasmnest.bedcode";
const AUTH_CENTER = "com.wasmnest.auth-center";
const FILE_TRANSFER = "com.wasmnest.file-transfer";

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    kind: "wasmnest-relay",
    relay_version: "0.0.1",
    peer_id: PEER_ID,
    peer_id_sha256: FINGERPRINT,
    control_protocol: RELAY_CONTROL_PROTOCOL,
    addrs: [ADDR],
    access: { mode: "open" },
    quota: { max_circuit_bytes: 1073741824, max_circuit_duration_secs: 3600 },
    ...overrides,
  };
}

function stored(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 1,
    relayAddrs: [ADDR],
    peerId: PEER_ID,
    peerIdSha256: FINGERPRINT,
    accessMode: "allowlist",
    relayVersion: "0.0.1",
    controlProtocol: RELAY_CONTROL_PROTOCOL,
    quota: { maxCircuitBytes: 1073741824, maxCircuitDurationSecs: 3600 },
    importedAt: "2026-11-08T00:00:00.000Z",
    source: "json",
    ...overrides,
  };
}

function base64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

interface HostState {
  relay: Record<string, unknown> | null;
  relayError: Error | null;
  policy: { version: number; apps: Record<string, Record<string, unknown>> };
  policyError: Error | null;
  hosts: Array<Record<string, unknown>>;
  hostsError: Error | null;
  saveError: Error | null;
  clearError: Error | null;
  probe: Record<string, unknown> | Error | null;
  policySetError: Error | null;
  policyPruneError: Error | null;
  saveFile: { saved: boolean; path?: string } | Error;
}

function makeHost(overrides: Partial<HostState> = {}) {
  const state: HostState = {
    relay: null,
    relayError: null,
    policy: { version: 1, apps: {} },
    policyError: null,
    hosts: [
      { id: BEDCODE, name: "BedCode", kind: "business-app" },
      { id: AUTH_CENTER, name: "Auth Center", kind: "internal-business" },
    ],
    hostsError: null,
    saveError: null,
    clearError: null,
    probe: null,
    policySetError: null,
    policyPruneError: null,
    saveFile: { saved: true, path: "/tmp/docker-compose.yml" },
    ...overrides,
  };
  const backResults: unknown[] = [];
  const calls: Array<{ name: string; data: unknown }> = [];
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": (data: any) => {
      backResults.push(data);
      return { ok: true };
    },
    "host.plugin_list_loaded": () => {
      if (state.hostsError) throw state.hostsError;
      return state.hosts;
    },
    "host.save_file": () => {
      if (state.saveFile instanceof Error) throw state.saveFile;
      return state.saveFile;
    },
    "app.invoke": (data: any) => {
      const command = data?.command;
      const args = data?.args ?? {};
      switch (command) {
        case "net-config.relay.get": {
          if (state.relayError) throw state.relayError;
          return { configured: state.relay !== null, config: state.relay };
        }
        case "net-config.relay.save": {
          if (state.saveError) throw state.saveError;
          state.relay = args.config;
          return args.config;
        }
        case "net-config.relay.clear": {
          if (state.clearError) throw state.clearError;
          state.relay = null;
          return { cleared: true };
        }
        case "net-config.relay.probe": {
          if (state.probe instanceof Error) throw state.probe;
          return (
            state.probe ?? {
              v: 1,
              addr: ADDR,
              peerId: PEER_ID,
              peerIdSha256: FINGERPRINT,
              handshakeMs: 62,
              rttMs: 64,
              checkedAt: "2026-11-10T13:26:37Z",
            }
          );
        }
        case "net-config.wan-policy.get": {
          if (state.policyError) throw state.policyError;
          return state.policy;
        }
        case "net-config.wan-policy.set": {
          if (state.policySetError) throw state.policySetError;
          state.policy = {
            version: 1,
            apps: {
              ...state.policy.apps,
              [args.pluginId]: {
                allowWan: args.allowWan,
                note: "",
                updatedAt: "2026-11-09T00:00:00Z",
              },
            },
          };
          return state.policy;
        }
        case "net-config.wan-policy.prune": {
          if (state.policyPruneError) throw state.policyPruneError;
          const apps: Record<string, Record<string, unknown>> = { ...state.policy.apps };
          let removed = 0;
          for (const pluginId of args.pluginIds as string[]) {
            if (pluginId in apps) {
              delete apps[pluginId];
              removed += 1;
            }
          }
          state.policy = { version: 1, apps };
          return { removed, policy: state.policy };
        }
        default:
          throw new Error(`unexpected command: ${command}`);
      }
    },
  };
  const params = {
    appId: "com.wasmnest.net-config",
    uiContract: "nsh-ui/1",
    initialRoute: "/",
    locale: "zh-CN",
    theme: { preset: "default", mode: "system", resolved: "light" },
    platform: "linux",
    surface: "main",
    contribution: false,
    appsControl: false,
    assets: ["icon.svg"],
  };
  return { state, host: { params, handlers }, calls, backResults };
}

function policyWith(pluginId: string, allowWan: boolean, updatedAt: string) {
  return {
    version: 1,
    apps: { [pluginId]: { allowWan, note: "", updatedAt } },
  };
}

function invokeCalls(app: any, command: string) {
  return app.host.calls().filter((call: any) => call.name === "app.invoke" && call.data?.command === command);
}

test("renders overview, empty state and route on first load", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  await app.waitFor("id:net-config-current-empty");
  expect(app.texts()).toContain("远程服务");
  expect(app.shows("id:net-config-current")).toBe(false);
  expect(invokeCalls(app, "net-config.relay.get").length).toBe(1);
  expect(invokeCalls(app, "net-config.wan-policy.get").length).toBe(1);
  expect(app.host.calls().some((call: any) => call.name === "host.plugin_list_loaded")).toBe(true);
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/")).toBe(true);
  // desktop 不显示移动扫码入口
  expect(app.shows("id:net-config-scan")).toBe(false);
});

test("renders configured relay details", async () => {
  const { host } = makeHost({ relay: stored() });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-configured");
  expect(app.texts()).toContain(PEER_ID);
  expect(app.texts()).toContain(FINGERPRINT);
  expect(app.shows("id:net-config-current-verified")).toBe(true);
  expect(app.texts()).toContain("白名单（allowlist）");
  expect(app.texts().some((text) => text.includes("1,073,741,824"))).toBe(true);
  expect(app.texts()).toContain(ADDR);
  expect(app.texts()).toContain("print-addrs JSON");
});

test("load failure is visible, not shown as empty, and retry recovers", async () => {
  const { state, host } = makeHost({ relayError: new Error("center unavailable") });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-load-error");
  expect(app.texts()).toContain("center unavailable");
  expect(app.shows("id:net-config-state-empty")).toBe(false);
  expect(app.shows("id:net-config-current")).toBe(false);

  state.relayError = null;
  state.relay = stored();
  await app.press("id:net-config-refresh");
  await app.waitFor("id:net-config-state-configured");
});

test("stored fingerprint mismatch fails visibly", async () => {
  const { host } = makeHost({ relay: stored({ peerIdSha256: "a".repeat(64) }) });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-load-error");
  expect(app.texts().some((text) => text.includes("fingerprint does not match"))).toBe(true);
  expect(app.shows("id:net-config-current")).toBe(false);
});

test("deploy section generates text, switches modes and reports invalid input", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  expect(app.shows("id:net-config-deploy-empty")).toBe(true);

  await app.type("id:net-config-deploy-advertise", "relay.example.com");
  await app.waitFor("id:net-config-deploy-output");
  expect(app.texts().some((text) => text.includes("ghcr.io/7zai/wasmnest-relay:0.0.1"))).toBe(true);
  expect(app.texts().some((text) => text.includes('"4001:4001/tcp"'))).toBe(true);

  await app.press("id:net-config-deploy-mode-docker");
  await app.waitUntil(() => app.texts().some((text) => text.includes("Docker 单命令")));
  expect(app.shows("id:net-config-deploy-download")).toBe(false);

  await app.press("id:net-config-deploy-mode-systemd");
  await app.waitUntil(() => app.texts().some((text) => text.includes("./install.sh --advertise relay.example.com")));

  await app.clear("id:net-config-deploy-advertise");
  await app.type("id:net-config-deploy-advertise", "/bad");
  await app.waitFor("id:net-config-deploy-error");
  expect(app.texts().some((text) => text.includes("对外域名 / IP 不合法"))).toBe(true);
  expect(app.shows("id:net-config-deploy-output")).toBe(false);
});

test("copy uses the native clipboard and download saves compose through host.save_file", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  await app.type("id:net-config-deploy-advertise", "relay.example.com");
  await app.waitFor("id:net-config-deploy-output");
  await app.press("id:net-config-deploy-copy");
  await app.waitFor("id:net-config-deploy-copied");
  expect(app.clipboard() ?? "").toContain("relay.example.com");

  await app.press("id:net-config-deploy-download");
  await app.waitFor("id:net-config-deploy-downloaded");
  const saveCall = app.host.calls().find((call: any) => call.name === "host.save_file") as any;
  expect(saveCall).toBeTruthy();
  expect(saveCall.data.defaultName).toBe("docker-compose.yml");
  expect(saveCall.data.title).toBe("下载 compose");
  expect(saveCall.data.filters).toEqual(["*.yml"]);
  expect(saveCall.data.content).toContain("relay.example.com");
  expect(app.shows("id:net-config-deploy-download-failed")).toBe(false);
});

test("compose download reports cancel and failure without claiming success", async () => {
  const { state, host } = makeHost({ saveFile: { saved: false } });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  await app.type("id:net-config-deploy-advertise", "relay.example.com");
  await app.waitFor("id:net-config-deploy-output");

  await app.press("id:net-config-deploy-download");
  await app.waitFor("id:net-config-deploy-download-cancelled");
  expect(app.shows("id:net-config-deploy-downloaded")).toBe(false);
  expect(app.shows("id:net-config-deploy-download-failed")).toBe(false);

  state.saveFile = new Error("disk full");
  await app.press("id:net-config-deploy-download");
  await app.waitFor("id:net-config-deploy-download-failed");
  expect(app.texts().some((text) => text.includes("当前环境不支持下载"))).toBe(true);
  expect(app.shows("id:net-config-deploy-downloaded")).toBe(false);

  state.saveFile = { saved: true, path: "/tmp/x/docker-compose.yml" };
  await app.press("id:net-config-deploy-download");
  await app.waitFor("id:net-config-deploy-downloaded");
  expect(app.shows("id:net-config-deploy-download-failed")).toBe(false);
});

test("import rejects invalid text and saves valid JSON via the center command", async () => {
  const { state, host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");

  await app.type("id:net-config-import-input", "hello world");
  await app.press("id:net-config-import-submit");
  await app.waitFor("id:net-config-import-error");
  expect(app.texts().some((text) => text.includes("无法识别的行"))).toBe(true);
  expect(invokeCalls(app, "net-config.relay.save").length).toBe(0);

  await app.clear("id:net-config-import-input");
  await app.type("id:net-config-import-input", JSON.stringify(payload()));
  await app.press("id:net-config-import-submit");
  await app.waitUntil(() => invokeCalls(app, "net-config.relay.save").length === 1);
  await app.waitFor("id:net-config-import-ok");
  const saved = invokeCalls(app, "net-config.relay.save")[0].data.args.config;
  expect(saved).toMatchObject({
    version: 1,
    relayAddrs: [ADDR],
    peerId: PEER_ID,
    peerIdSha256: FINGERPRINT,
    accessMode: "open",
    source: "json",
  });
  await app.waitFor("id:net-config-current-addrs");
  expect(app.shows("id:net-config-state-empty")).toBe(false);
  expect(app.value("id:net-config-import-input")).toBe("");
  expect(state.relay?.peerId).toBe(PEER_ID);
});

test("save failure is visible and does not claim success", async () => {
  const { host } = makeHost({ saveError: new Error("nope") });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  await app.type("id:net-config-import-input", JSON.stringify(payload()));
  await app.press("id:net-config-import-submit");
  await app.waitFor("id:net-config-import-error");
  expect(app.texts().some((text) => text.includes("地址解析通过，但保存失败"))).toBe(true);
  expect(app.shows("id:net-config-import-ok")).toBe(false);
});

test("remove requires confirmation; cancel keeps config and confirm clears it", async () => {
  const { host } = makeHost({ relay: stored() });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-current");

  await app.press("id:net-config-import-clear");
  await app.waitFor("id:net-config-remove-confirm-cancel");
  await app.press("id:net-config-remove-confirm-cancel");
  await app.waitUntil(() => !app.shows("id:net-config-remove-confirm-cancel"));
  expect(invokeCalls(app, "net-config.relay.clear").length).toBe(0);
  expect(app.shows("id:net-config-current")).toBe(true);

  await app.press("id:net-config-import-clear");
  await app.waitFor("id:net-config-remove-confirm-ok");
  await app.press("id:net-config-remove-confirm-ok");
  await app.waitFor("id:net-config-state-empty");
  expect(invokeCalls(app, "net-config.relay.clear").length).toBe(1);
  await app.waitFor("id:net-config-relay-cleared");
  expect(app.shows("id:net-config-current")).toBe(false);
});

test("clear failure keeps config and uses the remove-failed message", async () => {
  const { host } = makeHost({ relay: stored(), clearError: new Error("locked") });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-current");
  await app.press("id:net-config-import-clear");
  await app.waitFor("id:net-config-remove-confirm-ok");
  await app.press("id:net-config-remove-confirm-ok");
  await app.waitFor("id:net-config-import-error");
  expect(app.texts().some((text) => text.includes("移除失败：请重试"))).toBe(true);
  expect(app.shows("id:net-config-current")).toBe(true);
  expect(app.shows("id:net-config-relay-cleared")).toBe(false);
});

test("backRequest consumes an open confirmation dialog and falls through otherwise", async () => {
  const { host, backResults } = makeHost({ relay: stored() });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-current");

  await app.host.send("backRequest", { requestId: 11 });
  await app.waitUntil(() => backResults.length >= 1);
  expect(backResults[0]).toEqual({ id: 11, consumed: false });

  await app.press("id:net-config-import-clear");
  await app.waitFor("id:net-config-remove-confirm-cancel");
  await app.host.send("backRequest", { requestId: 12 });
  await app.waitUntil(() => backResults.length >= 2);
  expect(backResults[1]).toEqual({ id: 12, consumed: true });
  await app.waitUntil(() => !app.shows("id:net-config-remove-confirm-cancel"));
});

test("probe is disabled without config and renders report, errors and gap hints", async () => {
  const empty = makeHost();
  const appEmpty = await open("../../App.tsx", {
    host: empty.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await appEmpty.waitFor("id:net-config-state-empty");
  expect(appEmpty.enabled("id:net-config-probe-button")).toBe(false);
  expect(appEmpty.shows("id:net-config-probe-unsupported")).toBe(false);
  expect(appEmpty.texts().some((text) => text.includes("wasmnest-relay doctor"))).toBe(true);

  const ok = makeHost({ relay: stored() });
  const app = await open("../../App.tsx", { host: ok.host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-current");
  await app.press("id:net-config-probe-button");
  await app.waitFor("id:net-config-probe-result");
  expect(invokeCalls(app, "net-config.relay.probe").length).toBe(1);
  expect(app.texts()).toContain(ADDR);
  expect(app.texts().some((text) => text.includes("64 ms"))).toBe(true);
  expect(app.shows("id:net-config-probe-ok")).toBe(true);
  expect(app.shows("id:net-config-probe-error")).toBe(false);
});

test("probe renders error codes honestly (unreachable, unsupported, unknown)", async () => {
  const unreachable = makeHost({
    relay: stored(),
    probe: new Error("relay-unreachable: 127.0.0.1:9 → 拒绝连接"),
  });
  const app1 = await open("../../App.tsx", {
    host: unreachable.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await app1.waitFor("id:net-config-current");
  await app1.press("id:net-config-probe-button");
  await app1.waitFor("id:net-config-probe-error");
  expect(app1.texts().some((text) => text.includes("relay 不可达"))).toBe(true);
  expect(app1.texts().some((text) => text.includes("127.0.0.1:9"))).toBe(true);
  expect(app1.shows("id:net-config-probe-unsupported")).toBe(false);
  expect(app1.shows("id:net-config-probe-result")).toBe(false);

  const unsupported = makeHost({
    relay: stored(),
    probe: new Error("tunnel-unavailable: 宿主未导出 probe-relay"),
  });
  const app2 = await open("../../App.tsx", {
    host: unsupported.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await app2.waitFor("id:net-config-current");
  await app2.press("id:net-config-probe-button");
  await app2.waitFor("id:net-config-probe-unsupported");
  expect(app2.texts().some((text) => text.includes("当前宿主未装配 relay 探测原语"))).toBe(true);

  const unknown = makeHost({ relay: stored(), probe: new Error("weird-code: boom") });
  const app3 = await open("../../App.tsx", {
    host: unknown.host,
    width: 1100,
    height: 900,
    platform: "linux",
  });
  await app3.waitFor("id:net-config-current");
  await app3.press("id:net-config-probe-button");
  await app3.waitFor("id:net-config-probe-error");
  expect(app3.texts().some((text) => text.includes("未识别的错误码"))).toBe(true);
  expect(app3.texts().some((text) => text.includes("boom"))).toBe(true);
});

test("probe reports rtt unavailable and resets after removal", async () => {
  const { host } = makeHost({
    relay: stored(),
    probe: {
      v: 1,
      addr: ADDR,
      peerId: PEER_ID,
      peerIdSha256: FINGERPRINT,
      handshakeMs: 5,
      rttMs: null,
      checkedAt: "2026-11-10T13:26:37Z",
    },
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-current");
  await app.press("id:net-config-probe-button");
  await app.waitFor("id:net-config-probe-rtt");
  expect(app.texts().some((text) => text.includes("未取到"))).toBe(true);
  expect(app.texts().some((text) => text.trim() === "0 ms")).toBe(false);

  await app.press("id:net-config-import-clear");
  await app.waitFor("id:net-config-remove-confirm-ok");
  await app.press("id:net-config-remove-confirm-ok");
  await app.waitFor("id:net-config-state-empty");
  expect(app.shows("id:net-config-probe-result")).toBe(false);
  expect(app.enabled("id:net-config-probe-button")).toBe(false);
});

test("wan registry filters installed business apps and toggles via command", async () => {
  const { host } = makeHost({
    policy: policyWith(BEDCODE, true, "2026-11-08T00:00:00Z"),
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor(`id:net-config-wan-row-${BEDCODE}`);
  expect(app.shows(`id:net-config-wan-row-${AUTH_CENTER}`)).toBe(false);
  expect(app.texts()).toContain("BedCode");
  expect(app.shows(`id:net-config-wan-toggle-${BEDCODE}`)).toBe(true);

  await app.press(`id:net-config-wan-toggle-${BEDCODE}`);
  await app.waitUntil(() => invokeCalls(app, "net-config.wan-policy.set").length === 1);
  const set = invokeCalls(app, "net-config.wan-policy.set")[0].data.args;
  expect(set).toEqual({ pluginId: BEDCODE, allowWan: false });
  await app.waitUntil(() => app.shows(`id:net-config-wan-state-${BEDCODE}`));
  expect(app.texts().some((text) => text.includes("禁止"))).toBe(true);
});

test("wan toggle failure keeps the old state and shows the error", async () => {
  const { host } = makeHost({
    policy: policyWith(BEDCODE, true, "2026-11-08T00:00:00Z"),
    policySetError: new Error("denied"),
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor(`id:net-config-wan-row-${BEDCODE}`);
  await app.press(`id:net-config-wan-toggle-${BEDCODE}`);
  await app.waitFor("id:net-config-wan-error");
  expect(app.texts().some((text) => text.includes("denied"))).toBe(true);
  expect(app.texts().some((text) => text.includes("允许"))).toBe(true);
});

test("wan orphan entries move to stale section and prune needs confirmation", async () => {
  const { host } = makeHost({
    policy: {
      version: 1,
      apps: {
        [BEDCODE]: { allowWan: true, note: "", updatedAt: "2026-11-08T00:00:00Z" },
        [AUTH_CENTER]: { allowWan: true, note: "", updatedAt: "2026-11-09T00:00:00Z" },
        [FILE_TRANSFER]: { allowWan: true, note: "", updatedAt: "2026-11-09T00:00:00Z" },
      },
    },
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-wan-orphans");
  expect(app.shows(`id:net-config-wan-row-${BEDCODE}`)).toBe(true);
  expect(app.shows(`id:net-config-wan-orphan-row-${AUTH_CENTER}`)).toBe(true);
  expect(app.shows(`id:net-config-wan-orphan-row-${FILE_TRANSFER}`)).toBe(true);

  await app.press("id:net-config-wan-orphan-clear");
  await app.waitFor("id:net-config-wan-orphan-confirm-cancel");
  await app.press("id:net-config-wan-orphan-confirm-cancel");
  await app.waitUntil(() => !app.shows("id:net-config-wan-orphan-confirm-cancel"));
  expect(invokeCalls(app, "net-config.wan-policy.prune").length).toBe(0);
  expect(app.shows("id:net-config-wan-orphans")).toBe(true);

  await app.press("id:net-config-wan-orphan-clear");
  await app.waitFor("id:net-config-wan-orphan-confirm-ok");
  await app.press("id:net-config-wan-orphan-confirm-ok");
  await app.waitFor("id:net-config-wan-orphans-cleared");
  const prune = invokeCalls(app, "net-config.wan-policy.prune")[0].data.args;
  expect(prune).toEqual({ pluginIds: [AUTH_CENTER, FILE_TRANSFER] });
  expect(app.shows("id:net-config-wan-orphans")).toBe(false);
  expect(app.texts().some((text) => text.includes("已清除 2 条失效条目"))).toBe(true);
});

test("wan prune failure keeps orphans and shows the error", async () => {
  const { host } = makeHost({
    policy: policyWith(FILE_TRANSFER, true, "2026-11-08T00:00:00Z"),
    hosts: [],
    policyPruneError: new Error("denied"),
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-wan-orphan-clear");
  await app.press("id:net-config-wan-orphan-clear");
  await app.waitFor("id:net-config-wan-orphan-confirm-ok");
  await app.press("id:net-config-wan-orphan-confirm-ok");
  await app.waitFor("id:net-config-wan-error");
  expect(app.texts().some((text) => text.includes("denied"))).toBe(true);
  expect(app.shows("id:net-config-wan-orphans")).toBe(true);
});

test("host manifest failure keeps all entries visible and explains why", async () => {
  const { host } = makeHost({
    policy: policyWith(FILE_TRANSFER, true, "2026-11-08T00:00:00Z"),
    hostsError: new Error("host unavailable"),
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-wan-hosts-unavailable");
  expect(app.shows(`id:net-config-wan-row-${FILE_TRANSFER}`)).toBe(true);
  expect(app.texts().some((text) => text.includes("host unavailable"))).toBe(true);
  expect(app.shows("id:net-config-wan-orphans")).toBe(false);
  expect(app.shows("id:net-config-wan-orphan-clear")).toBe(false);
});

test("warns when relay is configured but no app allows remote access", async () => {
  const { host } = makeHost({
    relay: stored(),
    policy: policyWith(BEDCODE, false, "2026-11-09T00:00:00Z"),
  });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-wan-off-hint");
  expect(app.texts().some((text) => text.includes("当前没有业务允许远程访问"))).toBe(true);
});

test("locale event switches all copy to English", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-state-empty");
  await app.host.send("locale", { locale: "en" });
  await app.waitFor("text:Remote Services");
  expect(app.texts()).toContain("Refresh");
});

test("mobile shows the scan entry as unavailable and imports pasted share links", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "ios" });
  await app.waitFor("id:net-config-scan");
  await app.press("id:net-config-scan");
  await app.waitFor("id:net-config-scan-unavailable");
  expect(app.texts().some((text) => text.includes("暂不支持扫码导入"))).toBe(true);

  const share = `wasmnest://relay-config/${base64Url(
    JSON.stringify({
      v: 1,
      kind: "ft-relay-config",
      relayAddrs: [ADDR],
      room: "room_1",
      wanPolicy: "allowed",
      generatedAt: 1,
    }),
  )}`;
  await app.type("id:net-config-import-input", share);
  await app.press("id:net-config-import-submit");
  await app.waitUntil(() => invokeCalls(app, "net-config.relay.save").length === 1);
  const saved = invokeCalls(app, "net-config.relay.save")[0].data.args.config;
  expect(saved).toMatchObject({ peerId: PEER_ID, peerIdSha256: FINGERPRINT, source: "text" });
  await app.waitFor("id:net-config-import-ok");
});

test("overview stacks at 390pt and the two-column layout falls back to one column", async () => {
  const { host } = makeHost({ relay: stored() });
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-overview-probe");

  const relayBox = app.layout("id:net-config-overview-relay")!;
  const wanBox = app.layout("id:net-config-overview-wan")!;
  const probeBox = app.layout("id:net-config-overview-probe")!;
  expect(wanBox.y).toBe(relayBox.y);
  expect(probeBox.y).toBe(relayBox.y);
  expect(wanBox.x).toBeGreaterThan(relayBox.x);

  const current = app.layout("id:net-config-current-card")!;
  const deploy = app.layout("id:net-config-deploy")!;
  expect(deploy.x).toBeGreaterThan(current.x + 100);
  expect(deploy.y).toBe(current.y);

  await app.setViewport(390, 844);
  await app.waitUntil(() => {
    const a = app.layout("id:net-config-overview-relay");
    const b = app.layout("id:net-config-overview-wan");
    const c = app.layout("id:net-config-overview-probe");
    return !!a && !!b && !!c && b.y > a.y + 1 && c.y > b.y + 1;
  });
  const stackedCard = app.layout("id:net-config-current-card")!;
  const stackedDeploy = app.layout("id:net-config-deploy")!;
  expect(stackedDeploy.y).toBeGreaterThan(stackedCard.y + stackedCard.height - 1);
  expect(stackedCard.x).toBeGreaterThanOrEqual(16);
  expect(stackedCard.x + stackedCard.width).toBeLessThanOrEqual(390);
});

test("disclosure headers collapse and reopen their card body", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 1100, height: 900, platform: "linux" });
  await app.waitFor("id:net-config-deploy-advertise");
  await app.press("id:net-config-deploy-toggle");
  await app.waitUntil(() => !app.shows("id:net-config-deploy-advertise"));
  await app.press("id:net-config-deploy-toggle");
  await app.waitFor("id:net-config-deploy-advertise");
});
