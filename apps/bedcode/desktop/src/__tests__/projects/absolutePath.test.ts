/**
 * 绝对路径拼接：盘符、UNC、POSIX、空入参与分隔符归一
 */
import { describe, it, expect } from 'vitest'
import { detectPathStyle, joinAbsolutePath } from '@/utils/projects/absolutePath'

describe('detectPathStyle', () => {
  it('识别盘符与 UNC 为 windows，其余为 posix', () => {
    expect(detectPathStyle('C:\\Users\\me\\proj')).toBe('windows')
    expect(detectPathStyle('D:/work')).toBe('windows')
    expect(detectPathStyle('\\\\server\\share\\proj')).toBe('windows')
    expect(detectPathStyle('/home/me/proj')).toBe('posix')
    expect(detectPathStyle('relative/dir')).toBe('posix')
  })
})

describe('joinAbsolutePath', () => {
  it('Windows 盘符：反斜杠拼接，不混合分隔符', () => {
    expect(joinAbsolutePath('C:\\Users\\me\\proj', 'src/a.ts')).toBe(
      'C:\\Users\\me\\proj\\src\\a.ts',
    )
  })

  it('Windows 盘符根不产生双反斜杠', () => {
    expect(joinAbsolutePath('C:\\', 'src/a.ts')).toBe('C:\\src\\a.ts')
  })

  it('UNC 路径拼接', () => {
    expect(joinAbsolutePath('\\\\server\\share\\proj', 'a/b')).toBe('\\\\server\\share\\proj\\a\\b')
  })

  it('POSIX 路径拼接并归一尾分隔符', () => {
    expect(joinAbsolutePath('/home/me/proj', 'src/a.ts')).toBe('/home/me/proj/src/a.ts')
    expect(joinAbsolutePath('/home/me/proj/', 'src/a.ts')).toBe('/home/me/proj/src/a.ts')
    expect(joinAbsolutePath('/', 'src/a.ts')).toBe('/src/a.ts')
  })

  it('空工作目录或空相对路径返回 null', () => {
    expect(joinAbsolutePath('', 'src/a.ts')).toBeNull()
    expect(joinAbsolutePath('/home/me/proj', '')).toBeNull()
  })

  it('中文与空格原样保留，不做引号包裹或转义', () => {
    expect(joinAbsolutePath('/home/me/我的 项目', '源码/入口.ts')).toBe(
      '/home/me/我的 项目/源码/入口.ts',
    )
  })

  it('不修改入参', () => {
    const base = '/home/me/proj'
    const rel = 'src/a.ts'
    joinAbsolutePath(base, rel)
    expect(base).toBe('/home/me/proj')
    expect(rel).toBe('src/a.ts')
  })
})
