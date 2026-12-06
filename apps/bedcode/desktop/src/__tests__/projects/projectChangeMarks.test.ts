/**
 * 改动标记的数据层契约（project.git-status）
 *
 * 四种状态必须能区分：有改动 / 无改动 / 非 git / 读取失败。最后一种最容易被写成
 * 「没有改动」，那等于把「读不到」伪装成「事实是干净的」。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { useProjectChanges, type ProjectChanges } from '@/composables/useProjectChanges'
import { hasChangedUnder, isPathChanged, parentDirOf } from '@/utils/projects/changeMarks'

type Handler = (args: any) => unknown

const execute = vi.fn()
let routes: Record<string, Handler>

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    session: {},
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function setup(projectId = 'p-1', active = ref(true)) {
  const scope = effectScope()
  const id = ref(projectId)
  let api!: ProjectChanges
  scope.run(() => {
    api = useProjectChanges(makeContext(), id, active)
  })
  return { api, scope, id }
}

function gitStatusCalls(): number {
  return execute.mock.calls.filter((call) => call[0] === COMMANDS.PROJECT_GIT_STATUS).length
}

beforeEach(() => {
  vi.clearAllMocks()
  routes = {
    [COMMANDS.PROJECT_GIT_STATUS]: () => ({ isGitRepo: true, changedPaths: ['a.ts', 'src/b.ts'] }),
  }
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
})

describe('改动集合', () => {
  it('有改动：路径集合来自命令回执，可用', async () => {
    const { api, scope } = setup()
    await nextTick()
    await api.refresh()
    expect([...api.changedPaths.value].sort()).toEqual(['a.ts', 'src/b.ts'])
    expect(api.unavailable.value).toBe(null)

    const args = execute.mock.calls.filter((call) => call[0] === COMMANDS.PROJECT_GIT_STATUS)[0][1]
    expect(args).toEqual({ projectId: 'p-1' })
    scope.stop()
  })

  it('无改动：空集合与可用并存，不给任何标记', async () => {
    routes[COMMANDS.PROJECT_GIT_STATUS] = () => ({ isGitRepo: true, changedPaths: [] })
    const { api, scope } = setup()
    await api.refresh()
    expect(api.changedPaths.value.size).toBe(0)
    expect(api.unavailable.value).toBe(null)
    scope.stop()
  })

  it('非 git 项目：显性不可用，不冒充「没有改动」', async () => {
    routes[COMMANDS.PROJECT_GIT_STATUS] = () => ({ isGitRepo: false, changedPaths: [] })
    const { api, scope } = setup()
    await api.refresh()
    expect(api.isGitRepo.value).toBe(false)
    expect(api.unavailable.value).toBe('not-repo')
    scope.stop()
  })

  it('读取失败：保留错误态而不是清成空集合', async () => {
    routes[COMMANDS.PROJECT_GIT_STATUS] = () => {
      throw new Error('git failed')
    }
    const { api, scope } = setup()
    await api.refresh()
    expect(api.unavailable.value).toBe('failed')
    expect(api.isGitRepo.value).toBe(null)
    scope.stop()
  })

  it('切项目清掉上一份改动集合', async () => {
    const { api, scope, id } = setup()
    await api.refresh()
    expect(api.changedPaths.value.size).toBe(2)

    routes[COMMANDS.PROJECT_GIT_STATUS] = () => ({ isGitRepo: false, changedPaths: [] })
    id.value = 'p-2'
    await nextTick()
    await api.refresh()
    expect(api.changedPaths.value.size).toBe(0)
    expect(api.unavailable.value).toBe('not-repo')
    scope.stop()
  })

  it('文件页不可见时不请求 git status，可见后才取数', async () => {
    const active = ref(false)
    const { api, scope } = setup('p-1', active)
    await nextTick()
    expect(gitStatusCalls()).toBe(0)

    api.refreshSoon(0)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(gitStatusCalls()).toBe(0)

    active.value = true
    await nextTick()
    expect(gitStatusCalls()).toBe(1)
    scope.stop()
  })
})

describe('标记判定（纯函数）', () => {
  const changed = new Set(['src/main.ts', 'README.md', 'src/deep/x.ts'])

  it('文件看自身，目录看其下，无改动不给标记', () => {
    expect(isPathChanged('src/main.ts', changed)).toBe(true)
    expect(isPathChanged('src/other.ts', changed)).toBe(false)
    expect(isPathChanged('', changed)).toBe(false)
    expect(hasChangedUnder('src', changed)).toBe(true)
    expect(hasChangedUnder('src/deep', changed)).toBe(true)
    expect(hasChangedUnder('docs', changed)).toBe(false)
    expect(hasChangedUnder('', changed)).toBe(true)
    expect(hasChangedUnder('', new Set())).toBe(false)
  })

  it('前缀按路径段比较：src 不匹配 srcX 的改动', () => {
    expect(hasChangedUnder('src', new Set(['srcX/a.ts']))).toBe(false)
  })

  it('父目录计算用于「消失后重取哪一层」', () => {
    expect(parentDirOf('src/main.ts')).toBe('src')
    expect(parentDirOf('src/deep/x.ts')).toBe('src/deep')
    expect(parentDirOf('README.md')).toBe('')
  })
})
