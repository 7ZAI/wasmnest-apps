/**
 * 命令单一真源锁
 *
 * 三条判据：
 * - A 裸字符串禁令：生产代码里不得用字符串字面量调命令（`commands.execute('session.x')`
 *   / `appInvoke('agent.x')`）。收敛尚未完成，暂时关闭，收敛批次做完后打开。
 * - B 生成物漂移：`src/commands/index.ts` 必须与 Rust 常量表逐项一致。直接调用生成器
 *   的 `--check`，保证测试与脚本共用同一套解析器（不维护第二份）。
 * - C 调用面覆盖：生成物里的每条 id 都必须落在桌面声明面内，且声明面不得有遗漏——
 *   生成物多出内部命令或漏掉声明命令都失败。
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { COMMANDS } from '@/commands'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const srcRoot = path.join(appRoot, 'src')
const genScript = path.join(appRoot, 'scripts', 'gen-commands.mjs')

/**
 * 判据 A 开关：收敛批次已全部完成，生产代码里不应再有命令字面量。
 */
const BARE_STRING_BAN_ENABLED = true

/** 匹配命令调用首参是字符串字面量；`\s*` 覆盖跨行写法，泛型参数单独放行匹配 */
const BARE_STRING_RE =
  /(?:commands\.execute|appInvoke)(?:\s*<[^>]*>)?\(\s*['"](?:session|task|agent|project|run|orchestration)\.[\w.-]+/g

function listSourceFiles(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full))
    } else if (/\.(ts|vue)$/.test(entry.name)) {
      files.push(full)
    }
  }
  return files
}

/** 收集裸字符串调用点，输出 `file:line` 便于直接定位 */
function findBareStringCalls() {
  const hits = []
  for (const file of listSourceFiles(srcRoot)) {
    if (file === path.join(srcRoot, 'commands', 'index.ts')) continue
    const lines = fs.readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, index) => {
      BARE_STRING_RE.lastIndex = 0
      if (BARE_STRING_RE.test(line)) {
        hits.push(`${path.relative(appRoot, file)}:${index + 1}`)
      }
    })
  }
  return hits
}

function readDeclaredIds() {
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, 'plugin.json'), 'utf8'))
  const commands = manifest?.contributes?.commands
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new Error('plugin.json 的 contributes.commands 为空或不是数组')
  }
  return commands.map((entry) => {
    if (typeof entry?.id !== 'string' || entry.id.trim() === '') {
      throw new Error('plugin.json 存在缺少 id 的命令声明')
    }
    return entry.id
  })
}

describe('判据 B：生成物与 Rust 常量一致', () => {
  it('gen-commands --check 通过', () => {
    expect(() =>
      execFileSync(process.execPath, [genScript, '--check'], {
        cwd: appRoot,
        stdio: 'pipe',
        encoding: 'utf8',
      }),
    ).not.toThrow()
  })
})

describe('判据 C：生成物覆盖声明面', () => {
  it('生成物 id 集合与 plugin.json 声明面相等', () => {
    const generated = Object.values(COMMANDS).sort()
    const declared = readDeclaredIds().sort()
    expect(generated).toEqual(declared)
  })
})

describe('判据 A：生产代码不写命令字面量', () => {
  it.skipIf(!BARE_STRING_BAN_ENABLED)('裸字符串调用清单为空', () => {
    expect(findBareStringCalls()).toEqual([])
  })
})
