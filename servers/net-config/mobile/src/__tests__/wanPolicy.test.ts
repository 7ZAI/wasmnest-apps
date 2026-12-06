import { describe, expect, it, vi } from 'vitest'
import type { NetConfigContext } from '../appContext'
import { effectiveAllowWan, useWanPolicy } from '../composables/useWanPolicy'
import { splitWireError } from '../composables/useRelayProbe'

function makeContext() {
  const execute = vi.fn(async (command: string) => {
    if (command === 'net-config.wan-policy.get') {
      return {
        version: 1,
        apps: {
          'com.wasmnest.file-transfer': {
            allowWan: false,
            note: '',
            updatedAt: '2026-12-04T00:00:00Z',
          },
        },
      }
    }
    return { version: 1, apps: {} }
  })
  return {
    id: 'com.wasmnest.net-config',
    appInvoke: execute,
    i18n: { t: (key: string) => key },
    locale: () => 'zh-CN',
  }
}

describe('useWanPolicy（移动端）', () => {
  it('缺字段按允许，显式 false 按禁止', () => {
    expect(effectiveAllowWan(null)).toBe(true)
    expect(effectiveAllowWan({ allowWan: false, note: '', updatedAt: 'x' })).toBe(false)
    expect(effectiveAllowWan({ allowWan: true, note: '', updatedAt: 'x' })).toBe(true)
  })

  it('按插件 id 排序加载注册表', async () => {
    const wan = useWanPolicy(makeContext() as unknown as NetConfigContext)
    await wan.load()
    expect(wan.rows.value).toHaveLength(1)
    expect(wan.rows.value[0].pluginId).toBe('com.wasmnest.file-transfer')
    expect(wan.rows.value[0].name).toBe('com.wasmnest.file-transfer')
  })
})

describe('splitWireError', () => {
  it('权限拒绝与能力域错误码分开', () => {
    expect(splitWireError('permission denied: tunnel:probe')).toEqual({
      code: 'permission',
      detail: 'tunnel:probe',
    })
    expect(splitWireError('relay-unreachable: 拒绝连接')).toEqual({
      code: 'relay-unreachable',
      detail: '拒绝连接',
    })
  })
})