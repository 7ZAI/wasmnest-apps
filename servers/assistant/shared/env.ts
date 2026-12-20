/**
 * NSH 宿主适配层（共享核不感知宿主：invoke / subscribe / apps / prefs）
 *
 * - 命令调用：`bridge.appInvoke(command, args)`；
 * - 插件事件：`bridge.onPluginEvent(event, handler)`（宿主按
 *   `contributes.uiEvents` 白名单投递；动态 topic `assistant:stream:<id>` 按名订阅）；
 * - 应用调用桥：先经 `host.call("apps.list"/"apps.invoke"/"apps.open")` 适配成
 *   共享核的 `AppInvokeBridge`；贡献面（overlay / settings_panel）无 `apps.*`
 *   白名单，不构建桥（显性无能力，不静默）；
 * - 界面偏好：`app.storage.get/set` 的 `nest.prefs` 合并写入。
 */
import type { HostBridge } from '../../../shared/nsh-sdk/index'
import {
  ASSISTANT_PROVIDERS_LIST_COMMAND,
  ASSISTANT_VAULT_GET_SECRET_COMMAND,
  providerSecretKey,
  type AppInvokeBridge,
  type AssistantAppDescriptor,
  type AssistantInvoke,
  type ProviderRecord,
} from './types'
import type { NestPreferences, NestPrefsAdapter } from './ui/prefs'

export interface AssistantEventSource {
  on(event: string, handler: (payload: unknown) => void): () => void
}

interface HostPluginInfo {
  id?: unknown
  name?: unknown
  version?: unknown
  state?: unknown
  service?: unknown
  contributes?: {
    assistantTools?: Array<{
      id?: unknown
      title?: unknown
      description?: unknown
      command?: unknown
      argsSchema?: unknown
      risk?: unknown
      output?: unknown
    }>
  }
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function asRisk(value: unknown): 'read' | 'ui' | 'write' | 'danger' {
  return value === 'ui' || value === 'write' || value === 'danger' ? value : 'read'
}

/**
 * 把宿主 `apps.list` 的 PluginInfo[] 映射为共享核的描述符。
 *
 * 已知平台缺口：NSH 宿主 `plugin_list_loaded` 不回传目标应用声明的
 * `contributes.assistantTools`（Contributions 只解析全局入口/悬浮球/设置面板/
 * 事件白名单），所以 `tools` 目前为空 —— `app.invoke.*` 工具无法从宿主快照装配；
 * `app.list` / `app.open` / `monitor.snapshot` 仍可用。平台补齐后本映射自动生效。
 */
export function mapHostPlugins(raw: unknown): AssistantAppDescriptor[] {
  if (!Array.isArray(raw)) return []
  const out: AssistantAppDescriptor[] = []
  for (const item of raw as HostPluginInfo[]) {
    if (!item || typeof item.id !== 'string' || !item.id) continue
    const tools = Array.isArray(item.contributes?.assistantTools)
      ? item.contributes!.assistantTools!.filter(
          (tool) => tool && typeof tool.id === 'string' && typeof tool.command === 'string',
        ).map((tool) => ({
          id: tool.id as string,
          title: asString(tool.title, tool.id as string),
          description: asString(tool.description),
          command: tool.command as string,
          argsSchema:
            tool.argsSchema && typeof tool.argsSchema === 'object'
              ? (tool.argsSchema as Record<string, unknown>)
              : { type: 'object', properties: {} },
          risk: asRisk(tool.risk),
          output: tool.output === 'text' ? ('text' as const) : ('json' as const),
        }))
      : []
    out.push({
      id: item.id,
      name: asString(item.name, item.id),
      version: asString(item.version),
      kind: item.service === true ? 'service' : 'app',
      state: asString(item.state, 'unknown'),
      tools,
    })
  }
  return out
}

/** 创建应用调用桥（仅主面且宿主声明 apps:control 时可用；贡献面返回 null） */
export function createAppsBridge(bridge: HostBridge): AppInvokeBridge | null {
  if (bridge.params.surface !== 'main' || !bridge.params.appsControl) return null
  const hostCall = bridge.hostCall.bind(bridge)
  return {
    async list(): Promise<AssistantAppDescriptor[]> {
      return mapHostPlugins(await hostCall<unknown>('apps.list', {}))
    },
    async invoke<T = unknown>(appId: string, command: string, args?: unknown): Promise<T> {
      return hostCall<T>('apps.invoke', { appId, command, args: args ?? {} })
    },
    async open(appId: string): Promise<void> {
      await hostCall('apps.open', { appId })
    },
  }
}

const PREFS_KEY = 'nest.prefs'

export function createPrefs(bridge: HostBridge): NestPrefsAdapter {
  return {
    async read(): Promise<NestPreferences | null> {
      try {
        const saved = await bridge.storageGet<NestPreferences>(PREFS_KEY)
        return saved && typeof saved === 'object' ? saved : null
      } catch {
        return null
      }
    },
    async write(value: NestPreferences): Promise<void> {
      const current = await bridge
        .storageGet<NestPreferences>(PREFS_KEY)
        .catch(() => null as NestPreferences | null)
      await bridge.storageSet(PREFS_KEY, { ...(current ?? {}), ...value })
    },
  }
}

export interface AssistantEnv {
  bridge: HostBridge
  invoke: AssistantInvoke
  subscribe: (event: string, handler: (payload: unknown) => void) => () => void
  events: AssistantEventSource
  apps: AppInvokeBridge | null
  prefs: NestPrefsAdapter
}

export function createAssistantEnv(bridge: HostBridge): AssistantEnv {
  const invoke: AssistantInvoke = (command, args) => bridge.appInvoke(command, args ?? null)
  const subscribe = (event: string, handler: (payload: unknown) => void): (() => void) =>
    bridge.onPluginEvent(event, handler)
  return {
    bridge,
    invoke,
    subscribe,
    events: { on: (event, handler) => subscribe(event, handler) },
    apps: createAppsBridge(bridge),
    prefs: createPrefs(bridge),
  }
}

/**
 * 读取供应商密钥槽（存在性 / 取值）。
 *
 * 不存在的槽返回 null（后端 `vault-get-secret` 对缺失槽返回 value=null，
 * 避免 NSH 错误信封丢失插件错误文案时无法区分「未设置」与「读取失败」）。
 */
export async function readProviderSecret(
  invoke: AssistantInvoke,
  providerId: string,
): Promise<string | null> {
  const res = await invoke<{ value?: string | null }>(ASSISTANT_VAULT_GET_SECRET_COMMAND, {
    key: providerSecretKey(providerId),
  })
  const value = res?.value
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** 探测每个供应商是否已设密钥（只记状态，不回显密钥内容） */
export async function probeKeySet(invoke: AssistantInvoke): Promise<Record<string, boolean>> {
  const res = await invoke<{ providers?: ProviderRecord[] }>(ASSISTANT_PROVIDERS_LIST_COMMAND)
  const providers = Array.isArray(res?.providers) ? res.providers : []
  const next: Record<string, boolean> = {}
  await Promise.all(
    providers.map(async (provider) => {
      try {
        next[provider.id] = (await readProviderSecret(invoke, provider.id)) !== null
      } catch {
        // 单个供应商密钥探测失败不假装「未设置」：标记为未知（undefined 由调用方省略徽标）
        next[provider.id] = false
      }
    }),
  )
  return next
}
