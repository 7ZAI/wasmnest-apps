/**
 * 业务 WAN 注册表读写
 *
 * 注册表是**策略**真源（按插件 id 的 allowWan），不是运行期端口 / 暴露规则——
 * 那些仍由各业务自己 `expose`。页面上的业务清单 = 注册表条目与宿主安装清单的交集：
 * 需要内网穿透的业务在激活时经 `wan-register` 互调自注册；未安装的条目归入失效区，
 * 不再计入业务列表。宿主清单读取失败时退回展示全部条目并显性提示，不能把
 * 「读不到」显示成「全都没装」。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { NetConfigContext } from '@/appContext'
import type {
  HostPluginInfo,
  WanPolicy,
  WanPolicyEntry,
  WanPolicyPruneResult,
} from '@/types'

export const WAN_POLICY_COMMANDS = {
  get: 'net-config.wan-policy.get',
  set: 'net-config.wan-policy.set',
  prune: 'net-config.wan-policy.prune',
} as const

/** 注册表展示行 */
export interface WanPolicyRow {
  pluginId: string
  /** 宿主清单里的显示名；读不到时回落插件 id */
  name: string
  entry: WanPolicyEntry
}

/**
 * 行的**生效**外网开关（与后端 `relay_center::allow_wan_for` 同口径）：
 * 缺字段 = 允许（未显式设置时 true）。
 *
 * 界面的徽标、计数与首次切换都必须走这里——直接读 `entry?.allowWan` 会把
 * 「缺字段」显示成「禁止」，与后端实际行为相反。
 */
export function effectiveAllowWan(entry: WanPolicyEntry | null): boolean {
  return entry?.allowWan ?? true
}

/** 服务型 wasm 没有「外网暴露」语义，其条目视为失效 */
function isServiceKind(kind: string | undefined): boolean {
  return kind === 'basic-service' || kind === 'internal-business'
}

/**
 * 注册表条目按宿主清单分桶（纯函数，可测）。
 *
 * - 清单可用：业务列表 = 已安装且非服务型的条目；失效区 = 其余条目
 *   （未安装，或宿主把该 id 标成服务型）。
 * - 清单不可用：无法判断安装态，业务列表保留全部条目，失效区为空——
 *   调用方必须把 `hostsError` 上屏，不能把「读不到」显示成「全都没装」。
 */
export function partitionWanRows(
  entries: Record<string, WanPolicyEntry>,
  hosts: HostPluginInfo[],
  hostsLoaded: boolean,
): { rows: WanPolicyRow[]; orphans: WanPolicyRow[] } {
  const byId = new Map(
    hosts.filter((info) => Boolean(info?.id)).map((info) => [info.id, info]),
  )
  const all = Object.entries(entries)
    .map(([pluginId, entry]) => ({
      pluginId,
      name: byId.get(pluginId)?.name || pluginId,
      entry,
    }))
    .sort((a, b) => a.pluginId.localeCompare(b.pluginId))

  if (!hostsLoaded) return { rows: all, orphans: [] }

  const rows: WanPolicyRow[] = []
  const orphans: WanPolicyRow[] = []
  for (const row of all) {
    const known = byId.get(row.pluginId)
    if (known && !isServiceKind(known.kind)) {
      rows.push(row)
    } else {
      orphans.push(row)
    }
  }
  return { rows, orphans }
}

export interface WanPolicyState {
  policy: Ref<WanPolicy | null>
  rows: ComputedRef<WanPolicyRow[]>
  /** 注册表里有、但宿主清单判定为未安装或服务型的条目 */
  orphanRows: ComputedRef<WanPolicyRow[]>
  /** 宿主清单读取失败原因（非 null 时不做失效判定） */
  hostsError: Ref<string | null>
  loadError: Ref<string | null>
  busy: Ref<boolean>
  load: () => Promise<void>
  set: (pluginId: string, allowWan: boolean) => Promise<void>
  /** 删除当前失效区的全部条目，返回实际删除数 */
  pruneOrphans: () => Promise<number>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function useWanPolicy(context: NetConfigContext): WanPolicyState {
  const policy = ref<WanPolicy | null>(null)
  const hosts = ref<HostPluginInfo[]>([])
  const hostsLoaded = ref(false)
  const hostsError = ref<string | null>(null)
  const loadError = ref<string | null>(null)
  const busy = ref(false)

  const partition = computed(() =>
    partitionWanRows(policy.value?.apps ?? {}, hosts.value, hostsLoaded.value),
  )
  const rows = computed(() => partition.value.rows)
  const orphanRows = computed(() => partition.value.orphans)

  async function load(): Promise<void> {
    loadError.value = null
    // 先取宿主清单，保证注册表首次上屏就按安装态分桶（避免失效条目闪进业务列表）。
    // 清单只用于判定安装态与补显示名：读不到时**不过滤**，否则整表会被误判成失效条目。
    hostsError.value = null
    try {
      const list = await context.hostInvoke<HostPluginInfo[]>('plugin_list_loaded')
      if (!Array.isArray(list)) {
        throw new Error('unexpected payload from plugin_list_loaded')
      }
      hosts.value = list
      hostsLoaded.value = true
    } catch (error) {
      hostsLoaded.value = false
      hostsError.value = messageOf(error)
    }
    try {
      const next = await context.appInvoke<WanPolicy>(WAN_POLICY_COMMANDS.get)
      if (!next || typeof next !== 'object' || typeof next.apps !== 'object') {
        throw new Error('unexpected payload from net-config.wan-policy.get')
      }
      policy.value = next
    } catch (error) {
      loadError.value = messageOf(error)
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

  async function pruneOrphans(): Promise<number> {
    const pluginIds = orphanRows.value.map((row) => row.pluginId)
    if (pluginIds.length === 0) return 0
    if (busy.value) return 0
    busy.value = true
    try {
      const result = await context.appInvoke<WanPolicyPruneResult>(
        WAN_POLICY_COMMANDS.prune,
        { pluginIds },
      )
      if (
        !result ||
        typeof result !== 'object' ||
        typeof result.removed !== 'number' ||
        typeof result.policy?.apps !== 'object'
      ) {
        throw new Error('unexpected payload from net-config.wan-policy.prune')
      }
      policy.value = result.policy
      loadError.value = null
      return result.removed
    } finally {
      busy.value = false
    }
  }

  return {
    policy,
    rows,
    orphanRows,
    hostsError,
    loadError,
    busy,
    load,
    set,
    pruneOrphans,
  }
}
