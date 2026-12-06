/**
 * 按符号跨度折叠（工作区级状态 + 代码区 DOM 应用）
 *
 * 折叠状态**按文件记在工作区**（`项目 id + 路径` → 折叠键集合）：标签切换会重建
 * 代码区（`ProjectFilePane` 用 `:key="activePath"`），状态放组件里等于切一次标签就
 * 丢一次；放模块级又会让两个项目互相串味。
 *
 * DOM 侧只做两件事：给可折叠的起始行插一个折叠开关、把折叠区间里的行藏起来并在
 * 起点后放一行「已折叠 N 行」占位。正文重建（着色就绪 / 自动更新 / 切折行）后由
 * 调用方重刷 `apply()`——折叠是视图态，不写进渲染结果。
 *
 * **开关里不能有文本节点**：查找层按「行元素里的文本偏移」定位命中（见
 * `useCodeSearch`），在行首插一个带文字的节点会把整行的偏移全部推偏。开关用 SVG。
 */
import { computed, ref, watch, type ComputedRef, type Ref } from 'vue'
import { LINE_ATTR } from '@/utils/projects/codeLines'
import {
  foldableRegions,
  planFolds,
  regionsCovering,
  type FoldRegion,
} from '@/utils/projects/codeFold'
import type { OutlineSymbol } from '@/composables/useCodeOutline'

export const CODE_FOLD_KEY = 'codeFold'

export interface CodeFoldStore {
  /** 某文件当前折叠的区间键（只读视图；改它要走 `set`） */
  foldedKeys(projectId: string, path: string): ReadonlySet<string>
  set(projectId: string, path: string, keys: Iterable<string>): void
  /** 任何变化都会 +1：代码区据此重刷 DOM（同一文件双开时两边要同步） */
  version: Ref<number>
  /** 切项目：清空全部折叠状态 */
  reset(): void
}

export function useCodeFoldStore(): CodeFoldStore {
  const byFile = new Map<string, Set<string>>()
  const version = ref(0)

  function fileKey(projectId: string, path: string): string {
    return `${projectId}\u0000${path}`
  }

  return {
    foldedKeys(projectId, path) {
      return byFile.get(fileKey(projectId, path)) ?? EMPTY_KEYS
    },
    set(projectId, path, keys) {
      const key = fileKey(projectId, path)
      const next = new Set(keys)
      if (next.size === 0) byFile.delete(key)
      else byFile.set(key, next)
      version.value += 1
    },
    version,
    reset() {
      byFile.clear()
      version.value += 1
    },
  }
}

const EMPTY_KEYS: ReadonlySet<string> = new Set<string>()

/** 行内折叠开关 */
const TOGGLE_CLASS = 'wb-code-fold-toggle'
/** 折叠占位行（正文侧，可点展开） */
const PLACEHOLDER_CLASS = 'wb-code-fold-placeholder'
/** 折叠占位行（行号列侧，只为与正文行对齐，不可交互） */
const GUTTER_ROW_CLASS = 'wb-code-fold-gutter-row'

const CHEVRON_SVG =
  '<svg viewBox="0 0 16 16" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke-linecap="round" stroke-linejoin="round"/></svg>'

export interface CodeFold {
  /** 当前可折叠区间（符号到位后才有） */
  regions: ComputedRef<FoldRegion[]>
  /** 是否显示折叠能力（无符号信息的文件不显示折叠开关） */
  enabled: ComputedRef<boolean>
  /** 按当前符号与折叠状态重刷 DOM（正文重建后调用方要补一次） */
  apply(): void
  toggle(key: string): void
  /** 展开盖住某一行的所有折叠（跳行 / 查找命中落在折叠里时用） */
  reveal(line: number): void
  /** 清掉本代码区插进 DOM 的全部折叠痕迹（关闭 / 切文件时用） */
  clear(): void
}

export function useCodeFold(options: {
  store: CodeFoldStore | null
  projectId: Ref<string>
  path: Ref<string>
  symbols: Ref<OutlineSymbol[]>
  /** 符号是否对应当前正文；`false`（加载中 / 正文已变）时不藏任何行 */
  settled: Ref<boolean>
  bodyEl: () => HTMLElement | null
  gutterEl: () => HTMLElement | null
  /** 开关与占位的无障碍名称 / 文案 */
  t: (key: string, params?: Record<string, unknown>) => string
}): CodeFold {
  const { store, projectId, path, symbols, settled, bodyEl, gutterEl, t } = options

  const regions = computed(() => (settled.value ? foldableRegions(symbols.value) : []))
  const enabled = computed(() => regions.value.length > 0)

  let inserted: HTMLElement[] = []
  let hiddenElements: HTMLElement[] = []

  function lineElement(root: HTMLElement | null, line: number): HTMLElement | null {
    if (!root) return null
    return root.querySelector<HTMLElement>(`[${LINE_ATTR}="${line}"]`)
  }

  function clear(): void {
    for (const element of inserted) element.remove()
    inserted = []
    for (const element of hiddenElements) element.removeAttribute('hidden')
    hiddenElements = []
  }

  function folded(): ReadonlySet<string> {
    if (!store) return EMPTY_KEYS
    return store.foldedKeys(projectId.value, path.value)
  }

  function apply(): void {
    clear()
    const list = regions.value
    if (list.length === 0) return
    const body = bodyEl()
    if (!body) return
    const gutter = gutterEl()
    const current = folded()

    // 改写后行号漂移：旧键不再对应任何区间，裁掉（否则折叠状态会无界增长）
    if (store && current.size > 0) {
      const valid = new Set(list.map((region) => region.key))
      const kept = [...current].filter((key) => valid.has(key))
      if (kept.length !== current.size) store.set(projectId.value, path.value, kept)
    }

    for (const region of list) {
      const line = lineElement(body, region.startLine)
      if (!line) continue
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = TOGGLE_CLASS
      toggle.setAttribute('data-testid', 'file-fold-toggle')
      toggle.setAttribute('data-fold-key', region.key)
      toggle.setAttribute('aria-expanded', current.has(region.key) ? 'false' : 'true')
      toggle.setAttribute(
        'aria-label',
        t(current.has(region.key) ? 'project.fold.expand' : 'project.fold.collapse', {
          name: region.name,
        }),
      )
      toggle.innerHTML = CHEVRON_SVG
      line.insertBefore(toggle, line.firstChild)
      inserted.push(toggle)
    }

    const plan = planFolds(list, current)
    for (const line of plan.hidden) {
      for (const element of [lineElement(body, line), lineElement(gutter, line)]) {
        if (!element) continue
        element.setAttribute('hidden', '')
        hiddenElements.push(element)
      }
    }

    for (const placeholder of plan.placeholders) {
      const bodyLine = lineElement(body, placeholder.afterLine)
      if (bodyLine) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = PLACEHOLDER_CLASS
        row.setAttribute('data-testid', 'file-fold-placeholder')
        row.setAttribute('data-fold-key', placeholder.key)
        row.setAttribute('data-fold-expand', 'true')
        row.setAttribute(
          'aria-label',
          t('project.fold.expand', { name: placeholder.name }),
        )
        row.textContent = t('project.fold.placeholder', { n: placeholder.count })
        bodyLine.insertAdjacentElement('afterend', row)
        inserted.push(row)
      }
      const gutterLine = lineElement(gutter, placeholder.afterLine)
      if (gutterLine) {
        const row = document.createElement('span')
        row.className = GUTTER_ROW_CLASS
        row.setAttribute('aria-hidden', 'true')
        gutterLine.insertAdjacentElement('afterend', row)
        inserted.push(row)
      }
    }
  }

  function toggle(key: string): void {
    if (!store) return
    const next = new Set(folded())
    if (next.has(key)) next.delete(key)
    else next.add(key)
    store.set(projectId.value, path.value, next)
  }

  function reveal(line: number): void {
    if (!store) return
    const covering = regionsCovering(regions.value, line).filter((region) =>
      folded().has(region.key),
    )
    if (covering.length === 0) return
    const next = new Set(folded())
    for (const region of covering) next.delete(region.key)
    store.set(projectId.value, path.value, next)
  }

  // 符号到位 / 折叠状态变化（含同一文件另一侧的变化）/ 正文换文件：都要重刷
  watch([regions, () => store?.version.value ?? 0, path, projectId], () => apply(), {
    flush: 'post',
  })

  return { regions, enabled, apply, toggle, reveal, clear }
}
