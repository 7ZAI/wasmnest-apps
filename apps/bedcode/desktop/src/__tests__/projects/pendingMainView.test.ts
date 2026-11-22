/**
 * 主视图意图通道：写入、覆盖、一次性、项目隔离
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  clearMainViewIntent,
  requestMainView,
  takeMainViewIntent,
} from '@/utils/projects/pendingMainView'

describe('pendingMainView', () => {
  beforeEach(() => clearMainViewIntent())

  it('写入后读取一次，第二次为空', () => {
    requestMainView('p-1', 'files')
    expect(takeMainViewIntent('p-1')).toBe('files')
    expect(takeMainViewIntent('p-1')).toBeNull()
  })

  it('同项目重复写入以最后一次为准', () => {
    requestMainView('p-1', 'files')
    requestMainView('p-1', 'terminal')
    expect(takeMainViewIntent('p-1')).toBe('terminal')
  })

  it('不同项目互不串值', () => {
    requestMainView('p-1', 'files')
    requestMainView('p-2', 'terminal')
    expect(takeMainViewIntent('p-2')).toBe('terminal')
    expect(takeMainViewIntent('p-1')).toBe('files')
  })

  it('空项目 id 不写入也不读取', () => {
    requestMainView('', 'files')
    expect(takeMainViewIntent('')).toBeNull()
  })

  it('清空后全部失效', () => {
    requestMainView('p-1', 'files')
    clearMainViewIntent()
    expect(takeMainViewIntent('p-1')).toBeNull()
  })
})
