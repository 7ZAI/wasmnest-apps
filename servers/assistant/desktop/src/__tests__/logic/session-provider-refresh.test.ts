/**
 * 发送前刷新供应商（回归锁）
 *
 * 场景：供应商在宿主设置页（独立 Vue 实例）新增或更新后，对话会话持有的
 * 供应商快照仍是旧的。发送必须重新拉取一次，否则会误报「尚未配置供应商」。
 * 用假 invoke 驱动（内存后端模拟 Rust 命令面），不依赖真实宿主。
 */
import {describe, expect , test} from "nsh/test";
import { fn, waitFor } from "./mock";
import { NestChatSession } from "../../../../shared/chat/session"
import type { AssistantInvoke, ConversationRecord, ProviderRecord } from "../../../../shared/types"

const PROVIDER: ProviderRecord = {
  id: 'prov-1',
  name: 'sensenova',
  apiStyle: 'openai-compatible',
  baseUrl: 'https://token.sensenova.cn/v1',
  model: 'sensenova-6.8-flash-lite',
  isDefault: true,
}

const COMPANION: ConversationRecord = {
  id: 'nest-companion',
  title: '长期陪伴',
  kind: 'companion',
  createdAt: '0',
  updatedAt: '0',
  archived: false,
}

function makeInvoke(state: { providers: ProviderRecord[] }): {
  invoke: AssistantInvoke
  calls: string[]
} {
  const calls: string[] = []
  const invoke = (async <T = unknown>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<T> => {
    calls.push(command)
    switch (command) {
      case 'assistant.providers-list':
        return { providers: state.providers } as T
      case 'assistant.vault-get-secret':
        return { value: 'sk-test' } as T
      case 'assistant.conversations-list':
        return { conversations: [COMPANION] } as T
      case 'assistant.conversations-create':
        return { id: COMPANION.id } as T
      case 'assistant.conversations-rename':
        return { ok: true } as T
      case 'assistant.messages-append':
        return { ok: true, id: 'msg-1', seq: 1 } as T
      case 'assistant.messages-count':
        return { count: 0 } as T
      case 'assistant.messages-list':
        return { messages: [] } as T
      case 'assistant.memory-list':
        return { facts: [] } as T
      case 'assistant.settings-get':
        return { key: String(args?.key), value: null } as T
      case 'assistant.chat-stream':
        // 触达流式入口即说明前置通过；抛错由 StreamFn 编码为 error 事件收尾
        throw new Error('测试：流式入口已到达')
      default:
        throw new Error(`未知命令：${command}`)
    }
  }) as unknown as AssistantInvoke
  return { invoke, calls }
}

function makeSession(state: { providers: ProviderRecord[] }): {
  session: NestChatSession
  calls: string[]
} {
  const { invoke, calls } = makeInvoke(state)
  const session = new NestChatSession({
    invoke,
    subscribe: () => () => {},
    lang: 'zh-CN',
  })
  return { session, calls }
}

describe('发送前刷新供应商', () => {
  test('会话快照为空但宿主已配置时，send 重新拉取并使用新供应商', async () => {
    const state = { providers: [PROVIDER] }
    const { session, calls } = makeSession(state)
    expect(session.providers).toHaveLength(0)

    await session.send('你好')

    expect(session.providers).toHaveLength(1)
    expect(calls).toContain('assistant.providers-list')
    expect(calls).toContain('assistant.chat-stream')
  })

  test('宿主仍未配置供应商时，send 点名缺失而不是静默返回', async () => {
    const state = { providers: [] }
    const { session } = makeSession(state)
    await expect(session.send('你好')).rejects.toThrow('尚未配置供应商')
  })
})