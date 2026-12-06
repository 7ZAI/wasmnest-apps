/**
 * 变更感知（stat 轮询）的行为契约
 *
 * 只断言外部可观察行为：什么时候发命令、入参是什么、什么算「变化」、不可见时是否
 * 停止、切项目是否清基线。不读内部快照结构。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import {
  FILE_STAT_POLL_MS,
  useProjectFileWatch,
  type FileStatEntry,
  type ProjectFileWatch,
} from '@/composables/useProjectFileWatch'

type Handler = (args: any) => unknown

const execute = vi.fn()
let routes: Record<string, Handler>
/** 当前磁盘上的元数据（测试改它来模拟 agent 写入） */
let files: FileStatEntry[]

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

function entry(path: string, size: number | null): FileStatEntry {
  return { path, size, mtimeMs: null, isFile: size !== null }
}

function setFiles(next: FileStatEntry[]): void {
  files = next
}

const statCalls = () => execute.mock.calls.filter((call) => call[0] === COMMANDS.PROJECT_FILE_STAT)

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  files = [entry('a.ts', 10), entry('src', 128)]
  routes = {
    [COMMANDS.PROJECT_FILE_STAT]: (args: any) => ({
      entries: files.filter((file) => args.paths.includes(file.path)),
    }),
  }
  execute.mockImplementation(async (id: string, args: any) => {
    const handler = routes[id]
    if (!handler) throw new Error(`unexpected command: ${id}`)
    return handler(args)
  })
})

afterEach(() => {
  vi.useRealTimers()
})

function setup(visible = ref(true), projectId = ref('p-1')) {
  const scope = effectScope()
  let api!: ProjectFileWatch
  scope.run(() => {
    api = useProjectFileWatch(makeContext(), projectId, visible)
  })
  const changed: string[][] = []
  const polls: number[] = []
  api.onStatChange((paths) => changed.push(paths))
  api.onPoll(() => polls.push(1))
  api.registerSource(() => ['a.ts'])
  api.registerSource(() => ['src', 'a.ts'])
  return { api, scope, changed, polls, visible, projectId }
}

describe('轮询时机', () => {
  it('可见时按固定间隔批量取元数据，重复路径只出现一次', async () => {
    const { api, scope } = setup()
    await api.refreshNow()
    const args = statCalls()[0][1] as { projectId: string; paths: string[] }
    expect(args.projectId).toBe('p-1')
    expect([...args.paths].sort()).toEqual(['a.ts', 'src'])

    const before = statCalls().length
    await vi.advanceTimersByTimeAsync(FILE_STAT_POLL_MS)
    expect(statCalls().length).toBe(before + 1)
    scope.stop()
  })

  it('文件页不可见时停止轮询', async () => {
    const { scope, visible } = setup()
    await vi.advanceTimersByTimeAsync(FILE_STAT_POLL_MS)
    expect(statCalls().length).toBeGreaterThan(0)

    visible.value = false
    await nextTick()
    const before = statCalls().length
    await vi.advanceTimersByTimeAsync(FILE_STAT_POLL_MS * 3)
    expect(statCalls().length).toBe(before)
    scope.stop()
  })

  it('项目切换后不再带上一个项目的基线', async () => {
    const { api, scope, changed, projectId } = setup()
    await api.refreshNow()
    projectId.value = 'p-2'
    await nextTick()
    await api.refreshNow()
    expect(changed).toEqual([])
    scope.stop()
  })
})

describe('变化判定', () => {
  it('首轮只建基线不上报，之后 size 变化才上报该路径', async () => {
    const { api, scope, changed } = setup()
    await api.refreshNow()
    expect(changed).toEqual([])

    setFiles([entry('a.ts', 10), entry('src', 128)])
    await api.refreshNow()
    expect(changed).toEqual([])

    setFiles([entry('a.ts', 12), entry('src', 128)])
    await api.refreshNow()
    expect(changed).toEqual([['a.ts']])
    scope.stop()
  })

  it('文件消失（size 为 null）也算变化，供界面显性提示', async () => {
    const { api, scope, changed } = setup()
    await api.refreshNow()
    setFiles([entry('a.ts', null), entry('src', 128)])
    await api.refreshNow()
    expect(changed).toEqual([['a.ts']])
    scope.stop()
  })

  it('全量失效后下一轮把关注路径都当变化上报', async () => {
    const { api, scope, changed } = setup()
    await api.refreshNow()
    await api.refreshNow()
    expect(changed).toEqual([])

    api.invalidateAll()
    await vi.advanceTimersByTimeAsync(0)
    await nextTick()
    expect(changed.length).toBeGreaterThan(0)
    expect(changed.at(-1)?.slice().sort()).toEqual(['a.ts', 'src'])
    scope.stop()
  })

  it('轮询失败不抛错也不清内容，下一次成功继续工作', async () => {
    const { api, scope, changed, polls } = setup()
    routes[COMMANDS.PROJECT_FILE_STAT] = () => {
      throw new Error('stat unavailable')
    }
    await expect(api.refreshNow()).resolves.toBe(false)
    expect(polls).toEqual([])

    routes[COMMANDS.PROJECT_FILE_STAT] = (args: any) => ({
      entries: files.filter((file) => args.paths.includes(file.path)),
    })
    // 恢复后的第一轮同样是建基线：不上报变化，也不做内容比对
    await api.refreshNow()
    expect(polls).toEqual([])
    expect(changed).toEqual([])

    await api.refreshNow()
    expect(polls).toEqual([1])
    scope.stop()
  })
})
