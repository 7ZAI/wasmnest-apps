/**
 * 按符号跨度折叠的纯逻辑（区间 → 隐藏行 + 占位行）
 *
 * 折叠只是「哪些行不显示」，不改动正文：隐藏与占位都由视图层在 DOM 上挂/摘，
 * 正文重建（着色就绪 / 自动更新 / 切折行）后重刷一遍即可，不把折叠写进渲染结果。
 *
 * 区间键 = `种类:名字:起始行`。符号行号会随文件改写漂移，所以键里带起始行：
 * 改写后旧键自然失效（不会拿旧区间去藏新内容），由调用方按当前符号集裁掉。
 */

/** 一个可折叠区间：符号的 `[startLine, endLine]`（1 起，含两端） */
export interface FoldRegion {
  key: string
  /** 符号种类与名字：只用于无障碍名称与占位文案 */
  kind: string
  name: string
  startLine: number
  endLine: number
}

/** 折叠计划的占位行：插在 `afterLine` 之后，替掉被藏起来的 `count` 行 */
export interface FoldPlaceholder {
  key: string
  afterLine: number
  count: number
  kind: string
  name: string
}

export interface FoldPlan {
  /** 需要隐藏的行号（1 起） */
  hidden: Set<number>
  placeholders: FoldPlaceholder[]
}

export interface FoldableSymbol {
  name: string
  kind: string
  startLine: number
  endLine: number
}

export function foldKey(symbol: FoldableSymbol): string {
  return `${symbol.kind}:${symbol.name}:${symbol.startLine}`
}

/**
 * 可折叠区间：只有跨行的符号才有东西可折（单行 `fn foo() {}` 折起来等于没折）。
 * 按起始行升序、同起点时外层（结束行更晚）在前——外层先处理，内层才知道自己被盖住。
 */
export function foldableRegions(symbols: readonly FoldableSymbol[]): FoldRegion[] {
  return symbols
    .filter((symbol) => symbol.endLine > symbol.startLine)
    .map((symbol) => ({
      key: foldKey(symbol),
      kind: symbol.kind,
      name: symbol.name,
      startLine: symbol.startLine,
      endLine: symbol.endLine,
    }))
    .sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine)
}

/**
 * 按当前折叠键算出「藏哪些行、在哪里放占位」。
 *
 * 起点本身已被外层折叠藏起来的区间不再单独处理：它的行本来就不显示，再放一个
 * 占位只会在已经折叠的块里多出一行。区间重叠时后处理的只藏还没藏过的行，占位
 * 计数按**实际**藏掉的行数给（文案要说真话）。
 */
export function planFolds(
  regions: readonly FoldRegion[],
  folded: ReadonlySet<string>,
): FoldPlan {
  const hidden = new Set<number>()
  const placeholders: FoldPlaceholder[] = []
  for (const region of regions) {
    if (!folded.has(region.key)) continue
    if (hidden.has(region.startLine)) continue
    let count = 0
    for (let line = region.startLine + 1; line <= region.endLine; line += 1) {
      if (hidden.has(line)) continue
      hidden.add(line)
      count += 1
    }
    if (count === 0) continue
    placeholders.push({
      key: region.key,
      afterLine: region.startLine,
      count,
      kind: region.kind,
      name: region.name,
    })
  }
  return { hidden, placeholders }
}

/** 盖住某一行的区间（跳行 / 查找命中落在折叠里时要把它们展开） */
export function regionsCovering(
  regions: readonly FoldRegion[],
  line: number,
): FoldRegion[] {
  return regions.filter((region) => region.startLine < line && line <= region.endLine)
}
