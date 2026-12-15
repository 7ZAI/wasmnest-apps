/**
 * ACP adapter / sidecar 命令面。
 *
 * 只经 `context.commands.execute`：探测、安装与诊断都由 Rust 侧完成，前端不直连
 * 网络 / 文件。安装是用户显式触发的长动作（npm 精确版本），调用方负责显示进度。
 */
import { COMMANDS, type BedcodeCommandId } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

export type AcpAdapterState =
  | 'ready'
  | 'cli-missing'
  | 'adapter-missing'
  | 'version-mismatch'
  | 'disabled'

export type AcpLoginState = 'logged-in' | 'logged-out' | 'unknown'

export interface AcpCliState {
  cli: string
  displayName: string
  installed: boolean
  adapterName: string
  npmPackage: string
  pinnedVersion: string
  adapterInstalled: boolean
  adapterVersion: string | null
  versionMatched: boolean
  adapterEntry: string | null
  login: AcpLoginState
  state: AcpAdapterState
  lastProbeAt: string
  lastError: string | null
  source: string
}

export interface AcpState {
  enabled: boolean
  protocolVersion: number
  sidecar: { source: string; version: string }
  clis: Record<string, AcpCliState>
}

export interface AcpDiagnostics {
  runId: string
  launchMode: 'terminal' | 'structured'
  agentId: string | null
  adapterName: string | null
  adapterVersion: string | null
  agentSessionId: string | null
  sidecarRunId: string | null
  failureCode: string | null
  failureSummary: string | null
  logPath: string | null
  logTail: string
}

export function useAcp(context: PluginContext) {
  const execute = <T>(command: BedcodeCommandId, args: unknown): Promise<T> =>
    invokeCommand<T>(context, command, args)

  return {
    state: () => execute<AcpState>(COMMANDS.AGENT_ACP_STATE, {}),
    install: (cli: string) => execute<AcpState>(COMMANDS.AGENT_ACP_INSTALL, { cli }),
    setEnabled: (enabled: boolean) =>
      execute<{ enabled: boolean }>(COMMANDS.AGENT_ACP_SET_ENABLED, { enabled }),
    diagnostics: (runId: string) =>
      execute<AcpDiagnostics>(COMMANDS.RUN_DIAGNOSTICS, { runId }),
  }
}

export type AcpApi = ReturnType<typeof useAcp>