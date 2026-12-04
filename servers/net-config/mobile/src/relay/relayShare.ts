/**
 * 穿透配置分享（`wasmnest://relay-config/`）的解析与转中心导入载荷。
 *
 * 协议与 file-transfer 的分享产出方同口径：只含 relay 端点、空间码、来源展示名，
 * 不含长期密钥。空间码属于 file-transfer 的业务配置，本服务只取 relayAddrs；
 * PeerId 与指纹从地址 / 本地复算得出，不信任分享载荷自报。
 */
import {
  resolvePeerIdentity,
  type RelayImport,
} from '@net-config-shared/relay/relayImport'

/** 穿透配置分享前缀 */
export const RELAY_CONFIG_URI_PREFIX = 'wasmnest://relay-config/'

/** 载荷版本 */
export const RELAY_CONFIG_VERSION = 1

/** 载荷 kind */
export const RELAY_CONFIG_KIND = 'ft-relay-config'

/** 分享载荷（只取本服务需要的字段） */
export interface RelayConfigShare {
  relayAddrs: string[]
  room: string
  wanPolicy: 'allowed' | 'blocked'
  deviceName: string
  generatedAt: number
}

export type RelayConfigShareError =
  | 'malformed'
  | 'version-unsupported'
  | 'missing-relay'
  | 'address-invalid'

export type RelayConfigShareResult =
  | { ok: true; share: RelayConfigShare }
  | { ok: false; reason: RelayConfigShareError }

function decodeBase64UrlUtf8(input: string): string | null {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function isRelayEndpointAddr(addr: string): boolean {
  return (
    addr.startsWith('/') &&
    !/\s/.test(addr) &&
    addr.includes('/tcp/') &&
    addr.includes('/p2p/') &&
    !addr.includes('/p2p-circuit') &&
    !addr.includes('/ip4/0.0.0.0') &&
    !addr.includes('/ip6/::')
  )
}

/** relay 地址里的 PeerId（最后一段 `/p2p/<peerId>`；调用前已过端点形态校验） */
export function relayPeerIdOf(addr: string): string {
  const idx = addr.lastIndexOf('/p2p/')
  return idx < 0 ? '' : addr.slice(idx + '/p2p/'.length).trim()
}

/** 是否为穿透配置分享文本（入口分流用；只判前缀） */
export function isRelayConfigShare(text: unknown): boolean {
  return typeof text === 'string' && text.trim().startsWith(RELAY_CONFIG_URI_PREFIX)
}

/** 解析穿透配置分享（`wasmnest://relay-config/<base64url>` 或纯 JSON） */
export function parseRelayConfigShare(text: unknown): RelayConfigShareResult {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'malformed' }
  let jsonText = text.trim()
  if (jsonText.startsWith('wasmnest://')) {
    if (!jsonText.startsWith(RELAY_CONFIG_URI_PREFIX)) return { ok: false, reason: 'malformed' }
    const decoded = decodeBase64UrlUtf8(jsonText.slice(RELAY_CONFIG_URI_PREFIX.length).trim())
    if (decoded === null) return { ok: false, reason: 'malformed' }
    jsonText = decoded
  }

  let raw: unknown
  try {
    raw = JSON.parse(jsonText)
  } catch {
    return { ok: false, reason: 'malformed' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'malformed' }
  }
  const obj = raw as Record<string, unknown>
  if (obj.v !== RELAY_CONFIG_VERSION) return { ok: false, reason: 'version-unsupported' }
  if (obj.kind !== RELAY_CONFIG_KIND) return { ok: false, reason: 'malformed' }

  const relayRaw = obj.relayAddrs
  if (!Array.isArray(relayRaw) || relayRaw.length === 0) {
    return { ok: false, reason: 'missing-relay' }
  }
  const relayAddrs: string[] = []
  for (const item of relayRaw) {
    if (typeof item !== 'string') return { ok: false, reason: 'address-invalid' }
    const addr = item.trim()
    if (!isRelayEndpointAddr(addr)) return { ok: false, reason: 'address-invalid' }
    if (!relayAddrs.includes(addr)) relayAddrs.push(addr)
  }

  const room = typeof obj.room === 'string' ? obj.room.trim() : ''
  if (room !== '' && !/^[A-Za-z0-9_-]{1,64}$/.test(room)) {
    return { ok: false, reason: 'malformed' }
  }
  const wanPolicy = obj.wanPolicy
  if (wanPolicy !== 'allowed' && wanPolicy !== 'blocked') {
    return { ok: false, reason: 'malformed' }
  }
  const generatedAt =
    typeof obj.generatedAt === 'number' && Number.isFinite(obj.generatedAt)
      ? Math.max(0, Math.trunc(obj.generatedAt))
      : 0
  const deviceName = typeof obj.deviceName === 'string' ? obj.deviceName.trim() : ''

  return { ok: true, share: { relayAddrs, room, wanPolicy, deviceName, generatedAt } }
}

/**
 * 分享载荷 → 中心导入载荷。所有地址必须指向同一 relay；指纹本地从 PeerId 复算。
 * 分享只提供端点（空间码 / 策略留在 file-transfer），因此来源记为 text。
 */
export async function relayImportFromShare(share: RelayConfigShare): Promise<RelayImport | null> {
  const peerIds = new Set(share.relayAddrs.map(relayPeerIdOf).filter(Boolean))
  if (peerIds.size !== 1) return null
  const peerId = [...peerIds][0]
  const identity = await resolvePeerIdentity(peerId)
  if (!identity) return null
  return {
    relayAddrs: [...share.relayAddrs],
    peerId,
    peerIdSha256: identity.fingerprint,
    accessMode: null,
    relayVersion: null,
    controlProtocol: null,
    quota: null,
    source: 'text',
  }
}