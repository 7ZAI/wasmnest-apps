/**
 * 相对路径 → 绝对路径（纯字符串拼接，不访问文件系统）
 *
 * 文件命令只返回相对路径，复制绝对路径时用项目的 `workingDir` 拼接。Windows 的
 * 盘符与 UNC 路径统一输出反斜杠，POSIX 统一输出正斜杠，避免出现混合分隔符。
 */

export type PathStyle = 'posix' | 'windows'

const WINDOWS_DRIVE = /^[A-Za-z]:[\\/]/
const WINDOWS_UNC = /^\\\\[^\\]+\\[^\\]+/

export function detectPathStyle(workingDir: string): PathStyle {
  if (WINDOWS_DRIVE.test(workingDir) || WINDOWS_UNC.test(workingDir)) return 'windows'
  return 'posix'
}

function joinWindows(workingDir: string, relPath: string): string {
  const rel = relPath.replace(/^[\\/]+/, '').replace(/[\\/]+/g, '\\')
  const base = workingDir.replace(/\//g, '\\').replace(/\\+$/, '')
  if (base === '') return `\\${rel}`
  // `C:\` 去掉尾分隔符后是 `C:`，此时补一个分隔符，避免生成 `C:src`
  const separator = /^[A-Za-z]:$/.test(base) ? '\\' : '\\'
  return `${base}${separator}${rel}`
}

function joinPosix(workingDir: string, relPath: string): string {
  const rel = relPath.replace(/^\/+/, '').replace(/\/+/g, '/')
  if (workingDir === '/') return `/${rel}`
  const base = workingDir.replace(/\/+$/, '')
  return `${base}/${rel}`
}

/**
 * 拼接绝对路径。任一入参为空返回 null（调用方据此禁用复制项）。
 * 输出不做引号包裹或转义，用户复制的是可直接粘贴的原样路径。
 */
export function joinAbsolutePath(workingDir: string, relPath: string): string | null {
  if (!workingDir || !relPath) return null
  if (detectPathStyle(workingDir) === 'windows') return joinWindows(workingDir, relPath)
  return joinPosix(workingDir, relPath)
}
