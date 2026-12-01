/**
 * Agent 智能体命令面（`agent.profile.*`）
 *
 * 红线与其余域一致：只经 `context.commands.execute`，不直连网络 / 文件 / 导航。
 * 后端已把 `profile-*` 业务码映射为注册后的完整 i18n key 信封，前端统一走
 * `resolvePluginErrorText` 解析，不再自持码表。
 */
import { COMMANDS, type BedcodeCommandId } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { resolvePluginErrorText } from '@/utils/pluginError'
import type {
  AgentOrchestrationUsage,
  AgentProfileInput,
  AgentProfileOptions,
  AgentProfileView,
} from './types'

export function useAgentProfiles(context: PluginContext) {
  const execute = <T>(command: BedcodeCommandId, args: unknown): Promise<T> =>
    invokeCommand<T>(context, command, args)

  return {
    list: async (): Promise<AgentProfileView[]> => {
      const raw = await execute<{ profiles: AgentProfileView[] }>(COMMANDS.AGENT_PROFILE_LIST, {})
      return raw.profiles ?? []
    },
    create: async (input: AgentProfileInput): Promise<AgentProfileView> => {
      const raw = await execute<{ profile: AgentProfileView }>(COMMANDS.AGENT_PROFILE_CREATE, input)
      return raw.profile
    },
    update: async (id: string, input: AgentProfileInput): Promise<AgentProfileView> => {
      const raw = await execute<{ profile: AgentProfileView }>(COMMANDS.AGENT_PROFILE_UPDATE, {
        id,
        ...input,
      })
      return raw.profile
    },
    remove: (id: string) => execute<{ deleted: boolean }>(COMMANDS.AGENT_PROFILE_DELETE, { id }),
    usage: async (id: string): Promise<AgentOrchestrationUsage[]> => {
      const raw = await execute<{ orchestrations: AgentOrchestrationUsage[] }>(
        COMMANDS.AGENT_PROFILE_USAGE,
        { id },
      )
      return raw.orchestrations ?? []
    },
    options: (cli: string) => execute<AgentProfileOptions>(COMMANDS.AGENT_PROFILE_OPTIONS, { cli }),
  }
}

export type AgentProfilesApi = ReturnType<typeof useAgentProfiles>

/** 池错误 → 文案：信封 code 已是注册后的完整 key，直接走通用解析与兜底。 */
export function resolveAgentProfileError(
  context: PluginContext,
  error: unknown,
  fallbackKey: string,
): string {
  return resolvePluginErrorText(context, error, fallbackKey)
}
