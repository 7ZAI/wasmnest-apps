/**
 * 设备发现地址证据（移动端）：mDNS 多地址候选、mDNS goodbye 摘除 LAN、
 * 中继会合快照消失后 circuit 候选不得残留。
 *
 * 这些判据直接决定设备行「内网 / 外网」标注与拨号候选：地址证据残留会让
 * 用户看到一个拨不通的入口。
 */
import { describe, it, expect } from 'vitest'
import {
  applyLost,
  deriveDeviceRows,
  lanMultiaddrs,
  mergeRelayDevices,
  parseFoundPayload,
  parseRelayDevicesPayload,
} from '../deviceState'

const NODE = 'a'.repeat(64)
const RELAY_BASE = '/ip4/203.0.113.9/tcp/4001/p2p/12D3KooWRelay'
const CIRCUIT = `${RELAY_BASE}/p2p-circuit/p2p/12D3KooWTarget`
const INSTANCE = 'wasmnest-peer-aaaaaaaa._wasmnest-peer._tcp.local.'

function found(overrides: Record<string, unknown> = {}) {
  return {
    instanceName: INSTANCE,
    addresses: ['192.168.1.7'],
    port: 47613,
    txtRecords: { id: NODE, name: 'Desk', ver: '1', cap: '1' },
    ...overrides,
  }
}

describe('mDNS 多地址候选', () => {
  it('IPv4/IPv6 全部转 multiaddr，重复/不可拨地址跳过', () => {
    expect(lanMultiaddrs(['192.168.1.7', '10.0.0.9', 'fe80::1', '192.168.1.7'], 47613)).toEqual([
      '/ip4/192.168.1.7/tcp/47613',
      '/ip4/10.0.0.9/tcp/47613',
      '/ip6/fe80::1/tcp/47613',
    ])
    expect(lanMultiaddrs(['0.0.0.0', '::', 'fe80::1%eth0'], 47613)).toEqual([])
    expect(lanMultiaddrs(['192.168.1.7'], 0)).toEqual([])
  })

  it('parseFoundPayload 保留全部地址（首址仍是 addr/port 三元组）', () => {
    const parsed = parseFoundPayload(found({ addresses: ['192.168.1.7', '10.0.0.9'] }))!
    expect(parsed.addr).toBe('192.168.1.7')
    expect(parsed.lanAddrs).toEqual([
      '/ip4/192.168.1.7/tcp/47613',
      '/ip4/10.0.0.9/tcp/47613',
    ])
  })

  it('mDNS goodbye 摘除 LAN 候选（addr/port/lanAddrs 同时失效）', () => {
    const parsed = parseFoundPayload(found({ addresses: ['192.168.1.7', '10.0.0.9'] }))!
    // 同一设备仍在中继快照里：行保留，但 LAN 证据必须全部摘除
    const [lost] = applyLost([{ ...parsed, relay: true }], INSTANCE)
    expect(lost.addr).toBe('')
    expect(lost.port).toBe(0)
    expect(lost.lanAddrs).toEqual([])
  })
})

describe('中继会合快照消失', () => {
  it('非配对行清除 circuit 候选：wanAvailable 不再假阳性', () => {
    const relay = parseRelayDevicesPayload({
      devices: [
        { nodeId: NODE, peerId: 'p1', deviceName: 'Desk', addrs: [CIRCUIT], lastSeenMs: 1 },
      ],
    })[0]!
    const withLan = {
      ...relay,
      addr: '192.168.1.7',
      port: 47613,
      lanAddrs: ['/ip4/192.168.1.7/tcp/47613'],
    }
    const [kept] = mergeRelayDevices([withLan], [], 2000, new Set())
    expect(kept.relay).toBe(false)
    expect(kept.addrs).toEqual([])
    const row = deriveDeviceRows({
      devices: [kept],
      connectingIds: new Set(),
      connectedIds: new Set(),
      dialErrors: {},
      activePeerId: '',
    })[0]
    expect(row.lanAvailable).toBe(true)
    expect(row.wanAvailable).toBe(false)
    expect(row.connectionModes).toBe('lan')
  })

  it('配对设备的候选来自连接串：circuit 保留', () => {
    const relay = parseRelayDevicesPayload({
      devices: [{ nodeId: NODE, addrs: [CIRCUIT], lastSeenMs: 1 }],
    })[0]!
    const [kept] = mergeRelayDevices([{ ...relay, paired: true }], [], 2000, new Set())
    expect(kept.addrs).toEqual([CIRCUIT])
    const row = deriveDeviceRows({
      devices: [kept],
      connectingIds: new Set(),
      connectedIds: new Set(),
      dialErrors: {},
      activePeerId: '',
    })[0]
    expect(row.wanAvailable).toBe(true)
  })
})