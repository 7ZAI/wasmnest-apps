/**
 * LOCK-03 双端命令映射锁
 *
 * 移动端命令（`bedcode.*`）与桌面端命令（分域前缀）是两套独立命名，映射关系
 * 只允许写在一处：`apps/bedcode/command-map.json`。本锁四条判据：
 * - ① 每个 mobileId 恰一条（无重复登记）；
 * - ② `mapped` 的 desktopId 必须命中桌面声明面；
 * - ③ `mobile-only` 的 desktopId 必须为 null，且语义非空；
 * - ④ mobileId 集合与移动端声明面相等（不漏、不多）。
 *
 * 映射表本身是数据，不是实现：本文件只校验，不生成任何运行时代码。
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const appRoot = path.resolve(__dirname, '../..')
const appsRoot = path.resolve(appRoot, '..')
const mapFile = path.join(appsRoot, 'command-map.json')
const mobileManifestFile = path.join(appsRoot, 'mobile', 'plugin.json')
const desktopManifestFile = path.join(appRoot, 'plugin.json')

interface MappingEntry {
  mobileId: string
  kind: 'mapped' | 'mobile-only'
  desktopId: string | null
  semantics: string
}

interface CommandMap {
  version: number
  retireLine: string
  entries: MappingEntry[]
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T
}

function readDeclaredIds(file: string): string[] {
  const manifest = readJson<{ contributes?: { commands?: Array<{ id?: unknown }> } }>(file)
  const commands = manifest.contributes?.commands
  if (!Array.isArray(commands) || commands.length === 0) {
    throw new Error(`${file} 的 contributes.commands 为空或不是数组`)
  }
  return commands.map((entry) => {
    if (typeof entry.id !== 'string' || entry.id.trim() === '') {
      throw new Error(`${file} 存在缺少 id 的命令声明`)
    }
    return entry.id
  })
}

const commandMap = readJson<CommandMap>(mapFile)
const mobileIds = readDeclaredIds(mobileManifestFile)
const desktopIds = new Set(readDeclaredIds(desktopManifestFile))

describe('LOCK-03 schema', () => {
  it('顶层字段完整且退役线可解析', () => {
    expect(commandMap.version).toBe(1)
    expect(commandMap.retireLine).toMatch(/^apps-v\d+\.\d+\.\d+$/)
    expect(Array.isArray(commandMap.entries)).toBe(true)
  })

  it('每条条目的 kind / semantics 合法', () => {
    for (const entry of commandMap.entries) {
      expect(entry.mobileId, `${entry.mobileId}: mobileId 为空`).toMatch(/^bedcode\.[\w.-]+$/)
      expect(['mapped', 'mobile-only']).toContain(entry.kind)
      expect(entry.semantics.trim(), `${entry.mobileId}: semantics 为空`).not.toBe('')
    }
  })
})

describe('LOCK-03 判据①：mobileId 唯一', () => {
  it('每个 mobileId 恰一条', () => {
    const seen = new Map<string, number>()
    for (const entry of commandMap.entries) {
      seen.set(entry.mobileId, (seen.get(entry.mobileId) ?? 0) + 1)
    }
    const duplicated = [...seen.entries()].filter(([, count]) => count > 1).map(([id]) => id)
    expect(duplicated).toEqual([])
  })
})

describe('LOCK-03 判据②：mapped 命中桌面声明面', () => {
  it('desktopId 非空且存在于桌面 contributes.commands', () => {
    const mapped = commandMap.entries.filter((entry) => entry.kind === 'mapped')
    expect(mapped.length).toBeGreaterThan(0)
    for (const entry of mapped) {
      expect(
        typeof entry.desktopId === 'string' && entry.desktopId.length > 0,
        `${entry.mobileId}: mapped 条目缺 desktopId`,
      ).toBe(true)
      expect(
        desktopIds.has(entry.desktopId as string),
        `${entry.mobileId}: ${entry.desktopId} 不在桌面声明面`,
      ).toBe(true)
    }
  })
})

describe('LOCK-03 判据③：mobile-only 留空', () => {
  it('desktopId 为 null', () => {
    for (const entry of commandMap.entries.filter((item) => item.kind === 'mobile-only')) {
      expect(entry.desktopId, `${entry.mobileId}: mobile-only 不得声明 desktopId`).toBeNull()
    }
  })
})

describe('LOCK-03 判据④：移动命令全覆盖', () => {
  it('mobileId 集合与移动端声明面相等', () => {
    const mappedIds = commandMap.entries.map((entry) => entry.mobileId)
    expect([...mappedIds].sort()).toEqual([...mobileIds].sort())
  })
})
