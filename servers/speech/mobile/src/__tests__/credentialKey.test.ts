import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CREDENTIAL_KEY_STORAGE,
  browserCredentialKeyStorage,
  resolveCredentialKey,
  type CredentialKeyStorage,
} from '../utils/credentialKey'

const VALID_KEY = 'ab'.repeat(32)

function memoryStorage(initial: Record<string, string> = {}): CredentialKeyStorage & {
  values: Record<string, string>
} {
  const values: Record<string, string> = { ...initial }
  return {
    values,
    getItem: (key) => (key in values ? values[key] : null),
    setItem: (key, value) => {
      values[key] = value
    },
  }
}

describe('移动端凭据密钥持久化', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('首次生成并写入，后续读取同一个密钥', () => {
    const storage = memoryStorage()
    const generate = vi.fn(() => VALID_KEY)
    const first = resolveCredentialKey(storage, generate)
    expect(first).toEqual({ keyHex: VALID_KEY, persisted: true, replaced: false })
    expect(storage.values[CREDENTIAL_KEY_STORAGE]).toBe(VALID_KEY)

    const second = resolveCredentialKey(storage, vi.fn())
    expect(second).toEqual({ keyHex: VALID_KEY, persisted: true, replaced: false })
  })

  it('本地存储不可用时退化为会话密钥', () => {
    const result = resolveCredentialKey(null, () => VALID_KEY)
    expect(result).toEqual({ keyHex: VALID_KEY, persisted: false, replaced: false })
  })

  it('读取抛错时仍生成本次密钥', () => {
    const storage: CredentialKeyStorage = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('denied')
      },
    }
    const result = resolveCredentialKey(storage, () => VALID_KEY)
    expect(result.keyHex).toBe(VALID_KEY)
    expect(result.persisted).toBe(false)
  })

  it('写入抛错时显性标记为未持久化', () => {
    const storage: CredentialKeyStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    const result = resolveCredentialKey(storage, () => VALID_KEY)
    expect(result.persisted).toBe(false)
    expect(result.replaced).toBe(false)
  })

  it('损坏的旧值被替换并标记', () => {
    const storage = memoryStorage({ [CREDENTIAL_KEY_STORAGE]: 'not-a-key' })
    const result = resolveCredentialKey(storage, () => VALID_KEY)
    expect(result).toEqual({ keyHex: VALID_KEY, persisted: true, replaced: true })
    expect(storage.values[CREDENTIAL_KEY_STORAGE]).toBe(VALID_KEY)
  })

  it('大小写不同的合法密钥按同一密钥复用', () => {
    const storage = memoryStorage({ [CREDENTIAL_KEY_STORAGE]: VALID_KEY.toUpperCase() })
    const result = resolveCredentialKey(storage, vi.fn())
    expect(result.keyHex).toBe(VALID_KEY)
    expect(result.persisted).toBe(true)
  })

  it('生成器返回非法密钥时显性失败', () => {
    expect(() => resolveCredentialKey(memoryStorage(), () => 'short')).toThrow(
      'resolveCredentialKey',
    )
  })

  it('浏览器存储入口返回可用的 localStorage', () => {
    const storage = browserCredentialKeyStorage()
    expect(storage).not.toBeNull()
    storage?.setItem(CREDENTIAL_KEY_STORAGE, VALID_KEY)
    expect(localStorage.getItem(CREDENTIAL_KEY_STORAGE)).toBe(VALID_KEY)
  })
})
