/**
 * 改动标记的判定（纯函数）
 *
 * 标记基线是「最近一次提交」：后端给的是工作区未提交改动的相对路径清单。
 * 目录不单独上报——树的目录行要显示「其下有改动」，只能由路径前缀汇总出来，
 * 所以这两条判定集中在这里，树与标签共用同一口径。
 */

/** 该文件自身是否有改动 */
export function isPathChanged(path: string, changed: ReadonlySet<string>): boolean {
  return path !== '' && changed.has(path)
}

/** 该目录（`''` = 项目根）之下是否有任何改动 */
export function hasChangedUnder(dirPath: string, changed: ReadonlySet<string>): boolean {
  if (changed.size === 0) return false
  if (dirPath === '') return true
  const prefix = `${dirPath}/`
  for (const path of changed) {
    if (path === dirPath || path.startsWith(prefix)) return true
  }
  return false
}

/** 该目录（`''` = 项目根）之下的改动文件数（同一路径只算一次，集合本身已去重） */
export function countChangedUnder(dirPath: string, changed: ReadonlySet<string>): number {
  if (changed.size === 0) return 0
  if (dirPath === '') return changed.size
  const prefix = `${dirPath}/`
  let count = 0
  for (const path of changed) {
    if (path === dirPath || path.startsWith(prefix)) count += 1
  }
  return count
}

/** 改动路径的父目录（`a/b/c.ts` → `a/b`；顶层文件 → `''`），用于「子项消失后重取哪一层」 */
export function parentDirOf(path: string): string {
  const index = path.lastIndexOf('/')
  return index <= 0 ? '' : path.slice(0, index)
}
