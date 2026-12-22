import { expect, open, test } from "nsh/test";

const NODE_A = "a".repeat(64);
const NODE_B = "b".repeat(64);
const params = {
  appId: "com.wasmnest.file-transfer",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "linux",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: [],
};

function hostError(code: string) {
  return Object.assign(
    new Error(JSON.stringify({ code, request_id: "r-test", params: {} })),
    { code: "ERR_NSH_HOST_ERROR" },
  );
}

function makeBackend() {
  const state = {
    commands: [] as Array<{ command: string; args: Record<string, any> }>,
    clipboard: "",
    backResults: [] as Array<{ id: number; consumed: boolean }>,
    updateChecks: 0,
    device: true,
    settings: {
      download_dir: "/tmp/downloads",
      policy_mode: "ask",
      ask_timeout_sec: 60,
      concurrency: 3,
      allow_wan: true,
      relay_max_bytes_per_task: 0,
      relay_addrs: ["/ip4/1.2.3.4/tcp/4001/p2p/relay"],
      roots: [{ id: "root-1", name: "Shared", path: "/home/shared" }],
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
    "app.update.check": () => {
      state.updateChecks += 1;
      return {
        app_id: "com.wasmnest.file-transfer",
        available: true,
        current_version: "0.0.2",
        latest_version: "0.0.3",
      };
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
            relayAddrs: state.settings.relay_addrs,
            relaySource: "center",
            relayRoom: "",
            nodeId: NODE_A,
            deviceName: "Desktop",
            addrs: ["/ip4/10.0.0.1/tcp/9000"],
            relayState: "relay-reserved",
          };
        case "file-transfer.list-trusted":
          return [];
        case "file-transfer.list-tasks":
        case "file-transfer.list-queued-pulls":
        case "file-transfer.list-batches":
        case "file-transfer.list-receiving":
        case "file-transfer.list-history":
          return [];
        case "file-transfer.dial-peer":
          return { ok: true };
        case "file-transfer.set-active-peer":
          return { ok: true };
        case "file-transfer.remember-peer-endpoint":
          return { ok: true };
        case "file-transfer.list-remote":
          if (!args.dirId) return { roots: [{ id: "root-1", name: "Shared" }] };
          if (!args.path) {
            return {
              entries: [
                { name: "report.txt", size: 1024, mtime: 1700000000, isDir: false },
                { name: "photos", size: 0, mtime: 1700000000, isDir: true },
              ],
            };
          }
          return { entries: [] };
        case "file-transfer.pull-files":
          return { count: Array.isArray(args.files) ? args.files.length : 0 };
        case "file-transfer.pick-files":
          return ["/tmp/send.bin"];
        case "file-transfer.enqueue":
          return { ok: true };
        case "file-transfer.approve-batch":
        case "file-transfer.reject-batch":
        case "file-transfer.cancel":
        case "file-transfer.retry":
        case "file-transfer.pause":
        case "file-transfer.resume":
        case "file-transfer.resume-all":
          return { ok: true };
        case "file-transfer.respond-consent":
          return { hit: true };
        case "file-transfer.clear-history":
          return { ok: true };
        case "file-transfer.mount-local":
          throw new Error("cancelled");
        case "file-transfer.update-roots":
          return { removed: true };
        case "file-transfer.reveal-in-dir":
          return { revealed: true };
        default:
          throw hostError("ERR_INVALID_REQUEST");
      }
    },
  };
  return { state, handlers };
}

async function openDesktop(backend: ReturnType<typeof makeBackend>) {
  const app = await open("../../App.tsx", {
    host: { params, handlers: backend.handlers },
    width: 1200,
    height: 800,
    platform: "linux",
  });
  await app.waitFor("id:ft-desktop");
  return app;
}

async function connectDevice(app: any, nodeId: string, name: string, transport = "lan-direct") {
  await app.host.send("plugin:file-transfer:mdns-found", {
    instanceName: `wasmnest-peer-${nodeId.slice(0, 8)}-node`,
    addresses: ["10.0.0.9"],
    port: 9000,
    txtRecords: { id: nodeId, name, cap: "1" },
  });
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId,
    connected: true,
    deviceName: name,
    transport,
  });
}

test("desktop renders remote files, pulls selection, uploads and toggles settings", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await connectDevice(app, NODE_A, "Laptop");

  await app.waitFor("id:ft-entry-Shared");
  await app.press("id:ft-entry-Shared");
  await app.waitFor("id:ft-entry-report.txt");

  // table header columns + file type icon are rendered
  expect(app.texts()).toContain("名称");
  expect(app.texts()).toContain("大小");
  expect(app.texts()).toContain("修改时间");
  expect(app.shows("id:ft-file-icon-report.txt")).toBe(true);
  expect(app.shows("id:ft-toggle-all")).toBe(true);

  await app.press("id:ft-select-report.txt");
  await app.waitUntil(() => app.shows("id:ft-download"));
  await app.press("id:ft-download");
  await app.waitUntil(() =>
    backend.state.commands.some((c) => c.command === "file-transfer.pull-files"),
  );
  const pull = backend.state.commands.find((c) => c.command === "file-transfer.pull-files");
  expect(pull?.args.dirId).toBe("root-1");
  expect(pull?.args.files).toEqual(["report.txt"]);

  await app.press("id:ft-upload");
  await app.waitUntil(() => backend.state.commands.some((c) => c.command === "file-transfer.enqueue"));
  expect(backend.state.commands.filter((c) => c.command === "file-transfer.pick-files").length).toBe(1);

  // settings: open, policy switch, relay reveal, update check, close
  await app.press("id:ft-settings");
  await app.waitFor("id:ft-settings-panel");
  await app.press("id:ft-policy-accept");
  await app.waitUntil(() =>
    backend.state.commands.some(
      (c) => c.command === "file-transfer.set-settings" && c.args.receivingPolicy === "accept",
    ),
  );
  await app.press("id:ft-update-check");
  await app.waitUntil(() => app.shows("id:ft-update-available"));
  expect(backend.state.updateChecks).toBe(1);
  expect(app.host.posts().some((p: any) => p.name === "route" && p.data?.route === "/settings")).toBe(true);
  await app.press("id:ft-settings-close");
  await app.waitUntil(() => !app.shows("id:ft-settings-panel"));
});

test("desktop batch/consent dialogs, clipboard copy, relay hint and back consumption", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await connectDevice(app, NODE_A, "Laptop");

  // incoming pending batch prompt accept
  await app.host.send("plugin:file-transfer:batches-changed", [
    {
      batchId: "batch-1",
      nodeId: NODE_B,
      peerName: "Phone",
      files: [{ path: "a.txt", size: 100 }],
      totalBytes: 100,
      createdAtMs: Date.now(),
    },
  ]);
  await app.waitFor("id:ft-batch-dialog");
  await app.press("id:ft-batch-accept");
  await app.waitUntil(() =>
    backend.state.commands.some(
      (c) => c.command === "file-transfer.approve-batch" && c.args.batchId === "batch-1",
    ),
  );
  await app.waitUntil(() => !app.shows("id:ft-batch-dialog"));

  // first-connect consent dialog: copy fingerprint then accept
  await app.host.send("plugin:file-transfer:consent-requested", {
    requestId: "req-1",
    nodeId: NODE_B,
    fingerprintShort: NODE_B.slice(0, 8),
    deviceName: "Phone",
  });
  await app.waitFor("id:ft-consent-dialog");
  await app.press("id:ft-consent-copy-fp");
  await app.waitUntil(() => backend.state.clipboard === NODE_B);
  await app.press("id:ft-consent-accept");
  await app.waitUntil(() =>
    backend.state.commands.some(
      (c) =>
        c.command === "file-transfer.respond-consent" &&
        c.args.requestId === "req-1" &&
        c.args.accepted === true,
    ),
  );

  // relay send hint: switch active connection to wan-relay and confirm
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    connected: true,
    deviceName: "Laptop",
    transport: "wan-relay",
  });
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    connected: false,
  });
  await app.host.send("plugin:file-transfer:connection-changed", {
    nodeId: NODE_A,
    connected: true,
    deviceName: "Laptop",
    transport: "wan-relay",
  });
  const before = backend.state.commands.filter((c) => c.command === "file-transfer.enqueue").length;
  await app.press("id:ft-upload");
  await app.waitFor("id:ft-relay-hint-dialog");
  await app.press("id:ft-confirm-ok");
  await app.waitUntil(
    () =>
      backend.state.commands.filter((c) => c.command === "file-transfer.enqueue").length ===
      before + 1,
  );

  // clear history confirm then back request consumption while settings open
  await app.press("id:ft-settings");
  await app.waitFor("id:ft-settings-panel");
  await app.host.send("backRequest", { requestId: 11 });
  await app.waitUntil(() => !app.shows("id:ft-settings-panel"));
  expect(backend.state.backResults.some((r) => r.id === 11 && r.consumed === true)).toBe(true);
  // queue panel opened by sending is the next back layer; then root falls through
  await app.host.send("backRequest", { requestId: 12 });
  await app.waitUntil(() => backend.state.backResults.some((r) => r.id === 12 && r.consumed === true));
  await app.host.send("backRequest", { requestId: 13 });
  await app.waitUntil(() => backend.state.backResults.some((r) => r.id === 13 && r.consumed === false));
});
test("desktop table layout, file icons and queue tabs at 1280 width", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    host: { params, handlers: backend.handlers },
    width: 1280,
    height: 800,
    platform: "linux",
  });
  await app.waitFor("id:ft-desktop");
  await connectDevice(app, NODE_A, "Laptop");
  await app.waitFor("id:ft-entry-Shared");
  await app.press("id:ft-entry-Shared");
  await app.waitFor("id:ft-entry-report.txt");

  expect(app.shows("id:ft-file-icon-report.txt")).toBe(true);
  expect(app.shows("id:ft-toggle-all")).toBe(true);
  expect(app.texts()).toContain("名称");

  await app.press("id:ft-queue");
  await app.waitFor("id:ft-queue-panel");
  await app.press("id:ft-queue-tab-history");
  await app.waitFor("id:ft-queue-empty-history");
  await app.press("id:ft-queue-tab-receiving");
  await app.waitFor("id:ft-queue-empty-receiving");
  await app.press("id:ft-queue-tab-all");
  await app.waitFor("id:ft-queue-empty-tasks");
});
