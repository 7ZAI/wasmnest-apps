/** File Transfer shared domain types (desktop + mobile NSH TSX). */

export type TaskDirection = "download" | "upload";
export type TaskStateName =
  | "transferring"
  | "pending"
  | "paused"
  | "completed"
  | "failed"
  | "rejected"
  | "cancelled"
  | "interrupted";
export type TaskInitiator = "me" | "peer";
export type ReceivingPolicy = "ask" | "accept" | "reject";

export interface PeerInfo {
  deviceId: string;
  name: string;
}

export interface Task {
  id: string;
  direction: TaskDirection;
  peer: PeerInfo;
  remotePath: string;
  size: number;
  offset: number;
  rateBps: number;
  state: TaskStateName;
  reason: string | null;
  initiator: TaskInitiator;
  batchId?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RemoteEntry {
  name: string;
  size: number;
  mtime: number;
  isDir: boolean;
}

export interface SharedRootRef {
  id: string;
  name: string;
}

export interface Crumb {
  name: string;
  path: string;
}

export interface Settings {
  downloadDir: string;
  concurrency: number;
  receivingPolicy: ReceivingPolicy;
  approvalTimeoutSec: number;
  encryption: boolean;
  allowWan: boolean;
  relayMaxBytesPerTask: number;
  relayAddrs: string[];
}

export const DEFAULT_SETTINGS: Settings = {
  downloadDir: "",
  concurrency: 3,
  receivingPolicy: "ask",
  approvalTimeoutSec: 60,
  encryption: true,
  allowWan: true,
  relayMaxBytesPerTask: 0,
  relayAddrs: [],
};

/** A shared-folder item returned by get-settings (desktop id/path, mobile SAF tree). */
export interface RootItem {
  id: string;
  name: string;
  path: string;
  kind: "folder" | "private_downloads";
}

export interface HostCapabilities {
  nodeInfo: boolean;
  relayReservation: boolean;
}

export type RelaySource = "center" | "cache" | "invite" | "qr" | "sync";

export interface MyDeviceInfo {
  supported: boolean;
  reason?: string | null;
  capabilities: HostCapabilities;
  relayAddrs: string[];
  relayCacheAddrs?: string[];
  relayRoom?: string;
  relaySource?: RelaySource;
  relayOrigin?: string;
  relaySyncedAt?: number;
  wanPolicy?: "allowed" | "blocked";
  relayError?: string | null;
  nodeId?: string;
  deviceName?: string;
  addrs?: string[];
  relayState?: string;
}

export const EMPTY_MY_DEVICE: MyDeviceInfo = {
  supported: false,
  reason: "host-unsupported",
  capabilities: { nodeInfo: false, relayReservation: false },
  relayAddrs: [],
};

export type HistoryState = "completed" | "failed" | "rejected" | "cancelled" | "interrupted";

export interface PendingBatch {
  batchId: string;
  peerId?: string;
  peerName: string;
  files: { relativePath: string; size: number }[];
  totalSize: number;
  createdAt: number;
}

export interface ReceivingTask {
  sessionId: string;
  batchId?: string | null;
  remotePath: string;
  relPath?: string | null;
  size: number;
  offset: number;
  rateBps?: number;
  state: string;
  reason?: string | null;
  peerId: string;
  peerName?: string;
  createdAt: number;
  updatedAt: number;
}

export interface HistoryEntry {
  id: string;
  direction: TaskDirection;
  initiator: TaskInitiator;
  fileName: string;
  relPath?: string | null;
  size: number;
  state: HistoryState;
  reason?: string | null;
  peerName: string;
  localPath?: string | null;
  retryable?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface QueuedPull {
  nodeId: string;
  relPath: string;
  size: number;
}

export interface TransferToast {
  id: number;
  name: string;
  count: number;
  totalSize?: number;
  mode: "batch" | "per-file";
}

export interface TrustedPeer {
  nodeId: string;
  displayName: string | null;
  fingerprintShort: string;
  addedAt: string;
}

export type TrustedLoadState = "idle" | "loading" | "ready" | "error";

export interface ConsentRequest {
  requestId: string;
  nodeId: string;
  fingerprintShort: string;
  deviceName: string | null;
}

export type ToastTone = "info" | "success" | "error";

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

export type MobileTab = "devices" | "browse" | "transfers";
export type QueueTab = "all" | "sending" | "receiving" | "history";
export type TransferFilter = "all" | "sending" | "receiving" | "history";

export function isTerminalState(state: TaskStateName): boolean {
  return (
    state === "completed" ||
    state === "failed" ||
    state === "rejected" ||
    state === "cancelled" ||
    state === "interrupted"
  );
}

export function isActiveState(state: TaskStateName): boolean {
  return state === "transferring" || state === "pending" || state === "paused";
}

export function mapRejectReasonKey(reason: string | null | undefined): string {
  switch (reason) {
    case "duplicate-name":
    case "DuplicateName":
      return "duplicateName";
    case "user-rejected":
    case "UserRejected":
      return "rejectedByUser";
    case "timeout":
    case "Timeout":
      return "noResponse";
    case "policy-denied":
    case "PolicyDenied":
      return "policyDenied";
    default:
      return "unknown";
  }
}
