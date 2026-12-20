import { expect, open, test } from "nsh/test";
import { RELAY_CONTROL_PROTOCOL } from "../../../shared/relay/relayImport";

const PEER_ID = "12D3KooWEgB32or8rjD4jBv6KdABzehxstZ4oFVJV934U9GU387H";
const FINGERPRINT = "d842779d48acb8694b01b0091b72e4b81f7a52bad4bca0ee03cf14e3c689cadb";
const ADDR = `/dns4/relay.example.com/tcp/4001/p2p/${PEER_ID}`;
const BEDCODE = "com.wasmnest.bedcode";

function base64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeHost() {
  const state = {
    relay: null as Record<string, unknown> | null,
    policy: {
      version: 1,
      apps: {
        [BEDCODE]: { allowWan: true, note: "", updatedAt: "2026-11-08T00:00:00Z" },
      },
    },
  };
  const calls: Array<{ name: string; data: unknown }> = [];
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "host.plugin_list_loaded": () => [
      { id: BEDCODE, name: "BedCode", kind: "business-app" },
    ],
    "app.invoke": (data: any) => {
      const args = data?.args ?? {};
      switch (data?.command) {
        case "net-config.relay.get":
          return { configured: state.relay !== null, config: state.relay };
        case "net-config.relay.save": {
          state.relay = args.config;
          return args.config;
        }
        case "net-config.relay.clear":
          state.relay = null;
          return { cleared: true };
        case "net-config.wan-policy.get":
          return state.policy;
        case "net-config.wan-policy.set":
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
        default:
          throw new Error(`unexpected command: ${data?.command}`);
      }
    },
  };
  return {
    state,
    calls,
    host: {
      params: {
        appId: "com.wasmnest.net-config",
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

test("mobile layout loads registry and imports a pasted share link", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor("id:net-config-state-empty");
  await app.waitFor(`id:net-config-wan-row-${BEDCODE}`);
  expect(app.texts()).toContain("远程服务");
  expect(app.shows("id:net-config-scan")).toBe(true);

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
  await app.waitFor("id:net-config-import-ok");
  await app.waitFor("id:net-config-current-addrs");
  expect(app.texts()).toContain(ADDR);
  expect(app.texts()).toContain(FINGERPRINT);
});

test("mobile imports print-addrs JSON and toggles WAN access", async () => {
  const { host } = makeHost();
  const app = await open("../../App.tsx", { host, width: 390, height: 844, platform: "android" });
  await app.waitFor(`id:net-config-wan-row-${BEDCODE}`);

  const payload = {
    v: 1,
    kind: "wasmnest-relay",
    relay_version: "0.0.1",
    peer_id: PEER_ID,
    peer_id_sha256: FINGERPRINT,
    control_protocol: RELAY_CONTROL_PROTOCOL,
    addrs: [ADDR],
    access: { mode: "open" },
    quota: { max_circuit_bytes: 1073741824, max_circuit_duration_secs: 3600 },
  };
  await app.type("id:net-config-import-input", JSON.stringify(payload));
  await app.press("id:net-config-import-submit");
  await app.waitFor("id:net-config-import-ok");
  await app.waitFor("id:net-config-current-peer-id");

  await app.press(`id:net-config-wan-toggle-${BEDCODE}`);
  await app.waitUntil(() => {
    const calls = app.host.calls();
    return calls.some(
      (call: any) =>
        call.name === "app.invoke" &&
        call.data?.command === "net-config.wan-policy.set" &&
        call.data?.args?.allowWan === false,
    );
  });
  expect(app.texts().some((text) => text.includes("禁止"))).toBe(true);
});
