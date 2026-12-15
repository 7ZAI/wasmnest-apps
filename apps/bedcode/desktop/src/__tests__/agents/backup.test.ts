/**
 * Agent 配置一键备份（组件层 + composable 行为契约）
 *
 * 断言外部可见行为：范围渲染、空态、保存目录改选、执行入参、业务失败上抛；
 * 不测 mock 自身与内部实现。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { COMMANDS } from '@/commands'
import BackupDialog from '../../agents/components/BackupDialog.vue'
import { useBackup } from '../../agents/composables/useBackup'
import type { BackupPlan } from '../../agents/types'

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
  return mount(BackupDialog, {
    props,
    global: {
      provide: { pluginContext: makeContext() },
      stubs: { teleport: true },
    },
  })
}

function plan(over: Partial<BackupPlan> = {}): BackupPlan {
  return {
    defaultDir: '/home/u/Downloads',
    agents: [
      {
        id: 'pi',
        displayName: 'Pi',
        available: true,
        kinds: ['settings', 'providers', 'skills'],
        paths: ['.pi/agent/settings.json', '.pi/agent/models.json', '.pi/agent/skills'],
      },
      {
        id: 'codex',
        displayName: 'Codex CLI',
        available: false,
        kinds: [],
        paths: [],
      },
    ],
    shared: { available: true, kinds: ['skills'], paths: ['.agents/skills'] },
    presetCount: 3,
    last: null,
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  execute.mockImplementation(async () => null)
})

describe('BackupDialog 范围与动作', () => {
  it('渲染可用 agent 的分类、共享技能库、预设条数与安全提示', () => {
    const w = mountDialog({ open: true, plan: plan() })
    expect(w.find('[data-testid="backup-dialog"]').exists()).toBe(true)
    const row = w.get('[data-testid="backup-agent-pi"]')
    expect(row.text()).toContain('Pi')
    expect(row.text()).toContain('hub.backup.kind.settings')
    expect(row.text()).toContain('hub.backup.kind.providers')
    expect(row.text()).toContain('hub.backup.kind.skills')
    // 无可用配置的 agent 不占行（本机没装就不在备份范围）
    expect(w.find('[data-testid="backup-agent-codex"]').exists()).toBe(false)
    expect(w.get('[data-testid="backup-shared"]').text()).toContain('hub.backup.kind.skills')
    expect(w.get('[data-testid="backup-presets"]').text()).toContain('n=3')
    expect(w.get('[data-testid="backup-warning"]').text()).toContain('hub.backup.warning')
    w.unmount()
  })

  it('保存目录默认回填 plan.defaultDir；点开始备份带目录发 run', async () => {
    const w = mountDialog({ open: true, plan: plan() })
    const input = w.get('[data-testid="backup-dir"]').element as HTMLInputElement
    expect(input.value).toBe('/home/u/Downloads')
    await w.get('[data-testid="backup-start"]').trigger('click')
    expect(w.emitted('run')?.[0]).toEqual(['/home/u/Downloads'])
    w.unmount()
  })

  it('选择目录按钮把动作交给父层', async () => {
    const w = mountDialog({ open: true, plan: plan() })
    await w.get('[data-testid="backup-pick"]').trigger('click')
    expect(w.emitted('pick')).toBeTruthy()
    w.unmount()
  })

  it('没有可备份配置时给空态并禁用开始按钮', () => {
    const w = mountDialog({
      open: true,
      plan: plan({
        agents: [],
        shared: { available: false, kinds: [], paths: [] },
        presetCount: 0,
      }),
    })
    expect(w.find('[data-testid="backup-empty"]').exists()).toBe(true)
    expect(w.get('[data-testid="backup-start"]').attributes('disabled')).toBeDefined()
    w.unmount()
  })

  it('运行中禁用开始按钮并显示进行中文案', () => {
    const w = mountDialog({ open: true, plan: plan(), running: true })
    const start = w.get('[data-testid="backup-start"]')
    expect(start.attributes('disabled')).toBeDefined()
    expect(start.text()).toBe('hub.backup.running')
    w.unmount()
  })

  it('失败文案上屏', () => {
    const w = mountDialog({ open: true, plan: plan(), error: 'hub.backup.failed' })
    expect(w.get('[data-testid="backup-error"]').text()).toBe('hub.backup.failed')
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

describe('useBackup 命令编排', () => {
  function mountComposable() {
    let api: ReturnType<typeof useBackup> | null = null
    const Comp = defineComponent({
      setup() {
        api = useBackup(makeContext())
        return () => h('div')
      },
    })
    const w = mount(Comp)
    if (!api) throw new Error('composable not created')
    return { api: api as ReturnType<typeof useBackup>, w }
  }

  it('load 拉取计划并落 state', async () => {
    execute.mockImplementation(async (cmd) => {
      if (cmd === COMMANDS.AGENT_GET_BACKUP_PLAN) return { plan: plan() }
      return null
    })
    const { api, w } = mountComposable()
    await api.load()
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_GET_BACKUP_PLAN, {})
    expect(api.plan.value?.defaultDir).toBe('/home/u/Downloads')
    expect(api.loading.value).toBe(false)
    w.unmount()
  })

  it('pickDir 取消返回 null，选中返回路径', async () => {
    const { api, w } = mountComposable()
    execute.mockResolvedValueOnce({ picked: false, path: '' })
    expect(await api.pickDir()).toBeNull()
    execute.mockResolvedValueOnce({ picked: true, path: '/tmp/out' })
    expect(await api.pickDir()).toBe('/tmp/out')
    w.unmount()
  })

  it('run 以 outputDir 调命令并在结束后重拉计划', async () => {
    execute.mockImplementation(async (cmd) => {
      if (cmd === COMMANDS.AGENT_RUN_BACKUP) {
        return { ok: true, path: '/tmp/out/a.tar.gz', bytes: 1024, agents: ['pi'], itemCount: 3 }
      }
      if (cmd === COMMANDS.AGENT_GET_BACKUP_PLAN) return { plan: plan() }
      return null
    })
    const { api, w } = mountComposable()
    const result = await api.run('/tmp/out')
    expect(result.path).toBe('/tmp/out/a.tar.gz')
    expect(execute).toHaveBeenCalledWith(COMMANDS.AGENT_RUN_BACKUP, { outputDir: '/tmp/out' })
    expect(execute.mock.calls.filter((c) => c[0] === COMMANDS.AGENT_GET_BACKUP_PLAN)).toHaveLength(1)
    expect(api.running.value).toBe(false)
    w.unmount()
  })

  it('run 失败时上抛且复位 running', async () => {
    execute.mockRejectedValueOnce(new Error('boom'))
    const { api, w } = mountComposable()
    await expect(api.run('/tmp/out')).rejects.toThrow('boom')
    expect(api.running.value).toBe(false)
    w.unmount()
  })

  it('load 失败时上抛并清空计划', async () => {
    execute.mockRejectedValueOnce(new Error('boom'))
    const { api, w } = mountComposable()
    await expect(api.load()).rejects.toThrow('boom')
    expect(api.plan.value).toBeNull()
    expect(api.loading.value).toBe(false)
    w.unmount()
  })
})