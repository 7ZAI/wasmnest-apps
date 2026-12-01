/**
 * useSkills 扫描状态自愈契约
 *
 * 实机：扫描完成回调由宿主尽力投递，事件丢失或插件重载后状态随 host-storage
 * 停在 `scanning`；guest 侧重入闸门又拒绝再次发起，重启也解不开。本测试锁
 * 四条外部可见行为：
 * - S1 从未扫描（idle）→ 挂载自动发起一次扫描
 * - S2 读到失活守卫落下的 `scan-interrupted` → 自动重扫一次
 * - S3 在途（scanning）→ 按间隔回拉状态；非 interrupted 终态停表、卸载清表
 * - S4 真实失败（scan-failed）不自动重扫，避免失败风暴
 */

import { COMMANDS } from '@/commands'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  SCAN_WATCHDOG_INTERVAL_MS,
  useSkills,
  type UseSkillsReturn,
} from '../../agents/composables/useSkills'
import type { SkillsDomainState } from '../../agents/types'

const execute = vi.fn(
  async (command: string, _args?: Record<string, unknown>): Promise<Record<string, unknown>> => {
    switch (command) {
      case COMMANDS.AGENT_GET_SKILLS_STATE:
        return { state: stateOf('idle') }
      case COMMANDS.AGENT_SCAN_SKILLS:
        return { state: stateOf('scanning') }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  },
)

let emitSkills: ((payload: unknown) => void) | null = null

function makeContext(): PluginContext {
  return {
    i18n: { t: (k: string) => k, getI18n: () => undefined },
    commands: { execute },
    events: {
      on: (name: string, cb: (payload: unknown) => void) => {
        if (name === 'plugin:bedcode:skills') emitSkills = cb
        return { dispose: () => {} }
      },
    },
  } as unknown as PluginContext
}

function stateOf(status: SkillsDomainState['status'], error: string | null = null): SkillsDomainState {
  return {
    status,
    error,
    scannedAt: null,
    libraryRoot: '/home/u/.agents/skills',
    importing: false,
    skills: [],
    targets: {},
    github: { last: null },
    import: { last: null },
  }
}

function mountSkills(): { skills: UseSkillsReturn; wrapper: ReturnType<typeof mount> } {
  let skills!: UseSkillsReturn
  const Host = defineComponent({
    setup() {
      skills = useSkills(makeContext())
      return () => h('div')
    },
  })
  const wrapper = mount(Host)
  return { skills, wrapper }
}

const callsOf = (name: string) => execute.mock.calls.filter((c) => c[0] === name)

beforeEach(() => {
  vi.clearAllMocks()
  emitSkills = null
  execute.mockImplementation(async (command: string) => {
    switch (command) {
      case COMMANDS.AGENT_GET_SKILLS_STATE:
        return { state: stateOf('idle') }
      case COMMANDS.AGENT_SCAN_SKILLS:
        return { state: stateOf('scanning') }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('S1 首拉自动扫描', () => {
  it('状态 idle → 自动发起一次扫描，并用命令返回值落地在途状态', async () => {
    const { skills, wrapper } = mountSkills()
    await flushPromises()

    expect(callsOf(COMMANDS.AGENT_GET_SKILLS_STATE)).toHaveLength(1)
    expect(callsOf(COMMANDS.AGENT_SCAN_SKILLS)).toHaveLength(1)
    expect(skills.state.value?.status).toBe('scanning')
    wrapper.unmount()
  })
})

describe('S2 失活扫描自动重扫', () => {
  it('状态 error + scan-interrupted → 自动重扫一次', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_GET_SKILLS_STATE) {
        return { state: stateOf('error', 'scan-interrupted') }
      }
      if (command === COMMANDS.AGENT_SCAN_SKILLS) {
        return { state: stateOf('scanning') }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const { skills, wrapper } = mountSkills()
    await flushPromises()

    expect(callsOf(COMMANDS.AGENT_SCAN_SKILLS)).toHaveLength(1)
    expect(skills.state.value?.status).toBe('scanning')
    wrapper.unmount()
  })
})

describe('S4 真实失败不制造重试风暴', () => {
  it('状态 error + scan-failed → 不自动重扫（留给用户手动重试）', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_GET_SKILLS_STATE) {
        return { state: stateOf('error', 'scan-failed') }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const { skills, wrapper } = mountSkills()
    await flushPromises()

    expect(callsOf(COMMANDS.AGENT_SCAN_SKILLS)).toHaveLength(0)
    expect(skills.state.value?.status).toBe('error')
    wrapper.unmount()
  })
})

describe('S3 扫描在途对账（watchdog）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
  })

  it('卡在 scanning → 定期回拉；拉到非 interrupted 终态后停表', async () => {
    let pulled = 0
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_GET_SKILLS_STATE) {
        pulled += 1
        return { state: pulled === 1 ? stateOf('scanning') : stateOf('error', 'scan-failed') }
      }
      if (command === COMMANDS.AGENT_SCAN_SKILLS) {
        return { state: stateOf('scanning') }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const { skills, wrapper } = mountSkills()
    await flushPromises()
    const before = callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length

    await vi.advanceTimersByTimeAsync(SCAN_WATCHDOG_INTERVAL_MS)
    await flushPromises()
    expect(callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length).toBe(before + 1)
    expect(skills.state.value?.status, '对账必须把卡住的 scanning 拉回终态').toBe('error')

    // 终态停表：再推进多个间隔不再回拉
    const settled = callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length
    await vi.advanceTimersByTimeAsync(SCAN_WATCHDOG_INTERVAL_MS * 3)
    await flushPromises()
    expect(callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length).toBe(settled)
    wrapper.unmount()
  })

  it('卸载清表：不再回拉（不泄漏定时器）', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_GET_SKILLS_STATE) {
        return { state: stateOf('scanning') }
      }
      if (command === COMMANDS.AGENT_SCAN_SKILLS) {
        return { state: stateOf('scanning') }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const { wrapper } = mountSkills()
    await flushPromises()

    wrapper.unmount()
    const afterUnmount = callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length
    await vi.advanceTimersByTimeAsync(SCAN_WATCHDOG_INTERVAL_MS * 3)
    await flushPromises()
    expect(callsOf(COMMANDS.AGENT_GET_SKILLS_STATE).length).toBe(afterUnmount)
  })
})