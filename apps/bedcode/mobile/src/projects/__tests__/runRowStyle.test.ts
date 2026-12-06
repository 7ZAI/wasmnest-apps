import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const runRow = readFileSync(resolve(__dirname, '../components/RunRow.vue'), 'utf8')

describe('运行行停止按钮：危险动作用红色', () => {
  it('should_paintStopButtonInDangerRed_when_runIsActive', () => {
    const block = runRow.match(/\.run-stop\s*\{[^}]*\}/)?.[0] ?? ''

    expect(block).toContain('color: var(--mobile-error)')
    expect(block).toContain('border: 1px solid var(--mobile-error)')
    expect(block).not.toContain('var(--mobile-text-muted)')
  })
})
