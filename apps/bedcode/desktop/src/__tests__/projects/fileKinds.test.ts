/**
 * 文件语言与图标注册表：图标区分、整名优先、复合后缀、同源派生
 */
import { describe, it, expect } from 'vitest'
import {
  FILE_KINDS,
  getLangByFilename,
  resolveFileIcon,
  getFileIcon,
} from '@/utils/projects/fileKinds'

describe('fileKinds 注册表', () => {
  it('主流语言各有可区分的图标，且不等于 generic', () => {
    const samples: Record<string, string> = {
      'a.ts': 'typescript',
      'a.js': 'javascript',
      'App.vue': 'vue',
      'App.svelte': 'svelte',
      'a.py': 'python',
      'a.rs': 'rust',
      'a.go': 'go',
      'a.java': 'java',
      'a.kt': 'kotlin',
      'a.c': 'c',
      'a.cpp': 'cpp',
      'a.cs': 'csharp',
      'a.rb': 'ruby',
      'a.php': 'php',
      'a.swift': 'swift',
      'a.html': 'html',
      'a.css': 'css',
      'a.scss': 'scss',
      'a.less': 'less',
      'a.json': 'json',
      'a.yaml': 'yaml',
      'a.toml': 'toml',
      'a.ini': 'ini',
      'a.md': 'markdown',
      'a.sh': 'shell',
      'a.ps1': 'powershell',
      'a.sql': 'sql',
      'a.xml': 'xml',
      'a.graphql': 'graphql',
      'a.png': 'image',
    }
    for (const [name, kind] of Object.entries(samples)) {
      expect(resolveFileIcon(name), name).toBe(kind)
      expect(resolveFileIcon(name), name).not.toBe('generic')
    }
  })

  it('整名优先于扩展名：构建与依赖清单走 config / lock 图标', () => {
    expect(resolveFileIcon('Cargo.toml')).toBe('config')
    expect(getLangByFilename('Cargo.toml')).toBe('toml')
    expect(resolveFileIcon('package.json')).toBe('config')
    expect(getLangByFilename('package.json')).toBe('json')
    expect(resolveFileIcon('tsconfig.node.json')).toBe('config')
    expect(resolveFileIcon('pnpm-lock.yaml')).toBe('lock')
    expect(getLangByFilename('pnpm-lock.yaml')).toBeNull()
    expect(resolveFileIcon('package-lock.json')).toBe('lock')
    expect(resolveFileIcon('Cargo.lock')).toBe('lock')
  })

  it('复合后缀按最长匹配：.d.ts 仍是 TypeScript', () => {
    expect(resolveFileIcon('vite-env.d.ts')).toBe('typescript')
    expect(getLangByFilename('vite-env.d.ts')).toBe('typescript')
  })

  it('大小写不敏感', () => {
    expect(resolveFileIcon('MAIN.RS')).toBe('rust')
    expect(resolveFileIcon('Dockerfile')).toBe('config')
    expect(getLangByFilename('Dockerfile')).toBe('dockerfile')
    expect(getLangByFilename('Makefile')).toBe('makefile')
  })

  it('无扩展 / 未知扩展 / 空名回落 generic，且不高亮', () => {
    for (const name of ['LICENSE', 'notes.unknownext', '', 'CHANGELOG']) {
      expect(resolveFileIcon(name), name).toBe('generic')
      expect(getLangByFilename(name), name).toBeNull()
    }
  })

  it('getFileIcon 与 resolveFileIcon 同义', () => {
    expect(getFileIcon('a.rs')).toBe(resolveFileIcon('a.rs'))
  })

  it('注册表自身没有重复的扩展名条目', () => {
    const seen = new Map<string, string>()
    for (const entry of FILE_KINDS) {
      for (const ext of entry.exts) {
        expect(seen.has(ext), ext).toBe(false)
        seen.set(ext, entry.id)
      }
    }
  })
})
