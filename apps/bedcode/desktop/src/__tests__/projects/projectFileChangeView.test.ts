/**
 * 变更感知与改动标记的界面行为
 *
 * 树与代码区都从工作区注入的两个能力取数（`projectFileWatch` / `projectChanges`）。
 * 这里注入可控的假实现，只断言外部行为：点是否出现、非 git 是否显性提示、
 * 元数据变化是否让正文更新、文件消失是否显性提示、同长度改写是否能被发现。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTree from '@/components/projects/ProjectFileTree.vue'
import ProjectFileTabPane from '@/components/projects/ProjectFileTabPane.vue'
import { PROJECT_CHANGES_KEY, type ProjectChangeStatus } from '@/composables/useProjectChanges'
import {
  PROJECT_FILE_WATCH_KEY,
  type FileStatEntry,
  type ProjectFileWatch,
} from '@/composables/useProjectFileWatch'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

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

function fakeChanges(
  paths: string[],
  unavailable: 'not-repo' | 'failed' | null = null,
  statuses: Record<string, ProjectChangeStatus> = {},
) {
  return {
    changedPaths: ref<ReadonlySet<string>>(new Set(paths)),
    changedStatuses: ref<ReadonlyMap<string, ProjectChangeStatus>>(
      new Map(Object.entries(statuses)),
    ),
    isGitRepo: ref<boolean | null>(unavailable === 'not-repo' ? false : true),
    unavailable: ref(unavailable),
    refresh: vi.fn(async () => {}),
    refreshSoon: vi.fn(),
  }
}

function fakeWatch() {
  const changeListeners = new Set<
    (changed: string[], entries: ReadonlyMap<string, FileStatEntry>) => void
  >()
  const pollListeners = new Set<(entries: ReadonlyMap<string, FileStatEntry>) => void>()
  const sources = new Set<() => string[]>()
  const api: ProjectFileWatch = {
    registerSource(source) {
      sources.add(source)
      return () => sources.delete(source)
    },
    onStatChange(listener) {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    },
    onPoll(listener) {
      pollListeners.add(listener)
      return () => pollListeners.delete(listener)
    },
    invalidateAll: vi.fn(),
    refreshNow: vi.fn(async () => true),
  }
  return {
    api,
    watched: () => [...sources].flatMap((source) => source()),
    emitChange(changed: string[], entries: FileStatEntry[]) {
      const map = new Map(entries.map((entry) => [entry.path, entry]))
      for (const listener of changeListeners) listener(changed, map)
    },
    emitPoll(entries: FileStatEntry[]) {
      const map = new Map(entries.map((entry) => [entry.path, entry]))
      for (const listener of pollListeners) listener(map)
    },
  }
}

function entry(path: string, size: number | null): FileStatEntry {
  return { path, size, mtimeMs: null, isFile: size !== null }
}

beforeEach(() => {
  vi.clearAllMocks()
  routes = {
    [COMMANDS.PROJECT_FILE_TREE]: () => ({
      children: [
        { name: 'src', nodeType: 'folder', path: 'src' },
        { name: 'README.md', nodeType: 'file', path: 'README.md' },
        { name: 'dirty.ts', nodeType: 'file', path: 'dirty.ts' },
      ],
    }),
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => ({
      content: `// ${args.filePath}`,
      fileName: args.filePath,
    }),
  }
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
})

function mountTree(changes: ReturnType<typeof fakeChanges>) {
  return mount(ProjectFileTree, {
    props: { projectId: 'p-1', workingDir: '/srv/app', active: true },
    global: {
      provide: { pluginContext: makeContext(), [PROJECT_CHANGES_KEY]: changes },
    },
  }) as VueWrapper
}

function mountPane(watch: ReturnType<typeof fakeWatch>) {
  return mount(ProjectFileTabPane, {
    props: { projectId: 'p-1', path: 'a.ts', active: true },
    global: {
      provide: { pluginContext: makeContext(), [PROJECT_FILE_WATCH_KEY]: watch.api },
    },
  }) as VueWrapper
}

describe('文件树改动标记', () => {
  it('改动文件按 Git 状态显示字母色块，目录显示改动文件数，干净文件没有', async () => {
    const changes = fakeChanges(['dirty.ts', 'src/a.ts'], null, {
      'dirty.ts': 'modified',
      'src/a.ts': 'untracked',
    })
    const wrapper = mountTree(changes)
    await flushPromises()

    const rows = wrapper.findAll('[data-testid="file-tree-item"]')
    const badgeOf = (path: string) => {
      const row = rows.find((item) => item.attributes('data-path') === path)
      const badge = row?.find('[data-testid="file-tree-changed"]')
      return badge?.exists() ? badge : undefined
    }

    expect(badgeOf('dirty.ts')?.text()).toBe('M')
    expect(badgeOf('dirty.ts')?.attributes('data-status')).toBe('modified')
    expect(badgeOf('src')?.text()).toBe('1')
    expect(badgeOf('src')?.attributes('data-status')).toBe('untracked')
    expect(badgeOf('README.md')).toBeUndefined()
  })

  it('目录汇总取最需要处理的状态：冲突优先于修改', async () => {
    const changes = fakeChanges(['src/a.ts', 'src/b.ts'], null, {
      'src/a.ts': 'modified',
      'src/b.ts': 'conflicted',
    })
    const wrapper = mountTree(changes)
    await flushPromises()

    const folder = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((row) => row.attributes('data-path') === 'src')!
    const badge = folder.get('[data-testid="file-tree-changed"]')
    expect(badge.text()).toBe('2')
    expect(badge.attributes('data-status')).toBe('conflicted')
  })

  it('非 git 项目显性提示「改动标记不可用」，不是「没有改动」', async () => {
    const wrapper = mountTree(fakeChanges([], 'not-repo'))
    await flushPromises()
    const note = wrapper.find('[data-testid="files-changes-unavailable"]')
    expect(note.exists()).toBe(true)
    expect(note.text()).toBe('project.files.changesUnavailable')
    expect(wrapper.findAll('[data-testid="file-tree-changed"]').length).toBe(0)
  })

  it('读取失败同样显性，不伪装成干净工作区', async () => {
    const wrapper = mountTree(fakeChanges([], 'failed'))
    await flushPromises()
    expect(wrapper.find('[data-testid="files-changes-unavailable"]').text()).toBe(
      'project.files.changesFailed',
    )
  })

  it('把已展开目录与其直接子项登记进轮询关注路径', async () => {
    const watch = fakeWatch()
    const wrapper = mount(ProjectFileTree, {
      props: { projectId: 'p-1', workingDir: '/srv/app', active: true },
      global: {
        provide: {
          pluginContext: makeContext(),
          [PROJECT_CHANGES_KEY]: fakeChanges([]),
          [PROJECT_FILE_WATCH_KEY]: watch.api,
        },
      },
    }) as VueWrapper
    await flushPromises()

    const folder = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((row) => row.attributes('data-path') === 'src')!
    await folder.trigger('click')
    await flushPromises()

    expect(watch.watched()).toEqual(expect.arrayContaining(['dirty.ts', 'README.md', 'src']))
  })
})

describe('代码区随磁盘更新', () => {
  it('元数据变化触发重读，正文跟着换', async () => {
    const watch = fakeWatch()
    const wrapper = mountPane(watch)
    await flushPromises()
    expect(wrapper.get('[data-testid="project-file-tab-content"]').text()).toContain('// a.ts')

    routes[COMMANDS.PROJECT_FILE_CONTENT] = () => ({ content: 'changed body', fileName: 'a.ts' })
    watch.emitChange(['a.ts'], [entry('a.ts', 12)])
    await flushPromises()

    expect(wrapper.get('[data-testid="project-file-tab-content"]').text()).toContain('changed body')
  })

  it('同长度改写：size 不变时靠内容比对发现，正文仍会更新', async () => {
    const watch = fakeWatch()
    const wrapper = mountPane(watch)
    await flushPromises()

    // 内容与长度都变了但 size 判定不到 → 走活动标签内容比对
    routes[COMMANDS.PROJECT_FILE_CONTENT] = () => ({ content: 'other body', fileName: 'a.ts' })
    watch.emitPoll([entry('a.ts', 12)])
    await flushPromises()

    expect(wrapper.get('[data-testid="project-file-tab-content"]').text()).toContain('other body')
  })

  it('文件被删除：显性提示，不继续显示旧内容', async () => {
    const watch = fakeWatch()
    const wrapper = mountPane(watch)
    await flushPromises()

    watch.emitChange(['a.ts'], [entry('a.ts', null)])
    await flushPromises()

    const error = wrapper.get('[data-testid="project-file-tab-error"]')
    expect(error.text()).toContain('project.fileViewer.deleted')
  })

  it('切回旧标签前已被判定删除的文件，重试按钮重新读盘', async () => {
    const watch = fakeWatch()
    const wrapper = mountPane(watch)
    await flushPromises()
    watch.emitChange(['a.ts'], [entry('a.ts', null)])
    await flushPromises()

    routes[COMMANDS.PROJECT_FILE_CONTENT] = () => ({ content: 'restored', fileName: 'a.ts' })
    await wrapper.get('[data-testid="project-file-tab-retry"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="project-file-tab-content"]').text()).toContain('restored')
  })
})
