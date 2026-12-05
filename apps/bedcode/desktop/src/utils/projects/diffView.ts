/**
 * 单文件 diff 的展示模型（纯函数）
 *
 * 后端把 unified diff 解析成结构化行（`{type, content, oldLineNo, newLineNo}`），
 * 这里只做两件事：把行拼成一段自读的 HTML，并给出「为什么没有内容」的显性状态。
 *
 * 为什么拼字符串而不是逐行组件：一万行的 diff 交给 Vue 会造一万个 vnode，
 * 打开那一下会明显卡顿；一段字符串的 DOM 节点数与行数同阶，滚动与选中都不掉帧。
 */
import { escapeHtml } from './codeLines'

/** 与后端 `parse_unified_diff` 逐字对应的行形状 */
export interface DiffLine {
  type: 'added' | 'removed' | 'context'
  content: string
  oldLineNo: number | null
  newLineNo: number | null
}

export interface FileDiff {
  isGitRepo: boolean
  fileName: string
  binary: boolean
  /** git 没有产出任何 diff（未跟踪 / 被忽略 / 确实无改动） */
  empty: boolean
  truncated: boolean
  lines: DiffLine[]
}

const SIGN: Record<DiffLine['type'], string> = {
  added: '+',
  removed: '-',
  context: ' ',
}

/** 行号列：删除行没有新行号、新增行没有旧行号，用空列占位保持两侧对齐 */
function lineNumber(value: number | null): string {
  return value === null ? '' : String(value)
}

/** 结构化 diff → HTML（行级元素带 `data-type`，样式按类型区分） */
export function diffLinesHtml(lines: DiffLine[]): string {
  return lines
    .map((line) => {
      const type = line.type === 'context' ? 'context' : line.type
      const sign = SIGN[line.type] ?? ' '
      return (
        `<div class="wb-diff-line" data-type="${type}">` +
        `<span class="wb-diff-no">${lineNumber(line.oldLineNo)}</span>` +
        `<span class="wb-diff-no">${lineNumber(line.newLineNo)}</span>` +
        `<span class="wb-diff-sign">${escapeHtml(sign)}</span>` +
        `<span class="wb-diff-text">${escapeHtml(line.content)}</span>` +
        '</div>'
      )
    })
    .join('')
}

/** 状态说明键：界面据此选一条显性文案（`null` = 正常显示行） */
export type DiffNotice = 'not-repo' | 'binary' | 'empty' | 'truncated' | null

export function diffNotice(diff: FileDiff | null): DiffNotice {
  if (!diff) return null
  if (!diff.isGitRepo) return 'not-repo'
  if (diff.binary) return 'binary'
  if (diff.empty) return 'empty'
  if (diff.truncated) return 'truncated'
  return null
}

/** 前端也认一份行上限，避免后端口径变动时把整段 HTML 撑爆 */
export const MAX_RENDERED_DIFF_LINES = 20_000

export function clampDiffLines(lines: DiffLine[]): DiffLine[] {
  return lines.length > MAX_RENDERED_DIFF_LINES ? lines.slice(0, MAX_RENDERED_DIFF_LINES) : lines
}
