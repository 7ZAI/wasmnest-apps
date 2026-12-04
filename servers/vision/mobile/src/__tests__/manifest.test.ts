/**
 * 移动端清单静态约束
 *
 * 移动端只有国内供应商远端识别：不得声明本地视觉 / 推理权限，也不使用桌面的
 * `api` 互调面；跨应用调用只经 `assistantTools`。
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
  'vision.settings-get',
  'vision.settings-set',
  'vision.crypto-init',
  'vision.channels-probe',
  'vision.records-list',
  'vision.recognize-remote',
  'vision.job-result',
  'vision.service-status',
]

const FORBIDDEN_PERMISSIONS = [
  'apps:control',
  'audio:capture',
  'audio:io',
  'stt:infer',
  'stt:model',
]

describe('移动端 vision 清单', () => {
  it('声明移动平台、共享插件标识与 rust 库名', () => {
    expect(manifest.id).toBe('com.wasmnest.vision')
    expect(manifest.platform).toBe('mobile')
    expect(manifest.version).toBe('0.0.1')
    expect(manifest.rustLibrary).toBe('wasmnest_plugin_vision')
    expect(manifest.type).toBe('internal-business')
  })

  it('只申请网络与存储权限', () => {
    expect(manifest.permissions).toContain('network:http')
    expect(manifest.permissions).toContain('storage')
    for (const forbidden of FORBIDDEN_PERMISSIONS) {
      expect(manifest.permissions).not.toContain(forbidden)
    }
  })

  it('没有桌面互调 api，也没有预授权 URL', () => {
    expect(manifest.api).toBeUndefined()
    expect(manifest.preauthUrls).toBeUndefined()
  })

  it('声明全部移动命令', () => {
    const ids = manifest.contributes.commands.map((command) => command.id)
    for (const command of COMMANDS) {
      expect(ids).toContain(command)
    }
  })

  it('助手工具覆盖识别、结果与服务状态', () => {
    const tools = manifest.contributes.assistantTools
    expect(tools.find((tool) => tool.command === 'vision.recognize-remote')?.risk).toBe('write')
    expect(tools.find((tool) => tool.command === 'vision.job-result')?.risk).toBe('read')
    expect(tools.find((tool) => tool.command === 'vision.service-status')?.risk).toBe('read')
    const recognize = tools.find((tool) => tool.command === 'vision.recognize-remote')
    expect(recognize?.argsSchema).toHaveProperty('properties.image')
  })
})
