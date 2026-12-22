import { expect, open, test } from "nsh/test";

const NODE_A = "a".repeat(64);
const params = {
  appId: "com.wasmnest.file-transfer",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "android",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: [],
};

function makeBackend() {
  const state = {
    commands: [] as Array<{ command: string; args: Record<string, any> }>,
    clipboard: "",
    backResults: [] as Array<{ id: number; consumed: boolean }>,
    settings: {
      policy_mode: "ask",
      ask_timeout_sec: 60,
      concurrency: 3,
      allow_wan: true,
      relay_max_bytes_per_task: 0,
      relay_addrs: [],
      roots: [{ id: "content://tree/1", name: "Download", builtin: true }],
    } as Record<string, any>,
  };
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "host.clipboard_write": (data: any) => {
      state.clipboard = String(data?.text ?? "");
      return { ok: true };
    },
    "app.backResult": (data: any) => {
      state.backResults.push({ id: data?.id, consumed: data?.consumed });
      return { ok: true };
    },
    "app.invoke": async (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      state.commands.push({ command, args });
      switch (command) {
        case "file-transfer.get-device-snapshot":
          return { devices: [] };
        case "file-transfer.refresh-devices":
          return { ok: true };
        case "file-transfer.get-settings":
          return state.settings;
        case "file-transfer.set-settings":
          Object.assign(state.settings, args);
          return { ok: true };
        case "file-transfer.get-my-device":
          return {
            supported: true,
            capabilities: { nodeInfo: true, relayReservation: true },
            relayAddrs: [],
            nodeId: NODE_A,
            deviceName: "Phone",
            addrs: ["/ip4/10.0.0.2/tcp/9000"],
            relayState: "relay-idle",
          };
        case "file-transfer.list-trusted":
          return [];
        case "file-transfer.list-tasks":
        case "file-transfer.list-queued-pulls":
        case "file-transfer.list-batches":
        case "file-transfer.list-receiving":
        case "file-transfer.list-history":
          return [];
        case "file-transfer.set-active-peer":
        case "file-transfer.remember-peer-endpoint":
        case "file-transfer.dial-peer":
          return { ok: true };
        case "file-transfer.list-remote":
          if (!args.dirId) return { roots: [{ id: "root-1", name: "Shared" }] };
          if (!args.path) {
            return {
              entries: [{ name: "note.txt", size: 2048, mtime: 1700000000, isDir: false }],
            };
          }
          return { entries: [] };
        case "file-transfer.pull-files":
          return { count: Array.isArray(args.files) ? args.files.length : 0 };
        case "file-transfer.pick-files":
          return ["/storage/emulated/0/a.txt"];
        case "file-transfer.enqueue":
          return { ok: true };
        case "file-transfer.mount-local":
          return { ok: true };
        case "file-transfer.reveal-in-dir":
          throw new Error("unsupported on mobile");
        default:
          return { ok: true };
      }
    },
  };
  return { state, handlers };
}

async function openMobile(backend: ReturnType<typeof makeBackend>) {
  const app = await open("../../App.tsx", {
    host: { params, handlers: backend.handlers },
    width: 400,
    height: 800,
    platform: "android",
  });
  await app.waitFor("id:ft-mobile");
  return app;
}

test("mobile tabs, in-app settings route/back, scan-unavailable notice and pull flow", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  expect(app.texts()).toContain("探索连接");
  expect(app.shows("id:mobile-ft-nav")).toBe(true);
  expect(app.shows("id:mobile-ft-settings")).toBe(true);

  await app.press("id:ft-tab-browse");
  await app.waitFor("id:mobile-ft-browse");
  expect(app.host.posts().some((p: any) => p.name === "route" && p.data?.route === "/browse")).toBe(true);

  // settings is an in-app page; route is reported and back consumes it
  await app.press("id:mobile-ft-settings");
  await app.waitFor("id:ft-settings-panel");
  expect(app.host.posts().some((p: any) => p.name === "route" && p.data?.route === "/settings")).toBe(true);
  expect(app.shows("id:ft-mobile-scan-unavailable") || app.texts().includes("相机扫码")).toBe(true);
  await app.host.send("backRequest", { requestId: 21 });
  await app.waitUntil(() => !app.shows("id:ft-settings-panel"));
  expect(backend.state.backResults.some((r) => r.id === 21 && r.consumed === true)).toBe(true);

  // connect discovered peer -> browse root -> select -> download -> transfers tab
  await app.host.send("plugin:file-transfer:mdns-found", {
    instanceName: "wasmnest-peer-aaaaaaaa-phone",
    addresses: ["10.0.0.3"],
    port: 9000,
    txtRecords: { id: NODE_A, name: "PhonePeer", cap: "1" },
  });
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    connected: true,
    deviceName: "PhonePeer",
    transport: "lan-direct",
  });
  await app.press("id:ft-tab-browse");
  await app.waitFor("id:ft-entry-Shared");
  await app.press("id:ft-entry-Shared");
  await app.waitFor("id:ft-entry-note.txt");
  expect(app.texts()).toContain("名称");
  expect(app.shows("id:ft-file-icon-note.txt")).toBe(true);
  await app.press("id:ft-select-note.txt");
  await app.waitFor("id:mobile-ft-download");
  expect(app.shows("id:mobile-ft-clear-selection")).toBe(true);
  await app.press("id:mobile-ft-download");
  await app.waitUntil(() => app.shows("id:mobile-ft-transfers"));
  expect(
    backend.state.commands.some(
      (c) => c.command === "file-transfer.pull-files" && (c.args.files ?? []).includes("note.txt"),
    ),
  ).toBe(true);

  // upload CTA enqueues picked file after the transfer tab is active
  await app.press("id:ft-tab-transfers");
  await app.waitFor("id:mobile-ft-transfers");
  await app.press("id:mobile-ft-upload");
  await app.waitUntil(() =>
    backend.state.commands.some((c) => c.command === "file-transfer.enqueue"),
  );
});

test("mobile: per-file transfer toasts merge within the 3s window", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  for (let i = 0; i < 5; i += 1) {
    await app.host.send("plugin:file-transfer:toast", {
      mode: "per-file",
      name: "demo.txt",
      count: 1,
      totalSize: 100,
    });
  }
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("5 个文件")));
  const rows = app.texts().filter((text: string) => text.includes("正在向你上传"));
  expect(rows.length).toBe(1);
  expect(rows[0]).toContain("5 个文件");
});

test("mobile: peer connected / disconnected transitions show in-app toasts", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    deviceName: "Phone",
    connected: true,
  });
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("已建立连接")));
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    deviceName: "Phone",
    connected: false,
  });
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("已断开连接")));
});

test("mobile: first visit auto-scans and swipe switches tabs", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.waitFor("id:ft-scan-radar");
  await app.waitUntil(() =>
    backend.state.commands.some((call) => call.command === "file-transfer.refresh-devices"),
  );
  await app.drag("id:ft-mobile", { x: -120, y: 0 });
  await app.waitFor("id:mobile-ft-browse");
  await app.drag("id:ft-mobile", { x: 120, y: 0 });
  await app.waitFor("id:mobile-ft-devices");
});

test("mobile settings: system notification unavailability is explicit", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.press("id:mobile-ft-settings");
  await app.waitFor("id:ft-settings-panel");
  await app.waitFor("id:ft-settings-notification-unavailable");
  expect(app.texts().join(" ")).toContain("系统通知当前不可用");
});
