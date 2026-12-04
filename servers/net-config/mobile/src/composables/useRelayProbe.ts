/**
 * relay 连通性探测（移动端）
 *
 * 只对已保存的中继地址做一次只读探测；地址不接受前端入参。宿主返回
 * `code: detail` 串，本层只拆码与明细，不把失败降级成「未配置」。
 */
import { ref, type Ref } from 'vue'
import type { NetConfigContext } from '../appContext'

export const RELAY_PROBE_COMMAND = 'net-config.relay.probe'

export interface RelayProbeReport {
  v: number
  addr: string
  peerId: string
  peerIdSha256: string
  handshakeMs: number
  rttMs: number | null
  checkedAt: string
}

export type RelayProbeErrorKey =
  | 'relay.probe.errorUnreachable'
  | 'relay.probe.errorIdentity'
  | 'relay.probe.errorAddress'
  | 'relay.probe.errorRateLimited'
  | 'relay.probe.errorNotConfigured'
  | 'relay.probe.errorPermission'
  | 'relay.probe.unsupported'
  | 'relay.probe.errorUnknown'

export interface RelayProbeFailure {
  key: RelayProbeErrorKey
  code: string
  detail: string
}

export interface RelayProbeState {
  running: Ref<boolean>
  report: Ref<RelayProbeReport | null>
  failure: Ref<RelayProbeFailure | null>
  run: () => Promise<void>
  reset: () => void
}

const ERROR_KEYS: Record<string, RelayProbeErrorKey> = {
  'relay-unreachable': 'relay.probe.errorUnreachable',
  'relay-identity-mismatch': 'relay.probe.errorIdentity',
  'relay-address-invalid': 'relay.probe.errorAddress',
  'probe-rate-limited': 'relay.probe.errorRateLimited',
  'relay-not-configured': 'relay.probe.errorNotConfigured',
  'tunnel-unavailable': 'relay.probe.unsupported',
  permission: 'relay.probe.errorPermission',
}

export function probeErrorKey(code: string): RelayProbeErrorKey {
  return ERROR_KEYS[code] ?? 'relay.probe.errorUnknown'
}

export function splitWireError(message: string): { code: string; detail: string } {
  const text = message.trim()
  const denied = 'permission denied:'
  if (text.startsWith(denied)) {
    return { code: 'permission', detail: text.slice(denied.length).trim() }
  }
  const match = /^([a-z][a-z0-9-]*):\s?([\s\S]*)$/.exec(text)
  if (!match) return { code: '', detail: text }
  return { code: match[1], detail: match[2].trim() }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function isProbeReport(value: unknown): value is RelayProbeReport {
  if (!value || typeof value !== 'object') return false
  const report = value as Record<string, unknown>
  return (
    typeof report.addr === 'string' &&
    typeof report.peerId === 'string' &&
    typeof report.peerIdSha256 === 'string' &&
    typeof report.handshakeMs === 'number' &&
    (report.rttMs === null || typeof report.rttMs === 'number') &&
    typeof report.checkedAt === 'string'
  )
}

export function useRelayProbe(context: NetConfigContext): RelayProbeState {
  const running = ref(false)
  const report = ref<RelayProbeReport | null>(null)
  const failure = ref<RelayProbeFailure | null>(null)

  function reset(): void {
    report.value = null
    failure.value = null
  }

  async function run(): Promise<void> {
    if (running.value) return
    running.value = true
    reset()
    try {
      const payload = await context.appInvoke<RelayProbeReport>(RELAY_PROBE_COMMAND)
      if (!isProbeReport(payload)) {
        throw new Error('unexpected payload from net-config.relay.probe')
      }
      report.value = payload
    } catch (error) {
      const { code, detail } = splitWireError(messageOf(error))
      failure.value = { key: probeErrorKey(code), code, detail }
    } finally {
      running.value = false
    }
  }

  return { running, report, failure, run, reset }
}