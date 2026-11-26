import { describe, expect, it } from 'vitest'
import { formatBytes, formatElapsed, formatTimestamp } from '../utils/format'

describe('展示格式化', () => {
  it('字节数按 1024 进制', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(1023)).toBe('1023 B')
    expect(formatBytes(1024)).toBe('1.0 KiB')
    expect(formatBytes(8 * 1024 * 1024)).toBe('8.0 MiB')
  })

  it('耗时 0 显示为未知，不伪装成瞬时完成', () => {
    expect(formatElapsed(0)).toBe('—')
    expect(formatElapsed(-1)).toBe('—')
    expect(formatElapsed(320)).toBe('320 ms')
    expect(formatElapsed(1500)).toBe('1.5 s')
  })

  it('时间戳 0 显示为未知，不显示 1970 年', () => {
    expect(formatTimestamp(0, 'zh-CN')).toBe('—')
    expect(formatTimestamp(Number.NaN, 'en')).toBe('—')
    expect(formatTimestamp(1_700_000_000_000, 'en')).not.toBe('—')
  })
})
