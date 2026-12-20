import {describe, expect , test} from "nsh/test";
import { fn, waitFor } from "./mock";
import { ensureEncryptionKey, KEY_BYTES, randomHex } from "../../../../shared/crypto"
import type { AssistantInvoke } from "../../../../shared/types"

describe('ensureEncryptionKey', () => {
  test('生成 256-bit 随机密钥并通过 crypto-init 交给 Rust', async () => {
    const invoke = fn(async () => ({ ok: true })) as AssistantInvoke
    await expect(ensureEncryptionKey(invoke)).resolves.toEqual({ ok: true })

    const args = (
      invoke as unknown as { mock: { calls: Array<[string, Record<string, unknown> | undefined]> } }
    ).mock.calls[0][1] as { key?: string; ts?: string }
    expect(args?.key).toMatch(/^[0-9a-f]{64}$/)
    expect(args?.key).toHaveLength(KEY_BYTES * 2)
    expect(args?.ts).toMatch(/^\d+$/)
  })

  test('两次生成不重复（随机源可用）', () => {
    const first = randomHex(KEY_BYTES)
    const second = randomHex(KEY_BYTES)
    expect(first).not.toBe(second)
  })

  test('命令失败时原样上交，不静默吞掉', async () => {
    const invoke = fn(async () => {
      throw new Error('crypto-init rejected')
    }) as AssistantInvoke
    await expect(ensureEncryptionKey(invoke)).rejects.toThrow('crypto-init rejected')
  })
})
