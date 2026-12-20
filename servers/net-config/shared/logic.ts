/**
 * 远程服务共享纯逻辑：命令名、落盘形态转换、探测错误分类、WAN 注册表分桶。
 *
 * 不依赖 UI 或宿主环境，可被两端界面与无头测试直接消费。
 */
import type { RelayImport } from "./relay/relayImport";
import type {
  HostPluginInfo,
  StoredRelaySettings,
  WanPolicyEntry,
} from "./types";

/** 命令名（manifest `contributes.commands` 的真源字面量） */
export const RELAY_COMMANDS = {
  get: "net-config.relay.get",
  save: "net-config.relay.save",
  clear: "net-config.relay.clear",
  probe: "net-config.relay.probe",
} as const;

export const WAN_POLICY_COMMANDS = {
  get: "net-config.wan-policy.get",
  set: "net-config.wan-policy.set",
  prune: "net-config.wan-policy.prune",
} as const;

/** 探测报告（能力域 `host-tunnel.probe-relay` 的 JSON 形状，v1） */
export interface RelayProbeReport {
  v: number;
  addr: string;
  peerId: string;
  peerIdSha256: string;
  handshakeMs: number;
  rttMs: number | null;
  checkedAt: string;
}

export type RelayProbeErrorKey =
  | "relay.probe.errorUnreachable"
  | "relay.probe.errorIdentity"
  | "relay.probe.errorAddress"
  | "relay.probe.errorRateLimited"
  | "relay.probe.errorNotConfigured"
  | "relay.probe.errorPermission"
  | "relay.probe.unsupported"
  | "relay.probe.errorUnknown";

export interface RelayProbeFailure {
  /** i18n 键（按错误码映射；未知码走 errorUnknown） */
  key: RelayProbeErrorKey;
  /** 原始错误码（未知码也保留，便于排查） */
  code: string;
  detail: string;
}

/** 错误码 → 文案键（能力域 `tunnel/probe.rs` 的词表） */
const ERROR_KEYS: Record<string, RelayProbeErrorKey> = {
  "relay-unreachable": "relay.probe.errorUnreachable",
  "relay-identity-mismatch": "relay.probe.errorIdentity",
  "relay-address-invalid": "relay.probe.errorAddress",
  "probe-rate-limited": "relay.probe.errorRateLimited",
  "relay-not-configured": "relay.probe.errorNotConfigured",
  "tunnel-unavailable": "relay.probe.unsupported",
  permission: "relay.probe.errorPermission",
};

export function probeErrorKey(code: string): RelayProbeErrorKey {
  return ERROR_KEYS[code] ?? "relay.probe.errorUnknown";
}

/**
 * `code: detail` → 结构化失败
 *
 * 只认「行首 kebab-case 码 + 冒号」：对不上形状的整串进 detail，不猜码——
 * 猜错会把权限拒绝渲染成「relay 不可达」。
 */
export function splitWireError(message: string): { code: string; detail: string } {
  const text = message.trim();
  const denied = "permission denied:";
  if (text.startsWith(denied)) {
    return { code: "permission", detail: text.slice(denied.length).trim() };
  }
  const match = /^([a-z][a-z0-9-]*):\s?([\s\S]*)$/.exec(text);
  if (!match) return { code: "", detail: text };
  return { code: match[1], detail: match[2].trim() };
}

/** 回执形状校验：能力域契约变动时显性报错，不把 undefined 当字段渲染 */
export function isProbeReport(value: unknown): value is RelayProbeReport {
  if (!value || typeof value !== "object") return false;
  const report = value as Record<string, unknown>;
  return (
    typeof report.addr === "string" &&
    typeof report.peerId === "string" &&
    typeof report.peerIdSha256 === "string" &&
    typeof report.handshakeMs === "number" &&
    (report.rttMs === null || typeof report.rttMs === "number") &&
    typeof report.checkedAt === "string"
  );
}

/** `RelayImport` → 落盘形态（`importedAt` 由中心在缺失时补，这里显式给当前时间） */
export function toStoredRelay(imported: RelayImport, now = new Date()): StoredRelaySettings {
  return {
    version: 1,
    relayAddrs: [...imported.relayAddrs],
    peerId: imported.peerId,
    peerIdSha256: imported.peerIdSha256,
    accessMode: imported.accessMode,
    relayVersion: imported.relayVersion,
    controlProtocol: imported.controlProtocol,
    quota: imported.quota,
    importedAt: now.toISOString(),
    source: imported.source,
  };
}

/** 注册表展示行 */
export interface WanPolicyRow {
  pluginId: string;
  /** 宿主清单里的显示名；读不到时回落插件 id */
  name: string;
  entry: WanPolicyEntry;
}

/**
 * 行的**生效**外网开关（与后端 `relay_center::allow_wan_for` 同口径）：
 * 缺字段 = 允许（未显式设置时 true）。
 */
export function effectiveAllowWan(entry: WanPolicyEntry | null): boolean {
  return entry?.allowWan ?? true;
}

/** 服务型 wasm 没有「外网暴露」语义，其条目视为失效 */
function isServiceKind(kind: string | undefined): boolean {
  return kind === "basic-service" || kind === "internal-business";
}

/**
 * 注册表条目按宿主清单分桶（纯函数，可测）。
 *
 * - 清单可用：业务列表 = 已安装且非服务型的条目；失效区 = 其余条目。
 * - 清单不可用：无法判断安装态，业务列表保留全部条目，失效区为空——
 *   调用方必须把 hostsError 上屏，不能把「读不到」显示成「全都没装」。
 */
export function partitionWanRows(
  entries: Record<string, WanPolicyEntry>,
  hosts: HostPluginInfo[],
  hostsLoaded: boolean,
): { rows: WanPolicyRow[]; orphans: WanPolicyRow[] } {
  const byId = new Map(
    hosts.filter((info) => Boolean(info?.id)).map((info) => [info.id, info]),
  );
  const all = Object.entries(entries)
    .map(([pluginId, entry]) => ({
      pluginId,
      name: byId.get(pluginId)?.name || pluginId,
      entry,
    }))
    .sort((a, b) => a.pluginId.localeCompare(b.pluginId));

  if (!hostsLoaded) return { rows: all, orphans: [] };

  const rows: WanPolicyRow[] = [];
  const orphans: WanPolicyRow[] = [];
  for (const row of all) {
    const known = byId.get(row.pluginId);
    if (known && !isServiceKind(known.kind)) {
      rows.push(row);
    } else {
      orphans.push(row);
    }
  }
  return { rows, orphans };
}

/** 服务器侧自检命令（探测能力未装配时的可操作出路） */
export const RELAY_DOCTOR_COMMAND = [
  "wasmnest-relay doctor --config /data/config.toml",
  "wasmnest-relay print-addrs --config /data/config.toml --json",
].join("\n");
