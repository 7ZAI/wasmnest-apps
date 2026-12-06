/**
 * 业务 WAN 注册表读写（移动端）
 *
 * 移动宿主没有桌面 `plugin_list_loaded` 插件命令，因此移动端不按安装清单过滤：
 * 注册表里有什么就展示什么，行名回退插件 id（不伪造显示名 / 安装态）。开关语义
 * 与桌面一致：缺字段 = 允许；写入只走 `net-config.wan-policy.set`。
 */
import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { NetConfigContext } from '../appContext'
import type { WanPolicy, WanPolicyEntry } from '@net-config-shared/types'

export const WAN_POLICY_COMMANDS = {
  get: 'net-config.wan-policy.get',
  set: 'net-config.wan-policy.set',
} as const

export interface WanPolicyRow {
  pluginId: string
  name: string
  entry: WanPolicyEntry
}

/** 行的生效外网开关（与后端同口径：缺字段 = 允许） */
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
  const loadError = ref<string | null>(null)
  const busy = ref(false)

  const rows = computed<WanPolicyRow[]>(() =>
    Object.entries(policy.value?.apps ?? {})
      .map(([pluginId, entry]) => ({ pluginId, name: pluginId, entry }))
      .sort((a, b) => a.pluginId.localeCompare(b.pluginId)),
  )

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