/**
 * assistantTools 声明锁（仓级静态检查）
 *
 * 目标：所有随宿主分发的应用与服务（Nest 自身除外）都把可被 Nest AI 调用的
 * 命令声明进 `contributes.assistantTools`，供宿主 `AppControlAPI`（apps:control）
 * 动态发现；声明与 `contributes.commands` 的对应关系、风险取值与全局唯一性
 * 在此固化，避免新增应用漏声明或出现同名工具覆盖。
 *
 * 豁免：
 * - `assistant`：Nest 自身是调用方，不需要经桥调用自己；
 * - `ai-chatbox` / `latency-bench`：不随宿主安装包分发的开发 / 基准应用。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { listProjects } from '../lib/projects.mjs'

const EXEMPT_SLUGS = new Set(['assistant', 'ai-chatbox', 'latency-bench'])
const RISK_LEVELS = new Set(['read', 'ui', 'write', 'danger'])
const OUTPUT_KINDS = new Set(['text', 'json'])

const manifestProjects = listProjects({ requireManifest: true })

function readManifest(project) {
  return JSON.parse(readFileSync(join(project.dir, 'plugin.json'), 'utf-8'))
}

function projectsByEnd() {
  const map = new Map()
  for (const project of manifestProjects) {
    if (!map.has(project.end)) map.set(project.end, [])
    map.get(project.end).push(project)
  }
  return map
}

test('随宿主分发的应用与服务均声明 assistantTools（Nest 自身与未随包应用除外）', () => {
  const missing = []
  for (const project of manifestProjects) {
    if (EXEMPT_SLUGS.has(project.slug)) continue
    const manifest = readManifest(project)
    const tools = manifest.contributes?.assistantTools
    if (!Array.isArray(tools) || tools.length === 0) {
      missing.push(`${project.rel}（${manifest.id}）`)
    }
  }
  assert.deepEqual(missing, [], `以下应用/服务缺少 contributes.assistantTools：\n${missing.join('\n')}`)
})

test('assistantTools 条目合法且 command 已在该 manifest 的 commands 声明', () => {
  for (const project of manifestProjects) {
    const manifest = readManifest(project)
    const commands = new Set((manifest.contributes?.commands ?? []).map((c) => c.id))
    const tools = manifest.contributes?.assistantTools
    if (tools === undefined) continue
    assert.ok(Array.isArray(tools), `${project.rel}: assistantTools 必须是数组`)
    const seen = new Set()
    for (const tool of tools) {
      assert.ok(tool && typeof tool === 'object', `${project.rel}: 条目必须是对象`)
      assert.ok(typeof tool.id === 'string' && tool.id.trim() !== '', `${project.rel}: 缺非空 id`)
      assert.ok(!seen.has(tool.id), `${project.rel}: assistantTools id 重复: ${tool.id}`)
      seen.add(tool.id)
      assert.ok(
        typeof tool.title === 'string' && tool.title.trim() !== '',
        `${project.rel}: ${tool.id} 缺非空 title`,
      )
      assert.ok(
        typeof tool.description === 'string' && tool.description.trim() !== '',
        `${project.rel}: ${tool.id} 缺非空 description`,
      )
      assert.ok(
        commands.has(tool.command),
        `${project.rel}: ${tool.id} 的 command 未在 commands 声明: ${tool.command}`,
      )
      assert.ok(
        RISK_LEVELS.has(tool.risk),
        `${project.rel}: ${tool.id} 的 risk 越界: ${tool.risk}`,
      )
      if (tool.output !== undefined) {
        assert.ok(
          OUTPUT_KINDS.has(tool.output),
          `${project.rel}: ${tool.id} 的 output 越界: ${tool.output}`,
        )
      }
      assert.ok(
        tool.argsSchema &&
          typeof tool.argsSchema === 'object' &&
          !Array.isArray(tool.argsSchema) &&
          tool.argsSchema.type === 'object',
        `${project.rel}: ${tool.id} 的 argsSchema 必须是 type=object 的 JSON Schema`,
      )
    }
  }
})

test('同一端内 app.invoke.<tool.id> 工具名全局唯一（避免 Nest 目录覆盖）', () => {
  for (const [end, projects] of projectsByEnd()) {
    const names = new Map()
    for (const project of projects) {
      const manifest = readManifest(project)
      for (const tool of manifest.contributes?.assistantTools ?? []) {
        const name = `app.invoke.${tool.id}`
        const owner = `${project.rel}（${manifest.id}）`
        assert.ok(
          !names.has(name),
          `[${end}] 工具名冲突 ${name}: ${names.get(name)} 与 ${owner}`,
        )
        names.set(name, owner)
      }
    }
  }
})
