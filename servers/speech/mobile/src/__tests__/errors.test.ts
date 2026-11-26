import { describe, expect, it } from 'vitest'
import {
  displayError,
  errorHintKey,
  errorMessageKey,
  isKnownErrorKind,
  SPEECH_ERROR_KINDS,
} from '../utils/errors'

describe('错误分类映射', () => {
  it('每个稳定分类都有独立文案键', () => {
    for (const kind of SPEECH_ERROR_KINDS) {
      expect(isKnownErrorKind(kind)).toBe(true)
      expect(errorMessageKey(kind)).toBe(`error.kind.${kind}`)
      expect(errorHintKey(kind)).toBe(`error.hint.${kind}`)
    }
  })

  it('未知分类回落到 internal，但仍保留原始分类与消息', () => {
    const display = displayError('mystery', 'raw detail')
    expect(display.kind).toBe('mystery')
    expect(display.messageKey).toBe('error.kind.internal')
    expect(display.hintKey).toBe('error.hint.internal')
    expect(display.detail).toBe('raw detail')
  })

  it('空消息不产生 detail', () => {
    expect(displayError('network', '   ').detail).toBeNull()
  })
})
