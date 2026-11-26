/**
 * 移动端清单静态约束
 *
 * 移动端只有远端识别：不得声明本地音频 / 推理 / WebSocket 权限，不使用桌面
 * 的 `api` 互调面与 `preauthUrls`；跨应用调用只经 `assistantTools`。
 */
import { describe, expect, it } from 'vitest'
import manifestJson from '../../plugin.json'

interface Manifest {
  id: string
  name: string
  version: string
  platform: string
  rustLibrary: string
  permissions: string[]
  api?: unknown
  preauthUrls?: unknown
  type?: unknown
  contributes: {
    commands: { id: string }[]
    assistantTools: {
      id: string
      command: string
      risk: string
      argsSchema: Record<string, unknown>
    }[]
  }
}

const manifest = manifestJson as Manifest

const COMMANDS = [
  'speech.settings-get',
  'speech.settings-set',
  'speech.crypto-init',
  'speech.channels-probe',
  'speech.records-list',
  'speech.transcribe-remote',
]

const FORBIDDEN_PERMISSIONS = [
  'apps:control',
  'audio:capture',
  'audio:io',
  'stt:infer',
  'stt:model',
  'ws:client',
]

describe('移动端 speech 清单', () => {
  it('声明移动平台、共享插件标识与 rust 库名', () => {
    expect(manifest.id).toBe('com.wasmnest.speech')
    expect(manifest.platform).toBe('mobile')
    expect(manifest.version).toBe('0.0.1')
    expect(manifest.rustLibrary).toBe('wasmnest_plugin_speech')
  })

  it('权限只含网络出站与构建链自动补的存储', () => {
    expect([...manifest.permissions].sort()).toEqual(['network:http', 'storage'])
    for (const permission of FORBIDDEN_PERMISSIONS) {
      expect(manifest.permissions).not.toContain(permission)
    }
  })

  it('不使用桌面 api 互调面、preauthUrls 与 type 字段', () => {
    expect(manifest.api).toBeUndefined()
    expect(manifest.preauthUrls).toBeUndefined()
    expect(manifest.type).toBeUndefined()
  })

  it('命令集合与后端分派一致', () => {
    const ids = manifest.contributes.commands.map((command) => command.id)
    expect([...ids].sort()).toEqual([...COMMANDS].sort())
  })

  it('转写工具以 write 风险暴露，且命令在命令面中存在', () => {
    const tools = manifest.contributes.assistantTools
    expect(tools).toHaveLength(1)
    const tool = tools[0]
    expect(tool.id).toBe('speech.transcribe-remote')
    expect(tool.command).toBe('speech.transcribe-remote')
    expect(tool.risk).toBe('write')
    expect(COMMANDS).toContain(tool.command)
  })

  it('参数 Schema 保留不可用通道参数，供服务显性拒绝', () => {
    const schema = manifest.contributes.assistantTools[0].argsSchema as {
      required: string[]
      properties: Record<string, { enum?: string[] }>
    }
    expect(schema.required).toEqual(['audio'])
    expect(schema.properties.channel.enum).toEqual(['local', 'remote', 'auto'])
    expect(schema.properties.preference).toBeDefined()
    expect(schema.properties).not.toHaveProperty('endpoint')
    expect(schema.properties).not.toHaveProperty('apiKey')
    expect(schema.properties).not.toHaveProperty('provider')
  })
})
