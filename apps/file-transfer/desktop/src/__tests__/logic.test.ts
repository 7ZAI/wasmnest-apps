import { describe, expect, test } from "nsh/test";
import {
  applyLost,
  deriveDeviceRows,
  dialFailureFromResult,
  mergeRelayDevices,
  parseFoundPayload,
  parseRelayDiscoveryPayload,
  parseRelayDevicesPayload,
} from "../../../shared/deviceState";
import { parseErrorEnvelope, isCancelledError, isUnsupportedError } from "../../../shared/errors";
import {
  displayName,
  formatBytes,
  groupFingerprint,
  maskRelayAddr,
  progressPercent,
  relayStateKey,
} from "../../../shared/format";
import {
  mapHistoryEntry,
  mapPendingBatch,
  mapQueuedPulls,
  mapReceivingTask,
  mapWireTask,
  normalizeMyDevice,
  normalizeRootItems,
  normalizeSettings,
  normalizeTrustedPeers,
} from "../../../shared/mappers";
import {
  buildRelayConfigShare,
  buildRemotePeerLink,
  parseRelayConfigShare,
  parseRemotePeerLink,
} from "../../../shared/pairingLink";
import { createQrMatrix, planQrCanvas } from "../../../shared/qr";
import { historyReason, reasonText } from "../../../shared/taskReason";
import { normalizeLocale, translate } from "../../../shared/i18n/index";

const NODE_A = "a".repeat(64);
const NODE_B = "b".repeat(64);

describe("file-transfer pure logic", () => {
  test("format helpers cover bytes, names, fingerprints and relay labels", () => {
    expect(formatBytes(0)).toBe("—");
    expect(formatBytes(1024)).toBe("1.00 KB");
    expect(formatBytes(10 * 1024 * 1024)).toBe("10.0 MB");
    expect(progressPercent(50, 200)).toBe(25);
    expect(progressPercent(1, 0)).toBeNull();
    expect(displayName("dir/sub/report.pdf")).toBe("report.pdf +2");
    expect(displayName("single.txt")).toBe("single.txt");
    expect(groupFingerprint("abc def", 2)).toEqual(["ab", "cd", "ef"]);
    expect(maskRelayAddr("/ip4/1.2.3.4/tcp/4001/p2p/abcdef1234567890")).toBe(
      "/ip4/1.2.3.4/tcp/4001/p2p/abcdef…7890",
    );
    expect(relayStateKey("relay-lost")).toBe("transfer.relayConfig.stateLost");
    expect(relayStateKey("mystery")).toBe("transfer.relayConfig.stateUnknown");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(translate("zh-CN", "transfer.devices.modeBoth")).toBe("内网+外网");
    expect(translate("en", "transfer.settings.sharedRoots")).toBe("Shared folders");
  });

  test("settings normalization maps wire values and policy aliases", () => {
    const desktop = normalizeSettings(
      {
        policy_mode: "always_accept",
        ask_timeout_sec: 45,
        concurrency: 99,
        download_dir: "/tmp/dl",
        allow_wan: false,
        relay_max_bytes_per_task: 1048576,
        relay_addrs: ["/ip4/1.1.1.1/tcp/4001/p2p/x", 3],
        roots: [{ id: "r1", name: "Docs", path: "/home/docs" }],
      },
      false,
    );
    expect(desktop.settings.receivingPolicy).toBe("accept");
    expect(desktop.settings.approvalTimeoutSec).toBe(45);
    expect(desktop.settings.concurrency).toBe(8);
    expect(desktop.settings.downloadDir).toBe("/tmp/dl");
    expect(desktop.settings.allowWan).toBe(false);
    expect(desktop.settings.relayAddrs).toEqual(["/ip4/1.1.1.1/tcp/4001/p2p/x"]);
    expect(desktop.roots).toEqual([{ id: "r1", name: "Docs", path: "/home/docs", kind: "folder" }]);

    const mobile = normalizeSettings(
      {
        roots: [
          { id: "content://tree/1", name: "Download", builtin: true },
          { id: "content://tree/2", name: "Pictures" },
        ],
      },
      true,
    );
    expect(mobile.settings.downloadDir).toBe("MediaStore/Downloads");
    expect(mobile.settings.receivingPolicy).toBe("ask");
    expect(mobile.roots[0]?.kind).toBe("private_downloads");
    expect(mobile.roots[1]?.path).toBe("content://tree/2");
    expect(normalizeRootItems("bad")).toEqual([]);
  });

  test("wire mappers normalize tasks, batches, receiving, history and queue pulls", () => {
    const task = mapWireTask({
      batchId: "b1",
      direction: "send",
      nodeId: NODE_A,
      peerName: "Laptop",
      status: "running",
      files: [{ path: "docs/a.txt", size: 10 }, { path: "docs/b.txt", size: 20 }],
      totalBytes: 30,
      transferredBytes: 12,
      rateBps: 2048,
      createdAtMs: 100,
      updatedAtMs: 200,
    });
    expect(task.id).toBe("b1");
    expect(task.direction).toBe("upload");
    expect(task.state).toBe("transferring");
    expect(task.remotePath).toBe("a.txt +1");
    expect(task.peer.name).toBe("Laptop");

    const rec = mapReceivingTask({
      batchId: "r1",
      status: "running",
      files: [{ path: "video.mp4" }],
      totalBytes: 100,
      transferredBytes: 40,
      rateBps: 10,
      nodeId: NODE_B,
    });
    expect(rec.state).toBe("transferring");
    expect(rec.relPath).toBe("video.mp4");

    const history = mapHistoryEntry({
      batchId: "h1",
      direction: "receive",
      status: "completed",
      files: [{ path: "pic.png" }],
      retryMeta: { paths: [] },
    });
    expect(history.direction).toBe("download");
    expect(history.initiator).toBe("peer");
    expect(history.retryable).toBe(true);

    const batch = mapPendingBatch({
      batchId: "p1",
      peerName: "Phone",
      files: [{ path: "a", size: 3 }],
      totalBytes: 3,
    });
    expect(batch.files[0]?.relativePath).toBe("a");
    expect(mapQueuedPulls([{ nodeId: NODE_A, relPath: "x", size: 1 }, { relPath: "" }, null])).toHaveLength(1);
    expect(normalizeTrustedPeers([{ nodeId: NODE_A, displayName: "PC", addedAt: "2026-01-02T03:04:05Z" }])[0]?.fingerprintShort).toBe("aaaaaaaa");
  });

  test("my device normalization keeps capabilities and relay source vocabulary", () => {
    const info = normalizeMyDevice({
      supported: true,
      relayAddrs: ["/ip4/1.1.1.1/tcp/4001/p2p/r", 4],
      relaySource: "qr",
      relayOrigin: "qr",
      relayRoom: "room-1",
      wanPolicy: "blocked",
      capabilities: { nodeInfo: true, relayReservation: true },
      nodeId: NODE_A,
      addrs: ["/ip4/10.0.0.1/tcp/9000"],
    });
    expect(info.supported).toBe(true);
    expect(info.relayAddrs).toHaveLength(1);
    expect(info.relaySource).toBe("qr");
    expect(info.wanPolicy).toBe("blocked");
    expect(info.capabilities.relayReservation).toBe(true);
    expect(normalizeMyDevice({ relaySource: "bogus" }).relaySource).toBeUndefined();
  });

  test("discovery payloads map into ledger rows with connection modes", () => {
    const found = parseFoundPayload({
      instanceName: "wasmnest-peer-aaaaaaaa-laptop",
      addresses: ["10.0.0.5", "192.168.1.5"],
      port: 9000,
      txtRecords: { id: NODE_A, name: "Laptop", cap: "1" },
    });
    expect(found?.deviceName).toBe("Laptop");
    expect(found?.lanAddrs?.length).toBe(2);
    expect(found?.fileTransfer).toBe(true);

    const relay = parseRelayDevicesPayload({
      devices: [
        {
          nodeId: NODE_B,
          deviceName: "Phone",
          addrs: ["/ip4/1.2.3.4/tcp/4001/p2p/r/p2p-circuit"],
        },
      ],
    });
    expect(relay).toHaveLength(1);
    expect(relay[0]?.relay).toBe(true);

    const merged = mergeRelayDevices([found!], relay, 5000, new Set());
    expect(merged).toHaveLength(2);
    expect(merged.find((d) => d.nodeId === NODE_A)?.lastSeenMs).toBe(found!.lastSeenMs);

    const rows = deriveDeviceRows({
      devices: merged,
      connectingIds: new Set(),
      connectedIds: new Set([NODE_A]),
      dialErrors: {},
      activePeerId: NODE_A,
      transports: { [NODE_A]: "lan-direct" },
    });
    expect(rows.find((r) => r.nodeId === NODE_A)?.isActive).toBe(true);
    expect(rows.find((r) => r.nodeId === NODE_A)?.connectionModes).toBe("lan");
    expect(rows.find((r) => r.nodeId === NODE_B)?.connectionModes).toBe("wan");

    const lost = applyLost(merged, "wasmnest-peer-aaaaaaaa-x", 9000);
    expect(lost.find((d) => d.nodeId === NODE_A)).toBeUndefined();

    expect(parseRelayDiscoveryPayload({ status: "denied", error: "not allowed" })?.status).toBe("denied");
    expect(parseRelayDiscoveryPayload({ devices: [] })).toBeNull();
    expect(dialFailureFromResult({ status: "timeout" })?.code).toBe("timeout");
  });

  test("pairing and relay share payloads round-trip and reject invalid input", () => {
    const link = buildRemotePeerLink({
      nodeId: NODE_A,
      addrs: ["/ip4/10.0.0.2/tcp/9000"],
      deviceName: "Desk",
    });
    const parsed = parseRemotePeerLink(link);
    expect(parsed.ok && parsed.link.nodeId).toBe(NODE_A);
    expect(parsed.ok && parsed.link.deviceName).toBe("Desk");

    const share = buildRelayConfigShare({
      relayAddrs: ["/ip4/1.2.3.4/tcp/4001/p2p/relay"],
      room: "team-1",
      wanPolicy: "allowed",
      deviceName: "Desk",
      generatedAt: 123,
    });
    const parsedShare = parseRelayConfigShare(share);
    expect(parsedShare.ok && parsedShare.share.relayAddrs[0]).toContain("/p2p/relay");
    expect(parsedShare.ok && parsedShare.share.room).toBe("team-1");
    expect(parseRelayConfigShare("wasmnest://pair/abc").ok).toBe(false);
    expect(parseRemotePeerLink("wasmnest://pair/bad").ok).toBe(false);
  });

  test("reason mapping never leaks raw wire codes and falls back to state", () => {
    const t = (key: string) => key;
    expect(reasonText("rejected", "UserRejected", t)).toBe("transfer.error.rejectedByUser");
    expect(reasonText("failed", "duplicate-name", t)).toBe("transfer.error.duplicateName");
    expect(reasonText("failed", "wire-raw-detail", t)).toBe("transfer.task.state.failed");
    expect(historyReason("rejected", "Timeout", t)).toBe("transfer.error.noResponse");
    expect(historyReason("completed", null, t)).toBe("");
  });

  test("host error parsing and QR matrix generation", () => {
    const env = Object.assign(
      new Error(JSON.stringify({ code: "ERR_NSH_HOST_ERROR", params: { upstream_code: "peer.offline" } })),
      { code: "ERR_NSH_HOST_ERROR" },
    );
    expect(parseErrorEnvelope(env)).toEqual({ code: "peer.offline", detail: env.message });
    expect(isCancelledError(new Error("User cancelled picker"))).toBe(true);
    expect(isUnsupportedError(new Error("not supported on host"))).toBe(true);

    const matrix = createQrMatrix("wasmnest://relay-config/example");
    expect(matrix.size).toBeGreaterThanOrEqual(21);
    expect(matrix.data.length).toBe(matrix.size * matrix.size);
    const plan = planQrCanvas(matrix.size, 2);
    expect(plan.totalModules).toBe(matrix.size + 4);
    expect(plan.cell).toBeGreaterThan(0);
  });
});
