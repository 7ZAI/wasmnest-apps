/**
 * 移动端终端专有交互的纯逻辑：快捷按键、`/` 补全、自定义命令持久化
 * 与新手引导标记。
 *
 * 与视图无关，便于无头单测；命令名与排序口径集中在此，组件只做渲染与事件分发。
 */

/** 快捷按键：`key` 为后端 `session.input` 认的 specialKey 名。 */
export interface QuickKey {
  key: string
  label?: string
  glyph?: 'up' | 'down' | 'left' | 'right'
  testID: string
}

/** 常驻快捷按键（对齐 Tauri QuickBar 的高频键位）。 */
export const DEFAULT_QUICK_KEYS: readonly QuickKey[] = [
  { key: 'ctrl_c', label: 'Ctrl+C', testID: 'mobile-terminal-ctrl-c' },
  { key: 'tab', label: 'Tab', testID: 'mobile-terminal-tab' },
  { key: 'escape', label: 'Esc', testID: 'mobile-terminal-esc' },
  { key: 'enter', label: 'Enter', testID: 'mobile-terminal-enter' },
  { key: 'up', glyph: 'up', testID: 'mobile-terminal-up' },
  { key: 'down', glyph: 'down', testID: 'mobile-terminal-down' },
]

/** 快捷键面板里额外可用的方向键（快捷条默认不带左右，避免过宽）。 */
export const EXTRA_QUICK_KEYS: readonly QuickKey[] = [
  { key: 'left', glyph: 'left', testID: 'mobile-terminal-left' },
  { key: 'right', glyph: 'right', testID: 'mobile-terminal-right' },
]

export interface CustomCommand {
  id: string
  command: string
}

/** 本地持久化键：新手引导是否已展示、自定义命令列表。 */
export const ONBOARDING_SEEN_KEY = 'terminal.onboardingSeen'
export const CUSTOM_COMMANDS_KEY = 'terminal.customCommands'

/**
 * `/` 补全候选：仅当输入以 `/` 开头时给出；对候选做大小写无关的包含匹配并去重，
 * 最多 `limit` 条。候选池来自后端能力（预设任务 / 自定义命令），不做本地臆造。
 */
export function completionCandidates(input: string, pool: readonly string[], limit = 8): string[] {
  const value = input.trimStart()
  if (!value.startsWith('/')) return []
  const query = value.slice(1).toLowerCase()
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of pool) {
    const command = raw.trim()
    if (!command) continue
    if (command.toLowerCase().indexOf(query) < 0) continue
    if (seen.has(command)) continue
    seen.add(command)
    out.push(command)
    if (out.length >= limit) break
  }
  return out
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object'
}

/** 读取持久化的自定义命令；非法形状一律丢弃（fail-safe，不抛异常）。 */
export function normalizeCustomCommands(value: unknown): CustomCommand[] {
  if (!Array.isArray(value)) return []
  const out: CustomCommand[] = []
  let seq = 0
  for (const entry of value) {
    if (!isRecord(entry)) continue
    const command = typeof entry.command === 'string' ? entry.command.trim() : ''
    if (!command) continue
    const id = typeof entry.id === 'string' && entry.id ? entry.id : `custom-${seq}`
    seq += 1
    out.push({ id, command })
  }
  return out
}

/** 追加一条自定义命令，返回新数组（不修改入参）。空命令不追加。 */
export function addCustomCommand(list: readonly CustomCommand[], command: string): CustomCommand[] {
  const text = command.trim()
  if (!text) return [...list]
  const id = `custom-${Date.now()}-${list.length}`
  return [...list, { id, command: text }]
}

/** 删除指定自定义命令，返回新数组。 */
export function removeCustomCommand(list: readonly CustomCommand[], id: string): CustomCommand[] {
  return list.filter((item) => item.id !== id)
}
