import { describe, it, expect, vi, beforeEach } from 'vitest'
import { COMMANDS } from '@/commands'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import i18n from '@/i18n'
import AgentPoolArea from '@/components/orchestration/AgentPoolArea.vue'
import AppSelectField from '@/components/ui/AppSelectField.vue'
import Toggle from '@/components/Toggle.vue'
import type { AgentOption, AgentProfileView } from '@/composables/orchestration/types'

const execute = vi.fn()

const PROFILE: AgentProfileView = {
  id: 'ap-frontend',
  name: '前端实现',
  cli: 'pi',
  model: 'anthropic/claude-sonnet-4.5',
  thinkingLevel: 'high',
  tags: ['frontend'],
  specialties: ['Vue', 'CSS'],
  description: '负责前端页面实现与联调。',
  enabled: true,
  ready: true,
  orchestratable: true,
  createdAt: '2026-11-05T00:00:00Z',
  updatedAt: '2026-11-05T00:00:00Z',
}

const CLI_OPTIONS: AgentOption[] = [
  { id: 'pi', displayName: 'Pi', ready: true, orchestratable: true },
  { id: 'opencode', displayName: 'OpenCode', ready: false, orchestratable: true },
]

const POOL_ERROR_PREFIX = 'com.wasmnest.bedcode.orchestration.pool.error.'
/** mock 的「已注册」池错误码白名单；白名单外的 key 原样返回（= 未注册） */
const REGISTERED_POOL_ERRORS = new Set([
  'profile-name-taken',
  'profile-not-found',
  'profile-in-use',
])

function makeContext(): PluginContext {
  const translate = (key: string, params?: Record<string, unknown>) => {
    // 信封 code 是注册后的完整 key：只有白名单内的码才算「已注册」；
    // 未注册 key 原样返回（与 vue-i18n 一致，不受 params 影响）
    if (key.startsWith(POOL_ERROR_PREFIX)) {
      return REGISTERED_POOL_ERRORS.has(key.slice(POOL_ERROR_PREFIX.length)) ? `T:${key}` : key
    }
    if (key === 'com.wasmnest.bedcode.orchestration.pool.saveFailed') return 'T:save-failed'
    if (!params || Object.keys(params).length === 0) return key
    return `${key}(${Object.entries(params)
      .map(([name, value]) => `${name}=${value}`)
      .join(',')})`
  }
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: translate, getI18n: () => ({ global: { t: translate } }) },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function mountPool(profiles: AgentProfileView[], clis: AgentOption[] = CLI_OPTIONS) {
  execute.mockImplementation(async (command: string) => {
    switch (command) {
      case COMMANDS.AGENT_PROFILE_LIST:
        return { profiles }
      case COMMANDS.AGENT_PROFILE_USAGE:
        return { orchestrations: [] }
      case COMMANDS.AGENT_PROFILE_OPTIONS:
        return {
          cli: 'pi',
          installed: true,
          bridgeCapable: true,
          models: [{ value: 'anthropic/claude-sonnet-4.5', label: 'sonnet', source: 'catalog' }],
          thinkingLevels: ['low', 'high'],
        }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  })
  return mount(AgentPoolArea, {
    props: { agents: clis },
    global: {
      plugins: [i18n],
      provide: { pluginContext: makeContext() },
      stubs: { teleport: true },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('AgentPoolArea', () => {
  it('渲染池成员：名称 / 职责 / 擅长 / 模型 / 思考等级', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()

    const card = wrapper.find('[data-testid="orchestration-pool-card"]')
    expect(card.exists()).toBe(true)
    expect(card.text()).toContain('前端实现')
    expect(card.text()).toContain('负责前端页面实现与联调。')
    expect(card.text()).toContain('Vue')
    expect(card.text()).toContain('anthropic/claude-sonnet-4.5')
    expect(card.text()).toContain('orchestration.pool.thinkingChip(level=high)')
    wrapper.unmount()
  })

  it('空态与无已安装 CLI 的提示互斥，并可显式刷新 CLI', async () => {
    const empty = mountPool([])
    await flushPromises()
    expect(empty.find('[data-testid="orchestration-pool-empty"]').exists()).toBe(true)
    // 空态给可点的创建入口（注册表非空即可用），点击直接进创建表单
    const emptyCreate = empty.find('[data-testid="orchestration-pool-empty-create"]')
    expect(emptyCreate.exists()).toBe(true)
    expect(emptyCreate.attributes('disabled')).toBeUndefined()
    await emptyCreate.trigger('click')
    expect(empty.find('[data-testid="orchestration-pool-form"]').exists()).toBe(true)
    empty.unmount()

    const noCli = mountPool(
      [],
      CLI_OPTIONS.map((cli) => ({ ...cli, ready: false })),
    )
    await flushPromises()
    expect(noCli.text()).toContain('orchestration.pool.noCli')
    // 全部未安装也能先建停用配置：类型清单来自 Agent Hub 注册表，不按安装态截断。
    expect(
      noCli.find('[data-testid="orchestration-pool-create"]').attributes('disabled'),
    ).toBeUndefined()
    expect(
      noCli.find('[data-testid="orchestration-pool-empty-create"]').attributes('disabled'),
    ).toBeUndefined()
    await noCli.find('[data-testid="orchestration-pool-refresh-cli"]').trigger('click')
    expect(noCli.emitted('refresh')).toHaveLength(1)

    await noCli.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    const toggle = noCli.findComponent(Toggle)
    expect(toggle.props('modelValue')).toBe(false)
    expect(toggle.props('disabled')).toBe(true)
    noCli.unmount()
  })

  it('Agent Hub 清单全量进入下拉，未安装 CLI 标注', async () => {
    const wrapper = mountPool([])
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as { value: string; label: string }[]
    expect(options.map((option) => option.value)).toEqual(['pi', 'opencode'])
    expect(options.find((option) => option.value === 'opencode')?.label).toContain(
      'orchestration.pool.cliNotInstalled',
    )
    expect(cliField?.props('modelValue')).toBe('pi')
    wrapper.unmount()
  })

  it('下拉跟随 Agent Hub 全量清单（含未安装 / 无桥接标注）', async () => {
    const wrapper = mountPool(
      [],
      [
        { id: 'pi', displayName: 'Pi', ready: true, orchestratable: true },
        { id: 'opencode', displayName: 'OpenCode', ready: true, orchestratable: true },
        { id: 'codex', displayName: 'Codex CLI', ready: false, orchestratable: true },
        { id: 'claude', displayName: 'Claude Code', ready: true, orchestratable: false },
      ],
    )
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as { value: string; label: string }[]
    expect(options.map((option) => option.value)).toEqual(['pi', 'opencode', 'codex', 'claude'])
    expect(options.find((option) => option.value === 'codex')?.label).toContain(
      'orchestration.pool.cliNotInstalled',
    )
    expect(options.find((option) => option.value === 'claude')?.label).toContain(
      'orchestration.pool.cliNoBridge',
    )
    wrapper.unmount()
  })

  it('选择未安装 CLI：自动停用、开关禁用、保存提交停用', async () => {
    const wrapper = mountPool([])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'opencode',
          installed: false,
          bridgeCapable: true,
          models: [],
          thinkingLevels: [],
        }
      }
      if (command === COMMANDS.AGENT_PROFILE_CREATE) {
        return { profile: { ...PROFILE, cli: 'opencode', enabled: false } }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    expect(cliField?.props('help')).toBe('')

    await cliField?.vm.$emit('update:modelValue', 'opencode')
    await flushPromises()

    const nextCliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    expect(nextCliField?.props('help')).toBe('orchestration.pool.cliNotInstalledHint')
    const toggle = wrapper.findComponent(Toggle)
    expect(toggle.props('disabled')).toBe(true)
    expect(toggle.props('modelValue')).toBe(false)

    await wrapper.find('[data-testid="orchestration-pool-name"]').setValue('离线预置')
    await wrapper.find('[data-testid="orchestration-pool-description"]').setValue('等装好再用')
    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const call = execute.mock.calls.find(([command]) => command === COMMANDS.AGENT_PROFILE_CREATE)
    expect(call?.[1]).toMatchObject({ cli: 'opencode', enabled: false })
    wrapper.unmount()
  })

  it('创建：提交归一后的输入，成功后重新拉取列表', async () => {
    const wrapper = mountPool([])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'pi',
          installed: true,
          bridgeCapable: true,
          models: [],
          thinkingLevels: ['high'],
        }
      }
      if (command === COMMANDS.AGENT_PROFILE_CREATE) return { profile: PROFILE }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-pool-name"]').setValue('  前端实现  ')
    await wrapper
      .find('[data-testid="orchestration-pool-tags"]')
      .setValue('frontend, vue, frontend')
    await wrapper
      .find('[data-testid="orchestration-pool-specialties"]')
      .setValue('组件拆分, 样式还原')
    await wrapper
      .find('[data-testid="orchestration-pool-description"]')
      .setValue('  负责前端页面实现。  ')
    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const call = execute.mock.calls.find(([command]) => command === COMMANDS.AGENT_PROFILE_CREATE)
    expect(call).toBeTruthy()
    expect(call?.[1]).toMatchObject({
      name: '前端实现',
      cli: 'pi',
      tags: ['frontend', 'vue'],
      specialties: ['组件拆分', '样式还原'],
      description: '负责前端页面实现。',
      enabled: true,
    })
    expect(
      execute.mock.calls.filter(([command]) => command === COMMANDS.AGENT_PROFILE_LIST).length,
    ).toBeGreaterThanOrEqual(2)
    wrapper.unmount()
  })

  it('业务错误码映射到池文案，而不是回显原始 detail', async () => {
    const wrapper = mountPool([])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return { cli: 'pi', installed: true, bridgeCapable: true, models: [], thinkingLevels: [] }
      }
      if (command === COMMANDS.AGENT_PROFILE_CREATE) {
        throw { code: 'com.wasmnest.bedcode.orchestration.pool.error.profile-name-taken' }
      }
      throw new Error(`unexpected command: ${command}`)
    })
    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-pool-name"]').setValue('前端实现')
    await wrapper.find('[data-testid="orchestration-pool-description"]').setValue('职责')
    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const error = wrapper.find('[data-testid="orchestration-pool-form-error"]')
    expect(error.text()).toContain('orchestration.pool.error.profile-name-taken')
    expect(error.text()).not.toContain('profile-name-taken:')
    wrapper.unmount()
  })

  it('未注册信封码不输出 key 原文，落 fallback 文案', async () => {
    const wrapper = mountPool([])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return { cli: 'pi', installed: true, bridgeCapable: true, models: [], thinkingLevels: [] }
      }
      if (command === COMMANDS.AGENT_PROFILE_CREATE) {
        throw { code: 'com.wasmnest.bedcode.orchestration.pool.error.profile-unregistered' }
      }
      throw new Error(`unexpected command: ${command}`)
    })
    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-pool-name"]').setValue('前端实现')
    await wrapper.find('[data-testid="orchestration-pool-description"]').setValue('职责')
    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const error = wrapper.find('[data-testid="orchestration-pool-form-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toBe('T:save-failed')
    wrapper.unmount()
  })

  it('删除需要二次确认，确认后调用删除并刷新', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_USAGE) return { orchestrations: [] }
      if (command === COMMANDS.AGENT_PROFILE_DELETE) return { deleted: true }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return { cli: 'pi', installed: true, bridgeCapable: true, models: [], thinkingLevels: [] }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-delete"]').trigger('click')
    await flushPromises()
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_PROFILE_USAGE, { id: PROFILE.id })
    expect(execute).not.toHaveBeenCalledWith(COMMANDS.AGENT_PROFILE_DELETE, expect.anything())
    await wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_PROFILE_DELETE, { id: PROFILE.id })
    wrapper.unmount()
  })

  it('编辑成员保留模型 / 思考等级，CLI 选项只请求一次（H6）', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'pi',
          installed: true,
          bridgeCapable: true,
          models: [{ value: PROFILE.model, label: PROFILE.model, source: 'catalog' }],
          thinkingLevels: ['low', 'high'],
        }
      }
      if (command === COMMANDS.AGENT_PROFILE_UPDATE) return { profile: PROFILE }
      throw new Error(`unexpected command: ${command}`)
    })
    execute.mockClear()

    await wrapper.find('[data-testid="orchestration-pool-edit"]').trigger('click')
    await flushPromises()

    const modelField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-model')
    expect(modelField).toBeTruthy()
    expect(modelField?.props('modelValue')).toBe(PROFILE.model)

    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const update = execute.mock.calls.find(([command]) => command === COMMANDS.AGENT_PROFILE_UPDATE)
    expect(update).toBeTruthy()
    expect(update?.[1]).toMatchObject({
      id: PROFILE.id,
      cli: 'pi',
      model: PROFILE.model,
      thinkingLevel: PROFILE.thinkingLevel,
    })
    expect(
      execute.mock.calls.filter(([command]) => command === COMMANDS.AGENT_PROFILE_OPTIONS),
    ).toHaveLength(1)
    wrapper.unmount()
  })

  it('模型下拉列出该 CLI 已适配的模型，选「自定义」切回手填', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'pi',
          installed: true,
          bridgeCapable: true,
          models: [
            { value: 'anthropic/claude-sonnet-4.5', label: 'sonnet', source: 'catalog' },
            { value: 'openai/gpt-5', label: 'gpt-5', source: 'catalog' },
          ],
          thinkingLevels: ['low', 'high'],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-edit"]').trigger('click')
    await flushPromises()

    const modelField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-model')
    const values = (modelField?.props('options') as { value: string }[]).map(
      (option) => option.value,
    )
    expect(values).toEqual(['anthropic/claude-sonnet-4.5', 'openai/gpt-5', '__custom_model__'])

    await modelField?.vm.$emit('update:modelValue', '__custom_model__')
    await flushPromises()
    expect(wrapper.find('[data-testid="orchestration-pool-model"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="orchestration-pool-model-custom"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('目录为空（无枚举入口的 CLI）直接给自由输入', async () => {
    const wrapper = mountPool([])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'claude',
          installed: true,
          bridgeCapable: true,
          models: [],
          thinkingLevels: [],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-pool-model"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="orchestration-pool-model-custom"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('无桥接 CLI 也能建成员：下拉标注、表单提示、保存可提交', async () => {
    const claude: AgentOption = {
      id: 'claude',
      displayName: 'Claude',
      ready: true,
      orchestratable: false,
    }
    const wrapper = mountPool([], [...CLI_OPTIONS, claude])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        return {
          cli: 'claude',
          installed: true,
          bridgeCapable: false,
          models: [],
          thinkingLevels: ['high'],
        }
      }
      if (command === COMMANDS.AGENT_PROFILE_CREATE)
        return { profile: { ...PROFILE, cli: 'claude' } }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    // 默认仍优先可编排的 pi（opencode 未安装，但清单全量下发）
    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as { value: string; label: string }[]
    expect(options.map((option) => option.value)).toEqual(['pi', 'opencode', 'claude'])
    expect(options.find((option) => option.value === 'claude')?.label).toContain(
      'orchestration.pool.cliNoBridge',
    )

    await cliField?.vm.$emit('update:modelValue', 'claude')
    await flushPromises()
    expect(wrapper.find('[data-testid="orchestration-pool-bridge-hint"]').text()).toBe(
      'orchestration.pool.bridgeHint',
    )

    await wrapper.find('[data-testid="orchestration-pool-name"]').setValue('评审')
    await wrapper.find('[data-testid="orchestration-pool-description"]').setValue('只做只读评审')
    await wrapper.find('[data-testid="orchestration-pool-save"]').trigger('click')
    await flushPromises()

    const call = execute.mock.calls.find(([command]) => command === COMMANDS.AGENT_PROFILE_CREATE)
    expect(call?.[1]).toMatchObject({ name: '评审', cli: 'claude' })
    wrapper.unmount()
  })

  it('卡片给无桥接成员标「不可编排」', async () => {
    const wrapper = mountPool([{ ...PROFILE, cli: 'claude', orchestratable: false }])
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-pool-no-bridge"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('存在未完成编排时阻止删除并列出可跳转的任务', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_USAGE) {
        return {
          orchestrations: [
            { id: 'o-running', title: '运行中的编排', status: 'running' },
            { id: 'o-draft', title: '待执行编排', status: 'draft' },
          ],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-delete"]').trigger('click')
    await flushPromises()

    const blocked = wrapper.find('[data-testid="orchestration-pool-blocked-tasks"]')
    expect(blocked.exists()).toBe(true)
    expect(blocked.text()).toContain('运行中的编排')
    expect(blocked.text()).toContain('待执行编排')
    expect(blocked.text()).toContain('orchestration.status.running')
    expect(wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').exists()).toBe(false)
    expect(execute).not.toHaveBeenCalledWith(COMMANDS.AGENT_PROFILE_DELETE, expect.anything())

    await wrapper.find('[data-testid="orchestration-pool-blocked-task"]').trigger('click')
    expect(wrapper.emitted('open-orchestration')).toEqual([['o-running']])
    wrapper.unmount()
  })

  it('Usage 检查失败时不允许删除', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_USAGE) throw new Error('usage unavailable')
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-delete"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-pool-delete-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').exists()).toBe(false)
    expect(execute).not.toHaveBeenCalledWith(COMMANDS.AGENT_PROFILE_DELETE, expect.anything())
    wrapper.unmount()
  })

  it('删除时并发新增编排会刷新阻塞列表并阻止删除', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    let usageCalls = 0
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_USAGE) {
        usageCalls += 1
        return {
          orchestrations:
            usageCalls === 1 ? [] : [{ id: 'o-race', title: '并发新增编排', status: 'planning' }],
        }
      }
      if (command === COMMANDS.AGENT_PROFILE_DELETE) {
        throw { code: 'com.wasmnest.bedcode.orchestration.pool.error.profile-in-use' }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-delete"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-pool-blocked-tasks"]').text()).toContain(
      '并发新增编排',
    )
    expect(wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('删除失败提示落在确认弹窗内', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [PROFILE] }
      if (command === COMMANDS.AGENT_PROFILE_USAGE) return { orchestrations: [] }
      if (command === COMMANDS.AGENT_PROFILE_DELETE) {
        throw { code: 'com.wasmnest.bedcode.orchestration.pool.error.profile-not-found' }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-delete"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-pool-delete-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-pool-delete-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="orchestration-pool-error"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
