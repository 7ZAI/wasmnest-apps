/**
 * 前端命令真源契约
 *
 * `src/commands/index.ts` 由 Rust 常量表生成，是所有前端命令调用的唯一 id 来源。
 * 本文件守住两件事：
 * - 生成物可用：表非空、每条键与值都是非空字符串、id 无重复；
 * - 调用入口语义：`invokeCommand` 原样透传 id 与参数、原样返回结果、不吞异常。
 *
 * 生成物与 Rust 常量的逐项比对在漂移锁里做，这里不重复解析 Rust 源码。
 */
import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { COMMANDS, type BedcodeCommandId } from '@/commands'
import { invokeCommand } from '@/commands/invoke'

describe('命令生成物', () => {
  it('非空，且键与 id 都是非空字符串、id 不重复', () => {
    const entries = Object.entries(COMMANDS)
    expect(entries.length).toBeGreaterThan(0)

    for (const [key, id] of entries) {
      expect(key.trim()).not.toBe('')
      expect(typeof id).toBe('string')
      expect(id.trim()).not.toBe('')
    }

    const ids = entries.map(([, id]) => id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('联合类型覆盖生成表（编译期哨兵）', () => {
    const sessionList: BedcodeCommandId = COMMANDS.SESSION_LIST
    const taskQueueAdd: BedcodeCommandId = COMMANDS.TASK_QUEUE_ADD
    expect([sessionList, taskQueueAdd]).toEqual(['session.list', 'task.queue-add'])
  })
})

describe('invokeCommand', () => {
  it('把 id 与参数原样透传给 ctx.commands.execute 并返回结果', async () => {
    const execute = vi.fn(async () => ({ ok: true }))
    const ctx = { commands: { execute } } as unknown as Pick<PluginContext, 'commands'>

    const result = await invokeCommand(ctx, COMMANDS.TASK_QUEUE_ADD, {
      projectId: 'p1',
    })

    expect(execute).toHaveBeenCalledWith(COMMANDS.TASK_QUEUE_ADD, {
      projectId: 'p1',
    })
    expect(result).toEqual({ ok: true })
  })

  it('透传多个参数且不吞异常', async () => {
    const error = new Error('denied')
    const execute = vi.fn(async () => {
      throw error
    })
    const ctx = { commands: { execute } } as unknown as Pick<PluginContext, 'commands'>

    await expect(invokeCommand(ctx, COMMANDS.SESSION_INPUT, 's1', 'ls')).rejects.toBe(error)
    expect(execute).toHaveBeenCalledWith(COMMANDS.SESSION_INPUT, 's1', 'ls')
  })
})
