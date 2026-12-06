/**
 * 跳转栈的纯语义（浏览器式前进 / 返回）
 *
 * 只断言外部行为：入栈顺序、回退与前进的落点、前进分支被新跳转截断、上限裁剪、
 * 连续同位置去重。不测内部存储结构。
 */
import { describe, it, expect } from 'vitest'
import {
  backJump,
  createHistory,
  forwardJump,
  MAX_HISTORY,
  moveCursor,
  pushJump,
  type JumpEntry,
} from '@/utils/projects/navigationHistory'

const at = (line: number, path = 'a.ts'): JumpEntry => ({ path, line })

describe('跳转栈', () => {
  it('首次入栈后不可回退，第二次入栈即可回退', () => {
    let history = pushJump(createHistory(), at(1))
    expect(history.canBack).toBe(false)
    expect(history.canForward).toBe(false)

    history = pushJump(history, at(10))
    expect(history.canBack).toBe(true)
    expect(backJump(history)).toEqual(at(1))

    history = moveCursor(history, -1)
    expect(history.canBack).toBe(false)
    expect(history.canForward).toBe(true)
    expect(forwardJump(history)).toEqual(at(10))
  })

  it('回退后再跳新位置会截断前进分支', () => {
    let history = pushJump(createHistory(), at(1))
    history = pushJump(history, at(10))
    history = moveCursor(history, -1) // 回到 1
    history = pushJump(history, at(20))

    expect(history.entries).toEqual([at(1), at(20)])
    expect(history.canForward).toBe(false)
  })

  it('连续重复的同一位置不重复入栈', () => {
    let history = pushJump(createHistory(), at(5))
    history = pushJump(history, at(5))
    expect(history.entries.length).toBe(1)
  })

  it(`上限 ${MAX_HISTORY} 条：超出后丢最旧的，游标仍指向最新`, () => {
    let history = createHistory()
    for (let line = 1; line <= MAX_HISTORY + 7; line += 1) {
      history = pushJump(history, at(line))
    }
    expect(history.entries.length).toBe(MAX_HISTORY)
    expect(history.entries.at(-1)).toEqual(at(MAX_HISTORY + 7))
    expect(history.entries[0]).toEqual(at(8))
    expect(history.cursor).toBe(MAX_HISTORY - 1)
    expect(history.canForward).toBe(false)
  })

  it('跨文件跳转同样按历史语义工作', () => {
    let history = pushJump(createHistory(), at(3, 'a.ts'))
    history = pushJump(history, at(7, 'b.ts'))
    expect(backJump(history)).toEqual(at(3, 'a.ts'))
    history = moveCursor(history, -1)
    expect(forwardJump(history)).toEqual(at(7, 'b.ts'))
  })

  it('边界上不越界：空历史与两端都不产生目标', () => {
    const empty = createHistory()
    expect(backJump(empty)).toBeUndefined()
    expect(forwardJump(empty)).toBeUndefined()
    expect(moveCursor(empty, -1)).toBe(empty)

    let history = pushJump(createHistory(), at(1))
    history = pushJump(history, at(2))
    expect(moveCursor(history, 1)).toBe(history)
  })
})
