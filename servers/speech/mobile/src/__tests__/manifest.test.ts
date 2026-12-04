/**
 * 移动端清单静态约束
 *
 * 移动端支持讯飞 RTASR（ws://）与 OpenAI 兼容远端识别：不得声明本地音频 /
 * 推理权限，也不使用桌面的 `api` 互调面；跨应用调用只经 `assistantTools`。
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
  type?: string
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
  'speech.job-result',
  'speech.capture-start',
  'speech.capture-push',
  'speech.capture-stop',
  'speech.capture-status',
  'speech.capture-cancel',
]

const FORBIDDEN_PERMISSIONS = [
  'apps:control',
  'audio:capture',
  'audio:io',
  'stt:infer',
  'stt:model',
]

describe('移动端 speech 清单', () => {
  it('声明移动平台、共享插件标识与 rust 库名', () => {
    expect(manifest.id).toBe('com.wasmnest.speech')
    expect(manifest.platform).toBe('mobile')
    expect(manifest.version).toBe('0.0.1')
    expect(manifest.rustLibrary).toBe('wasmnest_plugin_speech')
  })

  it('权限包含讯飞 WS 客户端、总线、网络出站与存储', () => {
    expect([...manifest.permissions].sort()).toEqual([
      'bus',
      'network:http',
      'storage',
      'ws:client',
    ])
    for (const permission of FORBIDDEN_PERMISSIONS) {
      expect(manifest.permissions).not.toContain(permission)
    }
  })

  it('不使用桌面 api 互调面与静态预授权域名', () => {
    expect(manifest.api).toBeUndefined()
    expect(manifest.preauthUrls).toBeUndefined()
  })

  it('声明 L2 内部业务服务角色，宿主按服务而非业务应用归组', () => {
    expect(manifest.type).toBe('internal-business')
  })

  it('命令集合与后端分派一致', () => {
    const ids = manifest.contributes.commands.map((command) => command.id)
    expect([...ids].sort()).toEqual([...COMMANDS].sort())
  })

  it('转写工具以 write 风险暴露，并声明采集会话与轮询工具', () => {
    const tools = manifest.contributes.assistantTools
    expect(tools).toHaveLength(8)
    const submit = tools.find((tool) => tool.command === 'speech.transcribe-remote')
    expect(submit?.id).toBe('speech.transcribe-remote')
    expect(submit?.risk).toBe('write')
    const result = tools.find((tool) => tool.command === 'speech.job-result')
    expect(result?.id).toBe('speech.transcribe-result')
    expect(result?.risk).toBe('read')
    const status = tools.find((tool) => tool.command === 'speech.settings-get')
    expect(status?.risk).toBe('read')
    for (const command of [
      'speech.capture-start',
      'speech.capture-push',
      'speech.capture-stop',
      'speech.capture-cancel',
    ]) {
      const tool = tools.find((item) => item.command === command)
      expect(tool?.risk).toBe('write')
    }
    const captureStatus = tools.find((tool) => tool.command === 'speech.capture-status')
    expect(captureStatus?.risk).toBe('read')
    for (const tool of tools) expect(COMMANDS).toContain(tool.command)
  })

  it('参数 Schema 保留不可用通道参数，供服务显性拒绝', () => {
    const tool = manifest.contributes.assistantTools.find(
      (item) => item.command === 'speech.transcribe-remote',
    )
    const schema = tool?.argsSchema as {
      required: string[]
      properties: Record<string, { enum?: string[] }>
    }
    expect(schema.required).toEqual([])
    expect(schema.properties.channel.enum).toEqual(['local', 'remote', 'auto'])
    expect(schema.properties.preference).toBeDefined()
    expect(schema.properties).not.toHaveProperty('endpoint')
    expect(schema.properties).not.toHaveProperty('apiKey')
    expect(schema.properties).not.toHaveProperty('provider')
  })
})
