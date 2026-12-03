import { describe, expect, it, vi } from 'vitest'
import { ensureEncryptionKey, KEY_BYTES, randomHex } from '@nest-shared/crypto'
import type { AssistantInvoke } from '@nest-shared/types'

describe('ensureEncryptionKey', () => {
  it('生成 256-bit 随机密钥并通过 crypto-init 交给 Rust', async () => {
    const invoke = vi.fn(async () => ({ ok: true })) as AssistantInvoke
    await expect(ensureEncryptionKey(invoke)).resolves.toEqual({ ok: true })

    const args = (
      invoke as unknown as { mock: { calls: Array<[string, Record<string, unknown> | undefined]> } }
    ).mock.calls[0][1] as { key?: string; ts?: string }
    expect(args?.key).toMatch(/^[0-9a-f]{64}$/)
    expect(args?.key).toHaveLength(KEY_BYTES * 2)
    expect(args?.ts, '首次落库时间由前端传入，wasm 侧不应取系统时钟').toMatch(/^\d+$/)
  })

  it('两次生成不重复（随机源可用）', () => {
    const first = randomHex(KEY_BYTES)
    const second = randomHex(KEY_BYTES)
    expect(first).not.toBe(second)
  })

  it('命令失败时原样上交，不静默吞掉', async () => {
    const invoke = vi.fn(async () => {
      throw new Error('crypto-init rejected')
    }) as AssistantInvoke
    await expect(ensureEncryptionKey(invoke)).rejects.toThrow('crypto-init rejected')
  })
})
