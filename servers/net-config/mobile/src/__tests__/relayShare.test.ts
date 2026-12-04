import { describe, expect, it } from 'vitest'
import {
  parseRelayConfigShare,
  relayImportFromShare,
  relayPeerIdOf,
} from '../relay/relayShare'

const PEER_ID = '12D3KooWEgB32or8rjD4jBv6KdABzehxstZ4oFVJV934U9GU387H'
const FINGERPRINT = 'd842779d48acb8694b01b0091b72e4b81f7a52bad4bca0ee03cf14e3c689cadb'
const ADDR = `/dns4/relay.example.com/tcp/4001/p2p/${PEER_ID}`

function base64Url(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function shareUri(payload: Record<string, unknown>): string {
  return `wasmnest://relay-config/${base64Url(JSON.stringify(payload))}`
}

describe('parseRelayConfigShare', () => {
  it('应解析 v1 分享并只取 relay 端点', () => {
    const result = parseRelayConfigShare(
      shareUri({
        v: 1,
        kind: 'ft-relay-config',
        relayAddrs: [ADDR],
        room: 'room_1',
        wanPolicy: 'allowed',
        generatedAt: 1,
      }),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.share.relayAddrs).toEqual([ADDR])
    expect(result.share.room).toBe('room_1')
  })

  it('未知版本 / 非目标 kind / circuit 地址显性拒绝', () => {
    expect(
      parseRelayConfigShare(shareUri({ v: 2, kind: 'ft-relay-config', relayAddrs: [ADDR] })),
    ).toEqual({ ok: false, reason: 'version-unsupported' })
    expect(
      parseRelayConfigShare(shareUri({ v: 1, kind: 'other', relayAddrs: [ADDR] })),
    ).toEqual({ ok: false, reason: 'malformed' })
    expect(
      parseRelayConfigShare(
        shareUri({ v: 1, kind: 'ft-relay-config', relayAddrs: [`${ADDR}/p2p-circuit`] }),
      ),
    ).toEqual({ ok: false, reason: 'address-invalid' })
  })

  it('能从地址提取 PeerId', () => {
    expect(relayPeerIdOf(ADDR)).toBe(PEER_ID)
  })
})

describe('relayImportFromShare', () => {
  it('应从 PeerId 本地复算指纹并生成中心导入载荷', async () => {
    const parsed = parseRelayConfigShare(
      shareUri({ v: 1, kind: 'ft-relay-config', relayAddrs: [ADDR], wanPolicy: 'allowed' }),
    )
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const imported = await relayImportFromShare(parsed.share)
    expect(imported).not.toBeNull()
    expect(imported?.peerId).toBe(PEER_ID)
    expect(imported?.peerIdSha256).toBe(FINGERPRINT)
    expect(imported?.relayAddrs).toEqual([ADDR])
    expect(imported?.source).toBe('text')
  })

  it('多 PeerId 地址不拼成一份导入载荷', async () => {
    const other = ADDR.replace(PEER_ID, '12D3KooWBSCkgKRqQWpPhGGC61TfEWno22bcEGXxQvohhPbQBkud')
    const imported = await relayImportFromShare({
      relayAddrs: [ADDR, other],
      room: '',
      wanPolicy: 'allowed',
      deviceName: '',
      generatedAt: 0,
    })
    expect(imported).toBeNull()
  })
})