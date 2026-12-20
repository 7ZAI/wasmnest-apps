/** Pure formatting helpers shared by desktop and mobile. */

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function formatBytes(bytes: number | null | undefined, t?: Translate): string {
  const value = Math.max(0, Number(bytes) || 0);
  if (t) {
    if (value < 1024) return t("transfer.size.bytes", { value });
    const kb = value / 1024;
    if (kb < 1024) return t("transfer.size.kb", { value: kb.toFixed(1) });
    const mb = kb / 1024;
    if (mb < 1024) return t("transfer.size.mb", { value: mb.toFixed(1) });
    const gb = mb / 1024;
    return t("transfer.size.gb", { value: gb.toFixed(2) });
  }
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const amount = bytes / 1024 ** index;
  const digits = amount >= 100 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits)} ${units[index]}`;
}

export function formatSpeed(bytesPerSec: number, t?: Translate): string {
  return `${formatBytes(bytesPerSec, t)}/s`;
}

export function progressPercent(offset: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((offset / total) * 100)));
}

export function formatEta(seconds: number, t: Translate): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  if (seconds < 1) return t("transfer.eta.seconds", { count: 0 });
  if (seconds < 60) return t("transfer.eta.seconds", { count: Math.round(seconds) });
  const mins = Math.floor(seconds / 60);
  if (mins < 60) {
    return t("transfer.eta.minutes", { count: mins, seconds: Math.round(seconds % 60) });
  }
  return t("transfer.eta.hours", { count: Math.floor(mins / 60), minutes: mins % 60 });
}

export function displayName(remotePath: string): string {
  const clean = String(remotePath ?? "");
  const segments = clean.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (!last) return clean;
  return segments.length > 1 ? `${last} +${segments.length - 1}` : last;
}

export function formatModified(mtime: number | null | undefined): string {
  if (!mtime) return "—";
  try {
    return new Date(mtime * 1000).toLocaleDateString();
  } catch {
    return "—";
  }
}

export function formatClock(ms: number | null | undefined): string {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return "—";
  }
}

export function groupFingerprint(fingerprint: string, groupSize = 4): string[] {
  const clean = String(fingerprint ?? "").replace(/\s+/g, "");
  if (!clean) return [];
  const size = Math.max(1, groupSize);
  const groups: string[] = [];
  for (let i = 0; i < clean.length; i += size) groups.push(clean.slice(i, i + size));
  return groups;
}

export function maskRelayAddr(addr: string): string {
  const marker = "/p2p/";
  const index = addr.indexOf(marker);
  if (index < 0) return addr;
  const peer = addr.slice(index + marker.length);
  if (peer.length <= 10) return addr;
  return `${addr.slice(0, index + marker.length)}${peer.slice(0, 6)}…${peer.slice(-4)}`;
}

export function relaySourceKey(source: string | undefined): string {
  switch (source) {
    case "center":
      return "transfer.relayConfig.sourceCenter";
    case "cache":
      return "transfer.relayConfig.sourceCache";
    case "invite":
      return "transfer.relayConfig.sourceInvite";
    case "qr":
      return "transfer.relayConfig.sourceQr";
    case "sync":
      return "transfer.relayConfig.sourceSync";
    default:
      return "transfer.relayConfig.sourceUnknown";
  }
}

export function relayStateKey(state: string | undefined): string {
  switch (state) {
    case "relay-idle":
      return "transfer.relayConfig.stateIdle";
    case "relay-connecting":
      return "transfer.relayConfig.stateConnecting";
    case "relay-reserved":
      return "transfer.relayConfig.stateReserved";
    case "relay-lost":
      return "transfer.relayConfig.stateLost";
    default:
      return "transfer.relayConfig.stateUnknown";
  }
}

export function formatSyncedAt(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return "";
  }
}

export function formatTrustedDate(dateStr: string): string {
  if (!dateStr) return "";
  const date = new Date(dateStr);
  if (Number.isNaN(date.getTime())) return dateStr;
  try {
    return date.toLocaleString();
  } catch {
    return dateStr;
  }
}
