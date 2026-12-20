/**
 * 设备配对域类型（切片 2）
 *
 * 与插件命令面的 camelCase 回执同形：`session.pairing.*` / `session.devices.*` /
 * `session.network.info`。展示层只消费本文件类型。
 */

/** 配对码信息（`session.pairing.generate` / `status` 回执） */
export interface PairingCodeInfo {
  code: string;
  /** 创建时刻（RFC3339） */
  created_at: string;
  /** 有效期（秒） */
  expires_in: number;
}

/** 已配对设备（`session.devices.paired-list` 元素） */
export interface PairedDeviceInfo {
  id: string;
  deviceName: string;
  deviceFingerprint: string;
  address?: string | null;
  pairedAt: string;
  lastSeen?: string | null;
  connectCount: number;
}

/** 网络信息（`session.network.info`） */
export interface LocalNetworkInfo {
  port: number;
  addresses: string[];
}

/** 连接历史条目（`session.devices.history-list` 元素） */
export interface ConnectionHistoryEntry {
  id: number;
  deviceId: string;
  authMethod: string;
  result: string;
  address: string | null;
  connectedAt: string;
  disconnectedAt: string | null;
}

/** 设备事件载荷（`device:connected` / `device:disconnected`） */
export interface DeviceEventPayload {
  fingerprint?: string;
  deviceName?: string;
}

/** 展示分组：在线 / 离线 */
export interface PairedDeviceGroups {
  online: PairedDeviceInfo[];
  offline: PairedDeviceInfo[];
}