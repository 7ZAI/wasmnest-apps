import {describe, expect , test} from "nsh/test";
import { fn, waitFor } from "./mock";
import { deriveMascotState } from "../../../../shared/ui/mascot-state"

describe('deriveMascotState', () => {
  test('五种输入分别得到五种状态', () => {
    expect(deriveMascotState({})).toBe('idle')
    expect(deriveMascotState({ awaitingFirstToken: true })).toBe('thinking')
    expect(deriveMascotState({ streaming: true })).toBe('streaming')
    expect(deriveMascotState({ toolStates: ['running'] })).toBe('tooling')
    expect(deriveMascotState({ error: '连接失败' })).toBe('error')
  })

  test('多个条件同时成立时按错误 → 工具 → 流式 → 思考取一个', () => {
    expect(
      deriveMascotState({
        error: 'x',
        toolStates: ['running'],
        streaming: true,
        awaitingFirstToken: true,
      }),
    ).toBe('error')

    expect(deriveMascotState({ toolStates: ['awaiting'], streaming: true })).toBe('tooling')
    expect(deriveMascotState({ streaming: true, awaitingFirstToken: true })).toBe('streaming')
  })

  test('已结束或已拒绝的工具不触发工具态', () => {
    expect(deriveMascotState({ toolStates: ['done', 'rejected', 'stopped'] })).toBe('idle')
  })

  test('空错误字符串不触发错误态', () => {
    expect(deriveMascotState({ error: '' })).toBe('idle')
  })
})