/**
 * Agent 配置一键还原（组件层 + composable 行为契约）
 *
 * 断言外部可见行为：归档信息、按安装判定的还原 / 跳过分组、空态与按钮禁用、
 * 动作入参、上次结果与业务失败上抛；不测 mock 自身与内部实现。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { COMMANDS } from '@/commands'
import RestoreDialog from '../../agents/components/RestoreDialog.vue'
import { useRestore } from '../../agents/composables/useRestore'
import type { RestoreLastResult, RestorePlan } from '../../agents/types'

const execute = vi.fn(
  async (
    _command: string,
    _args?: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> => null,
)

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: {
      t: (k: string, params?: Record<string, unknown>) =>
        params && Object.keys(params).length > 0
          ? `${k}(${Object.entries(params)
              .map(([pk, pv]) => `${pk}=${String(pv)}`)
              .join(',')})`
          : k,
      getI18n: () => ({ global: { t: (k: string) => k } }),
    },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }) },
  } as unknown as PluginContext
}

function mountDialog(props: Record<string, unknown> = {}) {
  return mount(RestoreDialog, {
    props: { last: null, ...props },
    global: {
      provide: { pluginContext: makeContext() },
      stubs: { teleport: true },
    },
  })
}

function plan(over: Partial<RestorePlan> = {}): RestorePlan {
  return {
    archive: '/home/u/Downloads/bedcode-agent-backup-20261207-153000.tar.gz',
    bytes: 2048,
    createdAt: 1_796_657_400_000,
    createdAtUtc: '2026-12-07T15:30:00Z',
    sourcePlatform: 'linux',
    crossPlatform: false,
    agents: [
      {
        id: 'pi',
        displayName: 'Pi',
        installed: true,
        installState: 'installed',
        restorable: true,
        kinds: ['settings', 'providers', 'skills'],
        fileCount: 3,
        missingCount: 0,
        skipReason: null,
      },
      {
        id: 'codex',
        displayName: 'Codex CLI',
        installed: false,
        installState: 'not-installed',
        restorable: false,
        kinds: ['settings'],
        fileCount: 2,
        missingCount: 0,
        skipReason: 'not-installed',
      },
    ],
    unknownAgents: [],
    shared: { available: true, restorable: true, kinds: ['skills'], pathCount: 1 },
    presetCount: 3,
    restorableCount: 1,
    ...over,
  }
}

function lastResult(over: Partial<RestoreLastResult> = {}): RestoreLastResult {
  return {
    ok: true,
    archive: '/home/u/Downloads/bedcode-agent-backup-20261207-153000.tar.gz',
    restoredAgents: ['pi'],
    skippedAgents: [],
    itemCount: 4,
    presetCount: 3,
    finishedAt: 1_796_657_500_000,
    error: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  execute.mockImplementation(async () => null)
})

describe('RestoreDialog 范围与动作', () => {
  it('未选归档时给空态与选择入口，回显上次结果，开始按钮禁用', async () => {
    const w = mountDialog({ open: true, plan: null, last: lastResult() })
    expect(w.find('[data-testid="restore-dialog"]').exists()).toBe(true)
    expect(w.find('[data-testid="restore-empty"]').exists()).toBe(true)
    expect(w.get('[data-testid="restore-last"]').text()).toContain('hub.restore.lastMeta')
    expect(w.get('[data-testid="restore-start"]').attributes('disabled')).toBeDefined()
    await w.get('[data-testid="restore-pick"]').trigger('click')
    expect(w.emitted('pick')).toBeTruthy()
    w.unmount()
  })

  it('展示归档信息、已安装 agent、跳过原因、共享技能与预设', () => {
    const w = mountDialog({ open: true, plan: plan() })
    expect(w.get('[data-testid="restore-archive"]').text()).toContain('bedcode-agent-backup')
    expect(w.get('[data-testid="restore-file-meta"]').text()).toContain('size=2.0 KB')
    const row = w.get('[data-testid="restore-agent-pi"]')
    expect(row.text()).toContain('Pi')
    expect(row.text()).toContain('hub.backup.kind.settings')
    expect(w.find('[data-testid="restore-agent-codex"]').exists()).toBe(false)
    expect(w.get('[data-testid="restore-skip-codex"]').text()).toContain(
      'hub.restore.skip.notInstalled',
    )
    expect(w.get('[data-testid="restore-shared"]').text()).toContain('hub.restore.sharedSkills')
    expect(w.get('[data-testid="restore-presets"]').text()).toContain('n=3')
    expect(w.get('[data-testid="restore-warning"]').text()).toContain('hub.restore.warning')
    w.unmount()
  })

  it('点开始还原带归档路径发 run', async () => {
    const w = mountDialog({ open: true, plan: plan() })
    await w.get('[data-testid="restore-start"]').trigger('click')
    expect(w.emitted('run')?.[0]).toEqual([plan().archive])
    w.unmount()
  })

  it('重新选择按钮把动作交给父层', async () => {
    const w = mountDialog({ open: true, plan: plan() })
    await w.get('[data-testid="restore-repick"]').trigger('click')
    expect(w.emitted('pick')).toBeTruthy()
    w.unmount()
  })

  it('没有已安装 agent 时给说明并禁用开始按钮', () => {
    const w = mountDialog({
      open: true,
      plan: plan({
        agents: plan().agents.map((agent) => ({
          ...agent,
          installed: false,
          installState: 'unknown',
          restorable: false,
          skipReason: 'unknown-install',
        })),
        restorableCount: 0,
      }),
    })
    expect(w.find('[data-testid="restore-none"]').exists()).toBe(true)
    expect(w.get('[data-testid="restore-start"]').attributes('disabled')).toBeDefined()
    expect(w.get('[data-testid="restore-skip-pi"]').text()).toContain(
      'hub.restore.skip.unknownInstall',
    )
    w.unmount()
  })

  it('跨平台归档与未知 agent 显式提示', () => {
    const w = mountDialog({
      open: true,
      plan: plan({ crossPlatform: true, sourcePlatform: 'windows', unknownAgents: ['future'] }),
    })
    expect(w.get('[data-testid="restore-cross-platform"]').text()).toContain('platform=windows')
    expect(w.get('[data-testid="restore-unknown"]').text()).toContain('ids=future')
    w.unmount()
  })

  it('运行中禁用动作并显示进行中文案', () => {
    const w = mountDialog({ open: true, plan: plan(), running: true })
    const start = w.get('[data-testid="restore-start"]')
    expect(start.attributes('disabled')).toBeDefined()
    expect(start.text()).toBe('hub.restore.running')
    w.unmount()
  })

  it('失败文案与上次还原结果上屏', () => {
    const w = mountDialog({
      open: true,
      plan: plan(),
      error: 'hub.restore.error.partial',
      last: lastResult(),
    })
    expect(w.get('[data-testid="restore-error"]').text()).toBe('hub.restore.error.partial')
    expect(w.get('[data-testid="restore-last"]').text()).toContain('hub.restore.lastMeta')
    w.unmount()
  })

  it('上次还原失败显示失败态', () => {
    const w = mountDialog({
      open: true,
      plan: plan(),
      last: lastResult({ ok: false, error: 'boom' }),
    })
    expect(w.get('[data-testid="restore-last"]').text()).toContain('hub.restore.lastFailed')
    expect(w.get('[data-testid="restore-last"]').text()).toContain('boom')
    w.unmount()
  })

  it('Esc 关闭弹窗', async () => {
    const w = mountDialog({ open: true, plan: plan() })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(w.emitted('close')).toBeTruthy()
    w.unmount()
  })
})

describe('useRestore 命令编排', () => {
  function mountComposable() {
    let api: ReturnType<typeof useRestore> | null = null
    const Comp = defineComponent({
      setup() {
        api = useRestore(makeContext())
        return () => h('div')
      },
    })
    const w = mount(Comp)
    if (!api) throw new Error('composable not created')
    return { api: api as ReturnType<typeof useRestore>, w }
  }

  it('load 不带归档时只取上次结果', async () => {
    execute.mockImplementation(async (cmd) => {
      if (cmd === COMMANDS.AGENT_GET_RESTORE_PLAN) return { plan: null, last: lastResult() }
      return null
    })
    const { api, w } = mountComposable()
    await api.load()
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_GET_RESTORE_PLAN, {})
    expect(api.plan.value).toBeNull()
    expect(api.last.value?.restoredAgents).toEqual(['pi'])
    expect(api.loading.value).toBe(false)
    w.unmount()
  })

  it('load 带归档时拉取计划', async () => {
    execute.mockImplementation(async (cmd) => {
      if (cmd === COMMANDS.AGENT_GET_RESTORE_PLAN) return { plan: plan(), last: null }
      return null
    })
    const { api, w } = mountComposable()
    await api.load(plan().archive)
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_GET_RESTORE_PLAN, {
      archive: plan().archive,
    })
    expect(api.plan.value?.archive).toBe(plan().archive)
    w.unmount()
  })

  it('pickFile 取消返回 null，选中返回路径', async () => {
    const { api, w } = mountComposable()
    execute.mockResolvedValueOnce({ picked: false, path: '' })
    expect(await api.pickFile()).toBeNull()
    execute.mockResolvedValueOnce({ picked: true, path: '/tmp/a.tar.gz' })
    expect(await api.pickFile()).toBe('/tmp/a.tar.gz')
    w.unmount()
  })

  it('run 以归档调命令并在结束后重拉计划', async () => {
    execute.mockImplementation(async (cmd) => {
      if (cmd === COMMANDS.AGENT_RUN_RESTORE) {
        return {
          ok: true,
          archive: plan().archive,
          restoredAgents: ['pi'],
          skippedAgents: [],
          itemCount: 4,
          presetCount: 3,
          last: lastResult(),
        }
      }
      if (cmd === COMMANDS.AGENT_GET_RESTORE_PLAN) return { plan: plan(), last: lastResult() }
      return null
    })
    const { api, w } = mountComposable()
    const result = await api.run(plan().archive)
    expect(result.restoredAgents).toEqual(['pi'])
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_RUN_RESTORE, {
      archive: plan().archive,
    })
    expect(execute.mock.calls.filter((c) => c[0] === COMMANDS.AGENT_GET_RESTORE_PLAN)).toHaveLength(1)
    expect(api.running.value).toBe(false)
    w.unmount()
  })

  it('run 失败时上抛且复位 running', async () => {
    execute.mockRejectedValueOnce(new Error('boom'))
    const { api, w } = mountComposable()
    await expect(api.run(plan().archive)).rejects.toThrow('boom')
    expect(api.running.value).toBe(false)
    w.unmount()
  })

  it('load 失败时上抛并清空计划', async () => {
    execute.mockRejectedValueOnce(new Error('boom'))
    const { api, w } = mountComposable()
    await expect(api.load(plan().archive)).rejects.toThrow('boom')
    expect(api.plan.value).toBeNull()
    expect(api.loading.value).toBe(false)
    w.unmount()
  })
})