import { describe, expect, it } from 'vitest'
import zhCN from '../../i18n/zh-CN'
import en from '../../i18n/en'
import { createAssistantI18n, MESSAGE_NAMESPACE } from '../../i18n'

describe('i18n key 完整性', () => {
  it('zh-CN 与 en 的 key 集合完全一致', () => {
    const zhKeys = Object.keys(zhCN).sort()
    const enKeys = Object.keys(en).sort()
    expect(enKeys).toEqual(zhKeys)
  })

  it('文案值非空', () => {
    for (const [key, value] of Object.entries(zhCN)) {
      expect(typeof value, key).toBe('string')
      expect(value.trim().length, key).toBeGreaterThan(0)
    }
  })

  it('每个挂载实例独立切换语言', () => {
    const page = createAssistantI18n('zh-CN')
    const overlay = createAssistantI18n('en')
    overlay.global.locale.value = 'zh-CN'
    expect(page.global.locale.value).toBe('zh-CN')
    expect(overlay.global.locale.value).toBe('zh-CN')

    page.global.locale.value = 'en'
    expect(overlay.global.locale.value).toBe('zh-CN')
    expect(page.global.t(`${MESSAGE_NAMESPACE}.assistant.chat.newTask`)).toBe(
      en['assistant.chat.newTask'],
    )
  })
})