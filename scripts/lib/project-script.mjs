/**
 * 读取并执行工程 `package.json` 里的 scripts 命令（不依赖任何包管理器）。
 *
 * 应用工程零 npm 依赖，`package.json` 只作为脚本入口清单（如 `nsh test` /
 * `node scripts/build.js`）。`run-apps`、打包脚本与宿主集成测试都经这里执行，
 * 不调用任何 Node 包管理器。
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 读取工程声明的 scripts 对象（文件缺失 / 解析失败时抛出带路径的错误） */
export function readProjectScripts(dir) {
  const file = join(dir, 'package.json')
  let raw
  try {
    raw = readFileSync(file, 'utf-8')
  } catch (error) {
    throw new Error(`[project-script] 读取 ${file} 失败：${error.message}`)
  }
  let pkg
  try {
    pkg = JSON.parse(raw)
  } catch (error) {
    throw new Error(`[project-script] 解析 ${file} 失败：${error.message}`)
  }
  return pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {}
}

/** 追加参数时的 shell 安全引用（POSIX / Windows 各自处理） */
function quoteArg(arg) {
  const text = String(arg)
  if (process.platform === 'win32') {
    if (!/[\s"&|<>^()]/.test(text)) return text
    return `"${text.replace(/"/g, '\\"')}"`
  }
  if (!/[\s'"$`\\&|<>;(){}*?!#~[\]]/.test(text)) return text
  return `'${text.replace(/'/g, `'\\''`)}'`
}

/**
 * 拼接要执行的命令字符串：工程脚本原文 + 追加参数。
 * 找不到脚本时返回 null（调用方按既有语义 skip 或报错）。
 */
export function projectScriptCommand(dir, script, args = []) {
  const scripts = readProjectScripts(dir)
  const command = scripts[script]
  if (typeof command !== 'string' || !command.trim()) return null
  const extra = args.map(quoteArg).join(' ')
  return extra ? `${command} ${extra}` : command
}

/**
 * 执行工程脚本（stdio 透传），找不到脚本返回 null。
 * @returns {import('node:child_process').SpawnSyncReturns<Buffer> | null}
 */
export function runProjectScript(dir, script, args = [], options = {}) {
  const command = projectScriptCommand(dir, script, args)
  if (command === null) return null
  return spawnSync(command, {
    cwd: dir,
    stdio: 'inherit',
    env: process.env,
    ...options,
    // 工程脚本是完整命令行（`nsh test` / `node scripts/build.js`），交 shell 解析
    shell: true,
  })
}
