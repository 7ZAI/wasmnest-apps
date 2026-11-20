/**
 * 业务 WAN 注册表读写
 *
 * 注册表是**策略**真源（按插件 id 的 allowWan），不是运行期端口 / 暴露规则——
 * 那些仍由各业务自己 `expose`。页面上的业务清单 = **注册表里已有的条目**：需要
 * 内网穿透的业务在激活时经 `wan-register` 互调自注册，未注册的业务不出现；
 * 宿主 `plugin_list_loaded` 只用于给已注册业务补显示名，不用于枚举业务。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { NetConfigContext } from '@/appContext'
import type { HostPluginInfo, WanPolicy, WanPolicyEntry } from '@/types'

export const WAN_POLICY_COMMANDS = {
  get: 'net-config.wan-policy.get',
  set: 'net-config.wan-policy.set',
} as const

/** 注册表展示行 */
export interface WanPolicyRow {
  pluginId: string
  /** 宿主清单里的显示名；读不到时回落插件 id */
  name: string
  entry: WanPolicyEntry | null
}

/**
 * 行的**生效**外网开关（与后端 `relay_center::allow_wan_for` 同口径）：
 * 缺字段 = 允许（spec「未显式设置时 true」）。
 *
 * 界面的徽标、计数与首次切换都必须走这里——直接读 `entry?.allowWan` 会把
 * 「缺字段」显示成「禁止」，与后端实际行为相反。
 */
export function effectiveAllowWan(entry: WanPolicyEntry | null): boolean {
  return entry?.allowWan ?? true
}

export interface WanPolicyState {
  policy: Ref<WanPolicy | null>
  rows: ComputedRef<WanPolicyRow[]>
  loadError: Ref<string | null>
  busy: Ref<boolean>
  load: () => Promise<void>
  set: (pluginId: string, allowWan: boolean) => Promise<void>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useWanPolicy(context: NetConfigContext): WanPolicyState {
  const policy = ref<WanPolicy | null>(null)
  const hosts = ref<HostPluginInfo[]>([])
  const loadError = ref<string | null>(null)
  const busy = ref(false)

  const rows = computed<WanPolicyRow[]>(() => {
    const entries = policy.value?.apps ?? {}
    // 显示名查找表：只补已注册业务的显示名，不枚举宿主清单
    // （未自注册的业务不属于这张注册表，不应出现）。
    const byId = new Map(
      hosts.value.filter((info) => Boolean(info?.id)).map((info) => [info.id, info]),
    )
    return Object.entries(entries)
      .map(([pluginId, entry]) => {
        const known = byId.get(pluginId)
        return {
          pluginId,
          name: known?.name || pluginId,
          entry,
        }
      })
      .sort((a, b) => a.pluginId.localeCompare(b.pluginId))
  })

  async function load(): Promise<void> {
    loadError.value = null
    try {
      const next = await context.appInvoke<WanPolicy>(WAN_POLICY_COMMANDS.get)
      if (!next || typeof next !== 'object' || typeof next.apps !== 'object') {
        throw new Error('unexpected payload from net-config.wan-policy.get')
      }
      policy.value = next
    } catch (error) {
      loadError.value = messageOf(error)
    }
    // 宿主清单只用于补名字：读不到不影响策略面（不把整张表打成不可用）
    try {
      const list = await context.hostInvoke<HostPluginInfo[]>('plugin_list_loaded')
      hosts.value = Array.isArray(list) ? list : []
    } catch {
      hosts.value = []
    }
  }

  async function set(pluginId: string, allowWan: boolean): Promise<void> {
    if (busy.value) return
    busy.value = true
    try {
      const next = await context.appInvoke<WanPolicy>(WAN_POLICY_COMMANDS.set, {
        pluginId,
        allowWan,
      })
      if (next && typeof next === 'object' && typeof next.apps === 'object') {
        policy.value = next
      }
      loadError.value = null
    } finally {
      busy.value = false
    }
  }

  return { policy, rows, loadError, busy, load, set }
}
