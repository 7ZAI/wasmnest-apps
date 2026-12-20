/** Wire → view-model normalization shared by the file-transfer store and tests. */
import type {
  HistoryEntry,
  MyDeviceInfo,
  PendingBatch,
  QueuedPull,
  ReceivingTask,
  RootItem,
  Settings,
  Task,
  TaskStateName,
  TrustedPeer,
} from "./types";
import { DEFAULT_SETTINGS } from "./types";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

export function displayNameFromFiles(files: unknown): string {
  const list = Array.isArray(files) ? files : [];
  const first = record(list[0]);
  const raw = String(first.path ?? first.relativePath ?? "file");
  const name = raw.split("/").pop() || raw;
  const extra = Math.max(0, list.length - 1);
  return extra > 0 ? `${name} +${extra}` : name;
}

export function firstRelPathFromFiles(files: unknown): string | null {
  const list = Array.isArray(files) ? files : [];
  const first = record(list[0]);
  const path = first.path ?? first.relativePath;
  return typeof path === "string" && path.length > 0 ? path : null;
}

export function mapTaskState(status: string): TaskStateName {
  if (status === "running" || status === "transferring") return "transferring";
  if (
    status === "pending" ||
    status === "paused" ||
    status === "completed" ||
    status === "failed" ||
    status === "rejected" ||
    status === "cancelled" ||
    status === "interrupted"
  ) {
    return status;
  }
  return "failed";
}

export function mapWireTask(raw: unknown): Task {
  const r = record(raw);
  const status = String(r.status ?? "");
  return {
    id: String(r.batchId ?? ""),
    direction: r.direction === "receive" || r.direction === "download" ? "download" : "upload",
    peer: {
      deviceId: String(r.nodeId ?? ""),
      name: String(r.peerName ?? ""),
    },
    remotePath: displayNameFromFiles(r.files),
    size: typeof r.totalBytes === "number" ? r.totalBytes : 0,
    offset: typeof r.transferredBytes === "number" ? r.transferredBytes : 0,
    rateBps: typeof r.rateBps === "number" ? r.rateBps : 0,
    state: mapTaskState(status),
    reason: typeof r.rejectReason === "string" ? r.rejectReason : null,
    initiator: "me",
    batchId: typeof r.batchId === "string" ? r.batchId : null,
    createdAt: typeof r.createdAtMs === "number" ? r.createdAtMs : 0,
    updatedAt: typeof r.updatedAtMs === "number" ? r.updatedAtMs : 0,
  };
}

export function mapPendingBatch(raw: unknown): PendingBatch {
  const r = record(raw);
  const files = Array.isArray(r.files) ? r.files : [];
  return {
    batchId: String(r.batchId ?? ""),
    peerId: String(r.nodeId ?? ""),
    peerName: String(r.peerName ?? ""),
    files: files.map((item) => {
      const f = record(item);
      return {
        relativePath: String(f.path ?? f.relativePath ?? ""),
        size: typeof f.size === "number" ? f.size : 0,
      };
    }),
    totalSize: typeof r.totalBytes === "number" ? r.totalBytes : 0,
    createdAt: typeof r.createdAtMs === "number" ? r.createdAtMs : 0,
  };
}

export function mapReceivingTask(raw: unknown): ReceivingTask {
  const r = record(raw);
  const status = String(r.status ?? "running");
  return {
    sessionId: String(r.batchId ?? ""),
    batchId: typeof r.batchId === "string" ? r.batchId : null,
    remotePath: displayNameFromFiles(r.files),
    relPath: firstRelPathFromFiles(r.files),
    size: typeof r.totalBytes === "number" ? r.totalBytes : 0,
    offset: typeof r.transferredBytes === "number" ? r.transferredBytes : 0,
    rateBps: typeof r.rateBps === "number" ? r.rateBps : 0,
    state: status === "running" ? "transferring" : status,
    reason: typeof r.detail === "string" ? r.detail : null,
    peerId: String(r.nodeId ?? ""),
    peerName: r.peerName ? String(r.peerName) : undefined,
    createdAt: typeof r.createdAtMs === "number" ? r.createdAtMs : 0,
    updatedAt: typeof r.updatedAtMs === "number" ? r.updatedAtMs : 0,
  };
}

export function mapHistoryEntry(raw: unknown): HistoryEntry {
  const r = record(raw);
  return {
    id: String(r.batchId ?? ""),
    direction: r.direction === "receive" ? "download" : "upload",
    initiator: r.direction === "receive" ? "peer" : "me",
    fileName: displayNameFromFiles(r.files),
    relPath: firstRelPathFromFiles(r.files),
    size: typeof r.totalBytes === "number" ? r.totalBytes : 0,
    state: (typeof r.status === "string" ? r.status : "failed") as HistoryEntry["state"],
    reason:
      typeof r.detail === "string"
        ? r.detail
        : typeof r.rejectReason === "string"
          ? r.rejectReason
          : null,
    peerName: String(r.peerName ?? ""),
    localPath: typeof r.localPath === "string" ? r.localPath : null,
    retryable: r.retryMeta != null,
    createdAt: typeof r.createdAtMs === "number" ? r.createdAtMs : 0,
    updatedAt: typeof r.updatedAtMs === "number" ? r.updatedAtMs : 0,
  };
}

export function mapQueuedPulls(raw: unknown): QueuedPull[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === "object")
    .map((item) => ({
      nodeId: typeof item.nodeId === "string" ? item.nodeId : "",
      relPath: typeof item.relPath === "string" ? item.relPath : "",
      size: typeof item.size === "number" ? item.size : 0,
    }))
    .filter((item) => item.relPath !== "");
}

function normalizePolicy(value: unknown): Settings["receivingPolicy"] {
  if (value === "always_accept" || value === "accept") return "accept";
  if (value === "always_deny" || value === "reject") return "reject";
  return "ask";
}

export function normalizeRootItems(raw: unknown): RootItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RootItem[] = [];
  for (const entry of raw) {
    const r = record(entry);
    const builtin = r.builtin === true || r.kind === "private_downloads";
    const name = String(r.name ?? r.path ?? r.id ?? "");
    const path = typeof r.path === "string" && r.path ? r.path : String(r.id ?? name);
    out.push({
      id: String(r.id ?? path),
      name,
      path,
      kind: builtin ? "private_downloads" : "folder",
    });
  }
  return out;
}

export function normalizeSettings(
  raw: unknown,
  isMobile: boolean,
): { settings: Settings; roots: RootItem[] } {
  const r = record(raw);
  const rawRoots = Array.isArray(r.roots) ? r.roots : [];
  const roots = normalizeRootItems(rawRoots);
  const defaultDir = isMobile ? "MediaStore/Downloads" : "";
  const settings: Settings = {
    downloadDir:
      typeof r.download_dir === "string"
        ? r.download_dir
        : typeof r.downloadDir === "string"
          ? r.downloadDir
          : defaultDir,
    receivingPolicy: normalizePolicy(r.policy_mode ?? r.policyMode ?? r.receivingPolicy),
    approvalTimeoutSec:
      typeof r.ask_timeout_sec === "number"
        ? r.ask_timeout_sec
        : typeof r.askTimeoutSec === "number"
          ? r.askTimeoutSec
          : 60,
    encryption: true,
    concurrency:
      typeof r.concurrency === "number"
        ? Math.min(8, Math.max(1, Math.round(r.concurrency)))
        : DEFAULT_SETTINGS.concurrency,
    allowWan: r.allow_wan !== false && r.allowWan !== false,
    relayMaxBytesPerTask:
      typeof r.relay_max_bytes_per_task === "number"
        ? Math.max(0, Math.round(r.relay_max_bytes_per_task))
        : 0,
    relayAddrs: Array.isArray(r.relay_addrs)
      ? r.relay_addrs.filter((x): x is string => typeof x === "string")
      : [],
  };
  return { settings, roots };
}

export function normalizeTrustedPeers(raw: unknown): TrustedPeer[] {
  if (!Array.isArray(raw)) return [];
  const out: TrustedPeer[] = [];
  for (const entry of raw) {
    const r = record(entry);
    const nodeId = String(r.nodeId ?? r.node_id ?? r.id ?? "");
    if (!nodeId) continue;
    out.push({
      nodeId,
      displayName: typeof r.displayName === "string" && r.displayName ? r.displayName : null,
      fingerprintShort:
        typeof r.fingerprintShort === "string" && r.fingerprintShort
          ? r.fingerprintShort
          : nodeId.slice(0, 8),
      addedAt: typeof r.addedAt === "string" ? r.addedAt : "",
    });
  }
  return out;
}

const RELAY_SOURCES = ["center", "cache", "invite", "qr", "sync"] as const;

export function normalizeMyDevice(raw: unknown): MyDeviceInfo {
  const r = record(raw);
  const source =
    typeof r.relaySource === "string" && (RELAY_SOURCES as readonly string[]).includes(r.relaySource)
      ? (r.relaySource as MyDeviceInfo["relaySource"])
      : undefined;
  return {
    supported: r.supported === true,
    reason: typeof r.reason === "string" ? r.reason : null,
    capabilities: {
      nodeInfo: record(r.capabilities).nodeInfo === true,
      relayReservation: record(r.capabilities).relayReservation === true,
    },
    relayAddrs: Array.isArray(r.relayAddrs)
      ? r.relayAddrs.filter((x): x is string => typeof x === "string")
      : [],
    relayCacheAddrs: Array.isArray(r.relayCacheAddrs)
      ? r.relayCacheAddrs.filter((x): x is string => typeof x === "string")
      : [],
    relayRoom: typeof r.relayRoom === "string" ? r.relayRoom : "",
    relaySource: source,
    relayOrigin: typeof r.relayOrigin === "string" ? r.relayOrigin : "",
    relaySyncedAt: typeof r.relaySyncedAt === "number" ? r.relaySyncedAt : 0,
    wanPolicy: r.wanPolicy === "blocked" ? "blocked" : "allowed",
    relayError: typeof r.relayError === "string" ? r.relayError : null,
    nodeId: typeof r.nodeId === "string" ? r.nodeId : undefined,
    deviceName: typeof r.deviceName === "string" ? r.deviceName : undefined,
    addrs: Array.isArray(r.addrs)
      ? r.addrs.filter((x): x is string => typeof x === "string")
      : undefined,
    relayState: typeof r.relayState === "string" ? r.relayState : undefined,
  };
}
