import { describe, it, expect, vi, beforeEach } from 'vitest'
import { COMMANDS } from '@/commands'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import i18n from '@/i18n'
import AgentPoolArea from '@/components/orchestration/AgentPoolArea.vue'
import AppSelectField from '@/components/ui/AppSelectField.vue'

import type { AgentOption, AgentProfileView } from '@/composables/orchestration/types'

const execute = vi.fn()
let acpEnabled = true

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
  adapterInstalled: true,
  adapterVersion: null,
  adapterState: 'ready',
  login: 'unknown',
  createdAt: '2026-11-05T00:00:00Z',
  updatedAt: '2026-11-05T00:00:00Z',
}

const CODEX_PROFILE: AgentProfileView = {
  ...PROFILE,
  id: 'ap-codex',
  name: 'Codex 实现',
  cli: 'codex',
  model: 'gpt-6-astra',
  thinkingLevel: 'high',
  orchestratable: false,
  adapterInstalled: false,
  adapterVersion: null,
  adapterState: 'adapter-missing',
  login: 'logged-out',
}

const ACP_STATE = {
  enabled: true,
  protocolVersion: 2,
  sidecar: { source: 'wasmnest_acp_sidecar.mjs', version: 'test' },
  clis: {
    codex: {
      cli: 'codex',
      displayName: 'Codex',
      installed: true,
      adapterName: 'codex-acp',
      npmPackage: '@agentclientprotocol/codex-acp',
      pinnedVersion: '2.13.0',
      adapterInstalled: false,
      adapterVersion: null,
      versionMatched: false,
      adapterEntry: null,
      login: 'logged-out',
      state: 'adapter-missing',
      lastProbeAt: '2026-12-11T10:00:00Z',
      lastError: 'adapter-missing',
      source: 'npm',
    },
  },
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
  execute.mockImplementation(async (command: string, args?: { enabled?: boolean }) => {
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
      case COMMANDS.AGENT_ACP_STATE:
        return { ...ACP_STATE, enabled: acpEnabled }
      case COMMANDS.AGENT_ACP_INSTALL:
        return { ...ACP_STATE, enabled: acpEnabled }
      case COMMANDS.AGENT_ACP_SET_ENABLED:
        acpEnabled = args?.enabled !== false
        return { enabled: acpEnabled }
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
  acpEnabled = true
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
    // 注册表里已有已安装 CLI，空态给可点的创建入口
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
    // 一个已安装 CLI 都没有时不能新建：Agent 类型没有合法可选项
    expect(noCli.find('[data-testid="orchestration-pool-create"]').attributes('disabled')).toBe('')
    expect(
      noCli.find('[data-testid="orchestration-pool-empty-create"]').attributes('disabled'),
    ).toBe('')
    await noCli.find('[data-testid="orchestration-pool-refresh-cli"]').trigger('click')
    expect(noCli.emitted('refresh')).toHaveLength(1)

    await noCli.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()
    expect(noCli.find('[data-testid="orchestration-pool-form"]').exists()).toBe(false)
    noCli.unmount()
  })

  it('Agent 类型下拉只列 Agent Hub 已安装 CLI', async () => {
    const wrapper = mountPool([])
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as { value: string; label: string }[]
    expect(options.map((option) => option.value)).toEqual(['pi'])
    expect(cliField?.props('modelValue')).toBe('pi')
    wrapper.unmount()
  })

  it('未安装 CLI 不进入类型下拉，无桥接的已安装 CLI 保留标注', async () => {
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
    expect(options.map((option) => option.value)).toEqual(['pi', 'opencode', 'claude'])
    expect(options.find((option) => option.value === 'codex')).toBeUndefined()
    expect(options.find((option) => option.value === 'claude')?.label).toContain(
      'orchestration.pool.cliNoBridge',
    )
    wrapper.unmount()
  })

  it('编辑已卸载成员：保留原 CLI 且不请求模型 / 思考等级清单', async () => {
    const offline: AgentProfileView = {
      ...PROFILE,
      cli: 'opencode',
      model: null,
      thinkingLevel: null,
      enabled: false,
      ready: false,
    }
    const wrapper = mountPool([offline])
    await flushPromises()
    execute.mockClear()

    await wrapper.find('[data-testid="orchestration-pool-edit"]').trigger('click')
    await flushPromises()

    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as {
      value: string
      label: string
      disabled?: boolean
    }[]
    expect(options.map((option) => option.value)).toEqual(['pi', 'opencode'])
    const kept = options.find((option) => option.value === 'opencode')
    expect(kept?.disabled).toBe(true)
    expect(kept?.label).toContain('orchestration.pool.cliNotInstalled')
    expect(cliField?.props('modelValue')).toBe('opencode')
    // 未安装 CLI 没有可用的能力清单：不发 options 请求，思考下拉为空，模型输入禁用
    expect(
      execute.mock.calls.filter(([command]) => command === COMMANDS.AGENT_PROFILE_OPTIONS),
    ).toHaveLength(0)
    const thinkingField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-thinking')
    expect(thinkingField?.props('disabled')).toBe(true)
    expect(
      wrapper.find('[data-testid="orchestration-pool-model-custom"]').attributes('disabled'),
    ).toBe('')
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

  it('思考等级与模型选项跟随当前已安装 CLI 的能力清单', async () => {
    const wrapper = mountPool(
      [],
      [
        { id: 'pi', displayName: 'Pi', ready: true, orchestratable: true },
        { id: 'opencode', displayName: 'OpenCode', ready: true, orchestratable: true },
      ],
    )
    await flushPromises()
    execute.mockImplementation(async (command: string, args?: Record<string, unknown>) => {
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_PROFILE_OPTIONS) {
        const cli = String((args as { cli?: string } | undefined)?.cli ?? '')
        return cli === 'pi'
          ? {
              cli,
              installed: true,
              bridgeCapable: true,
              models: [
                { value: 'anthropic/claude-sonnet-4.5', label: 'sonnet', source: 'catalog' },
              ],
              thinkingLevels: ['low', 'high'],
            }
          : {
              cli,
              installed: true,
              bridgeCapable: true,
              models: [{ value: 'opencode/gpt-5', label: 'gpt-5', source: 'catalog' }],
              thinkingLevels: [],
            }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    await wrapper.find('[data-testid="orchestration-pool-create"]').trigger('click')
    await flushPromises()

    const fieldByTestId = (testid: string) =>
      wrapper.findAllComponents(AppSelectField).find((field) => field.props('testid') === testid)
    let thinking = fieldByTestId('orchestration-pool-thinking')
    expect((thinking?.props('options') as { value: string }[]).map((o) => o.value)).toEqual([
      'low',
      'high',
    ])
    let model = fieldByTestId('orchestration-pool-model')
    expect((model?.props('options') as { value: string }[]).map((o) => o.value)).toEqual([
      'anthropic/claude-sonnet-4.5',
      '__custom_model__',
    ])

    await fieldByTestId('orchestration-pool-cli')?.vm.$emit('update:modelValue', 'opencode')
    await flushPromises()

    thinking = fieldByTestId('orchestration-pool-thinking')
    expect(thinking?.props('disabled')).toBe(true)
    model = fieldByTestId('orchestration-pool-model')
    expect((model?.props('options') as { value: string }[]).map((o) => o.value)).toEqual([
      'opencode/gpt-5',
      '__custom_model__',
    ])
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

    // 默认仍优先可编排的 pi（opencode 未安装，不在类型候选内）
    const cliField = wrapper
      .findAllComponents(AppSelectField)
      .find((field) => field.props('testid') === 'orchestration-pool-cli')
    const options = cliField?.props('options') as { value: string; label: string }[]
    expect(options.map((option) => option.value)).toEqual(['pi', 'claude'])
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

  it('ACP agent 显示 adapter 缺失 / 未登录，并提供安装入口', async () => {
    const wrapper = mountPool(
      [CODEX_PROFILE],
      [
        ...CLI_OPTIONS,
        { id: 'codex', displayName: 'Codex', ready: true, orchestratable: false },
      ],
    )
    await flushPromises()

    expect(
      wrapper.find('[data-testid="orchestration-pool-adapter-state"]').exists(),
    ).toBe(true)
    expect(
      wrapper.find('[data-testid="orchestration-pool-login-required"]').exists(),
    ).toBe(true)
    const install = wrapper.find('[data-testid="orchestration-pool-adapter-install"]')
    expect(install.exists()).toBe(true)
    await install.trigger('click')
    await flushPromises()
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_ACP_INSTALL, { cli: 'codex' })
    wrapper.unmount()
  })

  it('ACP 总开关关闭时调用 set-enabled', async () => {
    const wrapper = mountPool([PROFILE])
    await flushPromises()
    const toggle = wrapper.find('[data-testid="orchestration-pool-acp-toggle"] input')
    expect(toggle.exists()).toBe(true)
    await toggle.setValue(false)
    await flushPromises()
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_ACP_SET_ENABLED, { enabled: false })
    wrapper.unmount()
  })
})
