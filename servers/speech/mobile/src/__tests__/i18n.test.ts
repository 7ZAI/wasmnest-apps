import { describe, expect, it } from 'vitest'
import zhCN from '../i18n/zh-CN'
import en from '../i18n/en'
import { SPEECH_ERROR_KINDS } from '../utils/errors'

describe('Speech 移动端 i18n', () => {
  it('zh-CN 与 en 的键集合完全一致', () => {
    const zhKeys = Object.keys(zhCN).sort()
    const enKeys = Object.keys(en).sort()
    expect(enKeys).toEqual(zhKeys)
  })

  it('所有稳定错误分类都有文案与行动提示', () => {
    for (const kind of SPEECH_ERROR_KINDS) {
      expect(zhCN[`error.kind.${kind}`], `zh-CN 缺少 error.kind.${kind}`).toBeTruthy()
      expect(zhCN[`error.hint.${kind}`], `zh-CN 缺少 error.hint.${kind}`).toBeTruthy()
      expect(en[`error.kind.${kind}`], `en 缺少 error.kind.${kind}`).toBeTruthy()
      expect(en[`error.hint.${kind}`], `en 缺少 error.hint.${kind}`).toBeTruthy()
    }
  })

  it('常驻说明与关键锚点文案存在', () => {
    for (const locale of [zhCN, en]) {
      expect(locale['localUnavailable.title']).toBeTruthy()
      expect(locale['localUnavailable.note']).toBeTruthy()
      expect(locale['status.ready']).toBeTruthy()
      expect(locale['credential.set']).toBeTruthy()
      expect(locale['records.empty']).toBeTruthy()
      expect(locale['records.success']).toBeTruthy()
    }
  })

  it('不包含凭据明文或完整 URL 示例', () => {
    const joined = Object.values(zhCN).join('\n') + Object.values(en).join('\n')
    expect(joined).not.toMatch(/sk-[A-Za-z0-9]{8,}/)
    expect(joined).not.toContain('authorization: bearer')
  })
})
