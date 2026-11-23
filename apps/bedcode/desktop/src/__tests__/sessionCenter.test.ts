/**
 * SessionCenterView 行为契约（票 13，插件前端）
 *
 * 契约来源：宿主 `SessionsConfigView.vue`（搬走前的行为基线）+ spec D2/D3。
 * 断言的是**外部可见行为**——发往宿主/插件后端的调用（命令名 + 入参）、
 * 渲染出的可见列表与文案 key；不测内部实现、不测 mock 自身。
 *
 * 演示数据取 `devMock.session`（插件工程持有），保证测试数据与 dev-shell
 * 演示数据同源。
 *
 * 契约清单：
 * - C1 加载：配置经 `session.config.list`、会话经 `session.list`（都是插件自有
 *   命令通道；票 08 起宿主 `context.session.list()` 已退役），
 *   会话按 configId 归入对应配置卡片
 * - C2 启动：先预测宿主终端网格再 `session.create`（cols/rows 随预测值传递）
 * - C3 查看终端：运行中会话触发 `context.session.openTerminal`；已停止会话
 *   不渲染会话卡片（用户裁决 2026-10-21：停止的会话不需要历史，卡片不显示）
 * - C4 停止：确认后 `session.close` + 关闭终端窗口
 * - C5 删除运行中会话：先 `session.close` 再 `session.action.remove`（顺序）
 * - C6 重启：`session.action.restart`
 * - C7 编辑保存：`session.config.upsert` 收到既有 id 与逐字段同形的草稿；
 *   成功后把本次取值写入插件存储作为下次新建默认值
 * - C8 Tab 切换：「运行中的会话」只列非 stopped / error 会话
 * - C13 计数口径：错误态对象与 idle / stopping 过渡态不计入「运行中的会话」
 *   （回归 2026-11-06 桌面端虚报三十余个运行中会话）
 */

import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import SessionCenterView from '../components/SessionCenterView.vue'
import devMock from '../devMock'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}))

vi.mock('@tauri-apps/plugin-os', () => ({ platform: () => 'linux' }))

const seed = devMock.session

/** 命令面路由：按命令 id 返演示数据，并记录调用（断言入参） */
async function defaultExecute(command: string, args?: unknown) {
  switch (command) {
    case COMMANDS.SESSION_CONFIG_LIST:
      return seed.configs
    // 票 08：会话列表改走插件自有命令通道（宿主 context.session.list 已退役）
    case COMMANDS.SESSION_LIST:
      return { sessions: seed.sessions }
    case COMMANDS.SESSION_CONFIG_UPSERT:
      return args
    case COMMANDS.SESSION_CONFIG_DELETE:
      return { removed: true }
    case COMMANDS.SESSION_CREATE:
      return { sessionId: 'mock-session-new' }
    case COMMANDS.SESSION_CLOSE:
      return { sessionId: (args as { sessionId: string }).sessionId, stopped: true }
    case COMMANDS.SESSION_ACTION_REMOVE:
      return { sessionId: (args as { sessionId: string }).sessionId, removed: true }
    case COMMANDS.SESSION_ACTION_RESTART:
      return { sessionId: (args as { sessionId: string }).sessionId }
    case COMMANDS.SESSION_ENVIRONMENT_WSL_DISTROS:
      return { distros: seed.wslDistros }
    default:
      throw new Error(`unexpected command: ${command}`)
  }
}

const execute = vi.fn(defaultExecute)

const openTerminal = vi.fn(async () => true)
const closeTerminal = vi.fn(async () => {})
const isTerminalOpen = vi.fn(() => false)
const predictTerminalSize = vi.fn(async () => ({ cols: 120, rows: 32 }))

const storageGet = vi.fn(async () => seed.formDefaults)
const storageSet = vi.fn(async () => {})

/** 事件订阅桩（票 05 起 SessionCenterView 订阅 session:created/stopped/removed
 *  自动刷新列表——mock 缺 events 会让订阅调用抛未处理拒绝，vitest 记 10 个 error） */
const eventHandlers: Record<string, Array<(payload: unknown) => void>> = {}
const eventDispose = vi.fn()

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    // i18n 桩直返 key；getI18n 返回注册表桩（完整 key → 短 key，模拟
    // registerMessages 扁平命中）供 resolvePluginErrorText 解析（ADR 0030）
    i18n: {
      t: (key: string) => key,
      getI18n: () => ({
        global: {
          t: (key: string) =>
            key.startsWith('com.wasmnest.bedcode.')
              ? key.slice('com.wasmnest.bedcode.'.length)
              : key,
        },
      }),
    },
    commands: { execute },
    session: { openTerminal, closeTerminal, isTerminalOpen, predictTerminalSize },
    storage: { get: storageGet, set: storageSet },
    events: {
      on: (event: string, handler: (payload: unknown) => void) => {
        eventHandlers[event] = eventHandlers[event] ?? []
        eventHandlers[event].push(handler)
        return { dispose: eventDispose }
      },
      emit: vi.fn(),
    },
  } as unknown as PluginContext
}

function mountView() {
  return mount(SessionCenterView, {
    global: {
      provide: { pluginContext: makeContext() },
      // 弹窗与遮罩走 <Teleport to="body">：stub 掉 teleport 使内容留在组件树内，
      // 断言可直接遍历（否则要查 document.body，且多次挂载会互相污染）
      stubs: { teleport: true },
    },
  })
}

/** 按文案 key 找按钮（i18n 桩直返 key） */
function findButton(wrapper: ReturnType<typeof mountView>, text: string) {
  return wrapper.findAll('button').find((b) => b.text() === text)
}

function commandsTo(id: string) {
  return execute.mock.calls.filter((c) => c[0] === id)
}

describe('SessionCenterView（会话中心页面）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // clearAllMocks 只清调用记录、不清 mockImplementation：逐用例复位命令面路由，
    // 避免失败注入类用例（C9/C10）污染后续用例（独立、确定性）
    execute.mockImplementation(defaultExecute)
    storageGet.mockResolvedValue(seed.formDefaults)
    isTerminalOpen.mockReturnValue(false)
    openTerminal.mockResolvedValue(true)
  })

  it('C1 加载：配置与会话都经插件命令通道取得并按 configId 归组', async () => {
    const wrapper = mountView()
    await flushPromises()

    expect(commandsTo(COMMANDS.SESSION_CONFIG_LIST)).toHaveLength(1)
    // 票 08：会话列表也走命令通道（宿主 context.session.list 已退役）
    expect(commandsTo(COMMANDS.SESSION_LIST)).toHaveLength(1)

    const text = wrapper.text()
    // 两张配置卡片：名称 + 环境徽标 + 命令
    expect(text).toContain('claude-dev')
    expect(text).toContain('linux')
    // 归属：config-1 下的两个会话名都出现（含 waitingInput 的 (1)）
    expect(text).toContain('claude-dev(1)')
    expect(text).toContain('Ubuntu 工具链')
    // 分组标题带计数
    expect(text).toContain('session.section.configs')
  })

  it('C2 启动：先预测宿主终端网格，再以该尺寸创建并启动会话', async () => {
    const wrapper = mountView()
    await flushPromises()

    const startBtn = findButton(wrapper, 'session.button.start')!
    await startBtn.trigger('click')
    await flushPromises()

    expect(predictTerminalSize).toHaveBeenCalledTimes(1)
    const [command, args] = commandsTo(COMMANDS.SESSION_CREATE)[0] as [string, Record<string, unknown>]
    expect(command).toBe(COMMANDS.SESSION_CREATE)
    expect(args).toMatchObject({
      configId: seed.configs[0].id,
      cols: 120,
      rows: 32,
      start: true,
    })
  })

  it('C3 查看终端：运行中会话触发宿主开窗；已停止会话不渲染（卡片不显示）', async () => {
    const wrapper = mountView()
    await flushPromises()

    // 运行中会话行（卡片内第一个会话名）
    const runningRow = wrapper
      .findAll('[title="session.terminal.view"]')
      .find((el) => el.text().includes('claude-dev'))
    expect(runningRow).toBeTruthy()
    await runningRow!.trigger('click')
    await flushPromises()
    expect(openTerminal).toHaveBeenCalledWith({ id: 'mock-session-1', name: 'claude-dev' })

    // 已停止会话（mock-session-3，第二张配置卡下的行）：用户裁决——停止的会话
    // 不需要历史，会话卡片不显示（配置 Tab 下不渲染 stopped 行，点不到）
    openTerminal.mockClear()
    const stoppedRow = wrapper
      .findAll('[title="session.terminal.view"]')
      .find((el) => el.text().includes('Ubuntu 工具链'))
    expect(stoppedRow, '已停止会话不渲染会话卡片').toBeUndefined()
    // 配置卡片本身仍在（stopped 的是会话行，不是配置卡）
    expect(wrapper.text()).toContain('Ubuntu 工具链')
    expect(openTerminal).not.toHaveBeenCalled()
  })

  it('C4 停止：确认后经 session.close 停止并关闭其终端窗口', async () => {
    const wrapper = mountView()
    await flushPromises()

    const stopBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'session.button.stop')
    await stopBtn!.trigger('click')
    await flushPromises()

    // 确认弹窗内的「停止」按钮
    const confirm = wrapper
      .findAll('button')
      .filter((b) => b.text() === 'session.button.stop')
      .find((b) => b.element.closest('.fixed') !== null)
    expect(confirm, '停止确认弹窗必须出现').toBeTruthy()
    await confirm!.trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.SESSION_CLOSE)[0][1]).toEqual({ sessionId: 'mock-session-1' })
    expect(closeTerminal).toHaveBeenCalledWith('mock-session-1')
  })

  it('C5 删除运行中会话：先停止（保留记录）再移除记录，并关闭终端窗口', async () => {
    const wrapper = mountView()
    await flushPromises()

    const delBtn = wrapper
      .findAll('button')
      .filter((b) => b.attributes('title') === 'session.button.delete')
      .find((b) => b.element.closest('.fixed') === null)
    await delBtn!.trigger('click')
    await flushPromises()

    const confirm = findButton(wrapper, 'session.confirm.stopAndDelete')
    expect(confirm, '删除确认弹窗必须出现').toBeTruthy()
    await confirm!.trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.SESSION_CLOSE)[0][1]).toEqual({ sessionId: 'mock-session-1' })
    expect(commandsTo(COMMANDS.SESSION_ACTION_REMOVE)[0][1]).toEqual({ sessionId: 'mock-session-1' })
    expect(closeTerminal).toHaveBeenCalledWith('mock-session-1')
  })

  it('C6 重启：经 session.action.restart 以会话 id 重启', async () => {
    const wrapper = mountView()
    await flushPromises()

    const restartBtn = wrapper
      .findAll('button')
      .find((b) => b.attributes('title') === 'session.terminal.restart')
    await restartBtn!.trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.SESSION_ACTION_RESTART)[0][1]).toEqual({ sessionId: 'mock-session-1' })
  })

  it('C7 编辑保存：upsert 收到既有 id 与逐字段同形草稿，并把取值存为下次新建默认值', async () => {
    const wrapper = mountView()
    await flushPromises()

    const editBtn = findButton(wrapper, 'session.button.edit')!
    await editBtn.trigger('click')
    await flushPromises()

    const saveBtn = findButton(wrapper, 'session.button.save')
    expect(saveBtn, '编辑态弹窗底部按钮为「保存」').toBeTruthy()
    await saveBtn!.trigger('click')
    await flushPromises()

    const [command, draft] = commandsTo(COMMANDS.SESSION_CONFIG_UPSERT)[0] as [string, Record<string, unknown>]
    expect(command).toBe(COMMANDS.SESSION_CONFIG_UPSERT)
    expect(draft).toEqual({
      id: 'mock-config-1',
      name: 'claude-dev',
      environment: 'linux',
      wslDistro: undefined,
      workingDir: '/home/dev/project',
      command: 'claude',
      autoStart: false,
    })
    expect(storageSet).toHaveBeenCalledWith(
      'session.formDefaults',
      expect.objectContaining({ environment: 'linux', workingDir: '/home/dev/project', command: 'claude' }),
    )
    // 保存后关闭弹窗（不重复提交）
    expect(findButton(wrapper, 'session.button.save')).toBeUndefined()
  })

  it('C11 新建校验：名称为空时不发 upsert，并在字段下显示必填提示', async () => {
    const wrapper = mountView()
    await flushPromises()

    const newBtn = findButton(wrapper, 'session.form.title.new')!
    await newBtn.trigger('click')
    await flushPromises()

    const createBtn = findButton(wrapper, 'session.button.create')
    expect(createBtn, '新建态弹窗底部按钮为「创建」').toBeTruthy()
    await createBtn!.trigger('click')
    await flushPromises()

    // 前端拦截：空名称不再发往插件（避免 host.internal 通用错误）
    expect(commandsTo(COMMANDS.SESSION_CONFIG_UPSERT)).toHaveLength(0)
    expect(wrapper.text()).toContain('session.form.nameRequired')
    // 弹窗保持打开，用户可继续填写
    expect(findButton(wrapper, 'session.button.create')).toBeTruthy()
  })

  it('C12 新建保存：名称进入 upsert 草稿，成功后关闭弹窗并记住默认值', async () => {
    const wrapper = mountView()
    await flushPromises()

    await findButton(wrapper, 'session.form.title.new')!.trigger('click')
    await flushPromises()

    const nameInput = wrapper.find('input[placeholder="session.form.namePlaceholder"]')
    expect(nameInput.exists()).toBe(true)
    await nameInput.setValue('new-config')

    await findButton(wrapper, 'session.button.create')!.trigger('click')
    await flushPromises()

    const [command, draft] = commandsTo(COMMANDS.SESSION_CONFIG_UPSERT)[0] as [
      string,
      Record<string, unknown>,
    ]
    expect(command).toBe(COMMANDS.SESSION_CONFIG_UPSERT)
    expect(draft).toEqual({
      id: undefined,
      name: 'new-config',
      environment: 'linux',
      wslDistro: undefined,
      workingDir: '/home/dev/project',
      command: 'claude',
      autoStart: false,
    })
    expect(storageSet).toHaveBeenCalledWith(
      'session.formDefaults',
      expect.objectContaining({ environment: 'linux', workingDir: '/home/dev/project', command: 'claude' }),
    )
    expect(findButton(wrapper, 'session.button.create')).toBeUndefined()
  })

  it('C8 Tab 切换：「运行中的会话」只列非 stopped 会话', async () => {
    const wrapper = mountView()
    await flushPromises()

    await findButton(wrapper, 'session.tab.running (2)')!.trigger('click')
    await flushPromises()

    const text = wrapper.text()
    expect(text).toContain('claude-dev')
    // stopped 会话（mock-session-3）不入运行中汇总
    expect(text).not.toContain('Ubuntu 工具链')
  })

  it('C13 计数口径：错误态对象与 idle / stopping 过渡态都不算「运行中」', async () => {
    // 真机数据形状：`session.list` 的错误态是宿主 wire 形态的对象，不是字符串
    // `'error'`。旧实现直接比对字符串 → `status !== 'error'` 恒真，每条历史错误
    // 会话都被算成运行中（桌面端因此虚报出三十余个）。
    const history = [
      ...seed.sessions,
      {
        id: 'mock-session-err',
        configId: 'mock-config-1',
        name: 'interrupted-run',
        status: { error: 'host process restarted; run interrupted' },
      },
      {
        id: 'mock-session-idle',
        configId: 'mock-config-1',
        name: 'idle-run',
        status: 'idle',
      },
      {
        id: 'mock-session-stopping',
        configId: 'mock-config-1',
        name: 'stopping-run',
        status: 'stopping',
      },
    ]
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.SESSION_CONFIG_LIST) return seed.configs
      if (command === COMMANDS.SESSION_LIST) return { sessions: history }
      return null
    })

    const wrapper = mountView()
    await flushPromises()

    // running + waitingInput = 2；错误态 / idle / stopping / stopped 都不计
    expect(findButton(wrapper, 'session.tab.running (2)')).toBeTruthy()
    await findButton(wrapper, 'session.tab.running (2)')!.trigger('click')
    await flushPromises()

    // Tab2 汇总标题同样带计数（与 Tab 标签同源）
    const text = wrapper.text()
    expect(text).toContain('session.section.running')
    expect(text).not.toContain('interrupted-run')
    expect(text).not.toContain('idle-run')
    expect(text).not.toContain('stopping-run')
  })

  it('C14 错误态归一：对象形态的会话仍是可删除的诊断记录（不因归一而丢失）', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.SESSION_CONFIG_LIST) return seed.configs
      if (command === COMMANDS.SESSION_LIST) {
        return {
          sessions: [
            {
              id: 'mock-session-err',
              configId: 'mock-config-1',
              name: 'interrupted-run',
              status: { error: 'pty closed' },
            },
          ],
        }
      }
      if (command === COMMANDS.SESSION_ACTION_REMOVE) return { removed: true }
      if (command === COMMANDS.SESSION_CLOSE) return { stopped: true }
      return args
    })

    const wrapper = mountView()
    await flushPromises()

    // 配置 Tab 里仍能看到它（错误会话要保留诊断与删除路径）
    const text = wrapper.text()
    expect(text).toContain('interrupted-run')
    // 归一后 status 是字符串 'error'，删除走「直接删」（不先发 session.close）
    const delBtn = wrapper
      .findAll('button')
      .filter((b) => b.attributes('title') === 'session.button.delete')
      .find((b) => b.element.closest('.fixed') === null)
    await delBtn!.trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.SESSION_CLOSE)).toHaveLength(0)
    expect(commandsTo(COMMANDS.SESSION_ACTION_REMOVE)[0][1]).toEqual({ sessionId: 'mock-session-err' })
  })

  it('C9 启动失败：以错误文案提示且撤下操作遮罩（不静默、不卡在遮罩）', async () => {
    const wrapper = mountView()
    await flushPromises()

    execute.mockImplementationOnce(async (command: string) => {
      if (command === COMMANDS.SESSION_CREATE) throw new Error('spawn failed')
      return null
    })
    const { toast } = await import('vue-sonner')

    await findButton(wrapper, 'session.button.start')!.trigger('click')
    await flushPromises()

    expect(toast.error).toHaveBeenCalledWith('session.error.startFailed')
    expect(toast.success).not.toHaveBeenCalled()
    // 遮罩必须撤下（否则页面永久不可交互）
    expect(wrapper.find('[class*="bg-black/50"]').exists()).toBe(false)
    expect(closeTerminal).not.toHaveBeenCalled()
  })

  it('C10 删除失败：不再继续移除记录，并以错误文案提示', async () => {
    const wrapper = mountView()
    await flushPromises()

    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.SESSION_CLOSE) throw new Error('close failed')
      if (command === COMMANDS.SESSION_CONFIG_LIST) return seed.configs
      return null
    })
    const { toast } = await import('vue-sonner')

    const delBtn = wrapper
      .findAll('button')
      .filter((b) => b.attributes('title') === 'session.button.delete')
      .find((b) => b.element.closest('.fixed') === null)
    await delBtn!.trigger('click')
    await flushPromises()
    await findButton(wrapper, 'session.confirm.stopAndDelete')!.trigger('click')
    await flushPromises()

    // 停止失败即中止：不得留下「记录已删、进程仍在」的半成品状态
    expect(commandsTo(COMMANDS.SESSION_ACTION_REMOVE)).toHaveLength(0)
    expect(toast.error).toHaveBeenCalledWith('session.error.deleteFailed')
  })
})
