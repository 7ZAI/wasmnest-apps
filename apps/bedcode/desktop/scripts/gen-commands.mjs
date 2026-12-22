#!/usr/bin/env node
/**
 * bedcode 前端命令表生成器
 *
 * 真源是 `rust/src/entry/command_surface/` 里的 Rust 常量表：每个命令 id 只写一次，
 * 运行时分派、一致性锁与前端生成物都从同一处读取。本脚本负责最后一步——把
 * Rust 常量翻译成前端可用的 TS 对象与联合类型：
 *
 * - 默认：写 `src/commands/index.ts`。
 * - `--check`：不写盘，只比对现有生成物；有漂移就点名并退出 1。
 *
 * 关键口径：
 * - 键名 = Rust 常量名原样（`SCREAMING_SNAKE_CASE`），与 id 字符串解耦。后续改
 *   命令 id 只改常量值，前端调用点与生成物的键都不用动。
 * - 只收录 `COMMANDS` 里登记为 `declared` 的命令。`internal` 条目（宿主回调、
 *   内部协议）不进前端调用面，否则前端可调用到未声明的内部入口。
 * - 任何解析失败都显性报错，不静默产出空表或局部表；常量表与登记数组必须一一
 *   对应，新增常量却忘记登记同样视为错误。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const appRoot = path.resolve(scriptDir, '..')
const rustDir = path.join(appRoot, 'rust', 'src', 'entry', 'command_surface')
const outFile = path.join(appRoot, 'src', 'commands', 'index.ts')

/** 匹配 `const NAME: &str = "id";`，兼容 `pub` / `pub(crate)` 前缀 */
const CONST_RE =
  /(?:pub(?:\(crate\))?\s+)?const\s+([A-Z][A-Z0-9_]*)\s*:\s*&str\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/g

/** 匹配 `declared(module::NAME, Domain::X)` 与 `internal(module::NAME, ...)` */
const ENTRY_RE = /(declared|internal)\(\s*(\w+)::([A-Z][A-Z0-9_]*)\s*,/g

/**
 * 命令面模块里的非命令字符串常量：值不是命令 id，不参与生成。
 * 新增同类常量时在此登记，避免被当成「未登记的命令」。
 */
const NON_COMMAND_CONSTANTS = new Set(['RETIRE_AFTER'])

function fail(message) {
  console.error(`gen-commands: ${message}`)
  process.exit(1)
}

/** 递归列出命令面目录下的 Rust 源文件（跳过 tests 目录与隐藏文件） */
function listRustFiles(dir) {
  const files = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'tests') continue
      files.push(...listRustFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.rs')) {
      files.push(full)
    }
  }
  return files
}

/** 收集全部常量定义：NAME → { id, file } */
function collectConstants(files) {
  const constants = new Map()
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8')
    for (const match of source.matchAll(CONST_RE)) {
      const [, name, id] = match
      if (NON_COMMAND_CONSTANTS.has(name)) continue
      const existing = constants.get(name)
      if (existing) {
        fail(
          `常量 ${name} 重复定义：${path.relative(appRoot, existing.file)} 与 ` +
            `${path.relative(appRoot, file)}`,
        )
      }
      constants.set(name, { id, file })
    }
  }
  if (constants.size === 0) {
    fail(`在 ${path.relative(appRoot, rustDir)} 下没有解析到任何命令常量`)
  }
  return constants
}

/** 解析 COMMANDS 登记数组，返回按声明顺序排列的条目 */
function collectRegistryEntries(modFile) {
  const source = fs.readFileSync(modFile, 'utf8')
  const startMatch = /const\s+COMMANDS\s*:\s*&\[CommandSpec\]\s*=\s*&\[/.exec(source)
  if (!startMatch) {
    fail(`在 ${path.relative(appRoot, modFile)} 中找不到 COMMANDS 登记数组`)
  }
  const bodyStart = startMatch.index + startMatch[0].length
  const bodyEnd = source.indexOf('\n];', bodyStart)
  if (bodyEnd === -1) {
    fail('COMMANDS 登记数组没有找到结束标记 `];`')
  }
  const body = source.slice(bodyStart, bodyEnd)

  const entries = []
  for (const match of body.matchAll(ENTRY_RE)) {
    const [, visibility, moduleName, name] = match
    entries.push({ visibility, moduleName, name })
  }
  if (entries.length === 0) {
    fail('COMMANDS 登记数组里没有解析到任何条目')
  }
  return entries
}

/** 把常量表与登记数组对照成前端命令表，顺带做完一致性校验 */
function buildCommands(constants, entries) {
  const commands = []
  const seenIds = new Map()
  const seenNames = new Map()

  for (const entry of entries) {
    const constant = constants.get(entry.name)
    if (!constant) {
      fail(`COMMANDS 引用了未定义的常量 ${entry.moduleName}::${entry.name}`)
    }
    const previousName = seenNames.get(entry.name)
    if (previousName) {
      fail(`常量 ${entry.name} 在 COMMANDS 中重复登记`)
    }
    seenNames.set(entry.name, entry)

    if (entry.visibility === 'internal') continue

    const previousId = seenIds.get(constant.id)
    if (previousId) {
      fail(`命令 id "${constant.id}" 被 ${previousId} 与 ${entry.name} 重复使用`)
    }
    seenIds.set(constant.id, entry.name)
    commands.push({ name: entry.name, id: constant.id })
  }

  const unregistered = [...constants.keys()].filter((name) => !seenNames.has(name))
  if (unregistered.length > 0) {
    fail(
      `以下常量未在 COMMANDS 中登记：${unregistered.join(', ')}` + '；新增命令必须同时登记可见性',
    )
  }
  if (commands.length === 0) {
    fail('COMMANDS 中没有可导出的 declared 命令')
  }
  return commands
}

function render(commands) {
  // 单引号与仓内 Prettier 配置一致：生成物也要通过格式检查，否则格式化一次就
  // 会把生成结果改写并触发漂移校验。
  const lines = commands.map(({ name, id }) => `  ${name}: '${id}',`).join('\n')

  return `// 本文件为生成物，禁止手改。
// 真源：rust/src/entry/command_surface/ 下的 Rust 常量表（只含 declared 命令）。
// 重新生成：node scripts/gen-commands.mjs；漂移校验：node scripts/gen-commands.mjs --check。
// 键名 = Rust 常量名；改名只改常量值，键名与前端调用点保持稳定。

export const COMMANDS = {
${lines}
} as const

export type BedcodeCommandId = (typeof COMMANDS)[keyof typeof COMMANDS]
`
}

/** 从现有生成物里解析条目；解析不到条目视为漂移（防止空文件被当作通过） */
function parseExisting(text) {
  const entries = new Map()
  for (const match of text.matchAll(/^\s+([A-Z][A-Z0-9_]*):\s*(['"])((?:[^'"\\]|\\.)*)\2,$/gm)) {
    entries.set(match[1], match[3])
  }
  return entries
}

function check(expectedText, commands) {
  if (!fs.existsSync(outFile)) {
    fail(
      `${path.relative(appRoot, outFile)} 不存在；先运行 ` + '`node scripts/gen-commands.mjs` 生成',
    )
  }
  const actualText = fs.readFileSync(outFile, 'utf8')
  const actual = parseExisting(actualText)
  const expected = new Map(commands.map(({ name, id }) => [name, id]))

  const problems = []
  for (const [name, id] of expected) {
    const value = actual.get(name)
    if (value === undefined) {
      problems.push(`${name}: expected "${id}" / actual <missing>`)
    } else if (value !== id) {
      problems.push(`${name}: expected "${id}" / actual "${value}"`)
    }
  }
  for (const [name, id] of actual) {
    if (!expected.has(name)) {
      problems.push(`${name}: expected <missing> / actual "${id}"`)
    }
  }

  if (problems.length > 0) {
    console.error('gen-commands: 命令表与 Rust 常量不一致：')
    for (const problem of problems) console.error(`  ${problem}`)
    process.exit(1)
  }

  if (actualText !== expectedText) {
    console.error('gen-commands: 条目一致但文件内容被改动（文件头或类型定义与生成器不符）：')
    console.error(`  ${path.relative(appRoot, outFile)}`)
    process.exit(1)
  }
}

const files = listRustFiles(rustDir)
const constants = collectConstants(files)
const entries = collectRegistryEntries(path.join(rustDir, 'mod.rs'))
const commands = buildCommands(constants, entries)
const expectedText = render(commands)

if (process.argv.includes('--check')) {
  check(expectedText, commands)
  console.log(`gen-commands: ${commands.length} 条 declared 命令与 Rust 常量一致`)
} else {
  fs.mkdirSync(path.dirname(outFile), { recursive: true })
  fs.writeFileSync(outFile, expectedText)
  console.log(
    `gen-commands: 写入 ${path.relative(appRoot, outFile)}（` +
      `${commands.length} 条 declared 命令）`,
  )
}
