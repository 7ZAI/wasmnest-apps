/**
 * BedCode（com.wasmnest.bedcode）桌面端 E2E
 *
 * 跑法（应用仓根）：
 *   node scripts/e2e.mjs --app bedcode
 *
 * 判据纪律见 docs/E2E.md（原 agent-hub 套件随应用并入 bedcode 退役）：
 * - 不依赖机器状态（本机有没有配对设备 / 有没有会话配置）；
 * - 文案断言跨语言；
 * - 等状态不 sleep。
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { browser } from '@wdio/globals'
import {
  attr,
  attrs,
  allowFsAuthPrompts,
  bodyText,
  click,
  clickByData,
  clickContaining,
  clickNth,
  clickWithin,
  count,
  DEFAULT_TIMEOUT,
  exists,
  isDisabled,
  rightClick,
  rightClickByData,
  rightClickInPane,
  text,
  typeInto,
  value,
  visible,
  waitFor,
  waitForAttr,
  waitForContaining,
  waitForCount,
  waitForHostReady,
  waitForTerminalOutput,
  waitForText,
  waitGone,
} from '../harness/driver'
import { expectEqual } from '../harness/expect'
import { goHome, openApp } from '../harness/shell'

/** 应用显示名（= bedcode 的 plugin.json `name`） */
const APP_NAME = 'BedCode'

/**
 * 侧边栏六个目录（= `useSidebarMenu` 的菜单项 id，顺序即视觉顺序）
 *
 * 终端会话面 2026-11-06 停用后已不在菜单里，本表随之移除；首项 = Agent Hub
 * （默认落地页），设备配对下移至设置之前。
 */
const NAV_ITEMS = [
  { id: 'agents', view: 'hub-view' },
  { id: 'projects', view: 'projects-view' },
  { id: 'orchestrations', view: 'orchestration-list' },
  { id: 'tasks', view: 'tasks-view' },
  { id: 'pairing', view: 'pairing-view' },
  { id: 'settings', view: 'settings-view' },
] as const

/**
 * 建项目用的目录：用户目录下的专用目录，用例自己创建。
 *
 * 不用 `/tmp`：项目目录会被注入 `.opencode/` 等 agent 原生扩展文件，共享临时目录
 * 既会污染机器、也可能被宿主 fs 沙箱拦掉（表现为 run.start 卡在插件部署）。
 */
const E2E_PROJECT_DIR = join(homedir(), 'bedcode-e2e-project')
mkdirSync(E2E_PROJECT_DIR, { recursive: true })

/** 文件树锚点文件：内容固定，真实宿主里点开可断言「读到的就是磁盘上的字节」 */
const E2E_PROJECT_FILE = 'bedcode-e2e.txt'
const E2E_PROJECT_FILE_TEXT = 'bedcode e2e file tree'
writeFileSync(join(E2E_PROJECT_DIR, E2E_PROJECT_FILE), `${E2E_PROJECT_FILE_TEXT}\n`)

/** Markdown 锚点文件：默认进渲染预览，可切回源码行视图 */
const E2E_PROJECT_MARKDOWN = 'bedcode-e2e.md'
const E2E_PROJECT_MARKDOWN_TITLE = 'bedcode e2e markdown preview'
const E2E_PROJECT_MARKDOWN_TEXT = [
  `# ${E2E_PROJECT_MARKDOWN_TITLE}`,
  '',
  '- first',
  '- second',
].join('\n')
writeFileSync(
  join(E2E_PROJECT_DIR, E2E_PROJECT_MARKDOWN),
  `${E2E_PROJECT_MARKDOWN_TEXT}\n`,
)

/** 第二个文件：标签 / 分屏 / 符号折叠用例需要可解析的多行源码 */
const E2E_PROJECT_SOURCE = 'bedcode-e2e-source.ts'
const E2E_PROJECT_SOURCE_TEXT = [
  'export class E2ESource {',
  '  first(): number {',
  '    return 1',
  '  }',
  '',
  '  second(): number {',
  '    return 2',
  '  }',
  '}',
].join('\n')
writeFileSync(join(E2E_PROJECT_DIR, E2E_PROJECT_SOURCE), `${E2E_PROJECT_SOURCE_TEXT}\n`)

/**
 * 项目目录做成真实 git 仓库（幂等）：Git 页签用例要在真实宿主里读到提交图，
 * 而不是只验非仓库空态。用 `-c user.*` 传身份，不依赖机器全局 git 配置。
 */
function ensureGitSeed(): void {
  if (existsSync(join(E2E_PROJECT_DIR, '.git'))) {
    try {
      // 已有仓库也可能停在「init 了但没有提交」的中间态（上次中断）
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: E2E_PROJECT_DIR,
        stdio: 'ignore',
      })
      return
    } catch {
      // 无 HEAD：继续补一次 seed commit
    }
  } else {
    execFileSync('git', ['init', '-q'], { cwd: E2E_PROJECT_DIR })
  }
  // 只提交本用例的锚点文件：项目目录可能混有 agent 运行产物，别把无关文件塞进种子仓库
  execFileSync('git', ['add', E2E_PROJECT_FILE, E2E_PROJECT_SOURCE], { cwd: E2E_PROJECT_DIR })
  execFileSync(
    'git',
    [
      '-c',
      'user.name=BedCode E2E',
      '-c',
      'user.email=bedcode-e2e@example.invalid',
      'commit',
      '-qm',
      'e2e seed commit',
    ],
    { cwd: E2E_PROJECT_DIR },
  )
}
ensureGitSeed()

/**
 * 等运行列表到稳态再读数：进工作台（project-workbench 可见）≠ 运行列表已加载，
 * 项目复用历史运行时立刻 count 会读到 0，让「新增一条」断言整体错位。
 */
async function waitForRunsSettled(): Promise<void> {
  await browser.waitUntil(
    async () => (await count('run-item')) > 0 || (await visible('run-empty')),
    {
      timeout: DEFAULT_TIMEOUT,
      interval: 150,
      timeoutMsg: '运行列表未到稳态（无 run-item 也无空态提示）',
    },
  )
}

/**
 * 等项目列表到稳态
 *
 * 列表取数是异步的：`projects-view` 可见只证明壳在，加载帧里既没有卡片也没有空态。
 * 先等二者之一落定，再判断「目标项目在不在」。
 */
async function waitForProjectListSettled(): Promise<void> {
  await browser.waitUntil(
    async () => (await exists('project-card')) || (await exists('projects-empty')),
    {
      timeout: DEFAULT_TIMEOUT,
      interval: 150,
      timeoutMsg: '项目列表未到稳态（既无项目卡也无空态）',
    },
  )
}

/** 目标项目卡是否已在列表中（按工作目录文本定位，不依赖项目名与列表顺序） */
function hasProjectCard(workingDir: string): Promise<boolean> {
  return browser.execute((needle: string) => {
    const cards = Array.from(
      document.querySelectorAll('[data-testid="project-card"]'),
    ) as HTMLElement[]
    return cards.some((card) => {
      if (!(card.textContent || '').includes(needle)) return false
      // KeepAlive 缓存里可能还留着旧列表：只认当前可见的那张卡
      const style = window.getComputedStyle(card)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      return card.getClientRects().length > 0
    })
  }, workingDir)
}

/**
 * 确保 E2E 目标项目存在，结束时停在项目列表
 *
 * 用例之间不共享「上一条用例刚建过项目」的隐含前提：单独跑任一条用例、或用户本机
 * 已有别的项目，都必须成立。创建走与用户相同的表单与授权弹窗，不直接写库。
 */
async function ensureE2EProject(): Promise<void> {
  await click('nav-projects')
  await waitFor('projects-view')
  await waitForProjectListSettled()
  if (await hasProjectCard(E2E_PROJECT_DIR)) return

  await click('projects-create')
  await waitFor('project-form-dir')
  await typeInto('project-form-dir', E2E_PROJECT_DIR)
  await click('project-form-submit')
  await allowFsAuthPrompts()
  await waitFor('project-workbench')
  await click('project-back')
  await waitFor('projects-view')
  await waitForProjectListSettled()
}

describe('BedCode（桌面端 · 宿主内挂载）', () => {
  beforeEach(async () => {
    await waitForHostReady()
    await goHome()
    await openApp(APP_NAME)
    await waitFor('bedcode-root')
    // 壳保活：上一条用例可能停在表单弹窗；统一关掉再开始
    if (await visible('session-config-form')) {
      await click('session-config-cancel')
      await waitGone('session-config-form')
    }
  })

  /** 宿主深链直达（bedcode 的 /server、/history 不进侧栏） */
  async function openRoute(path: string): Promise<void> {
    await browser.execute((p: string) => {
      history.pushState(null, '', p)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
  }

  it('侧边栏渲染六个目录项', async () => {
    for (const item of NAV_ITEMS) {
      expectEqual(await visible(`nav-${item.id}`), true, `侧边栏目录 ${item.id} 可见`)
    }
  })

  it('逐个切换侧边栏目录：目标视图渲染、前一视图退场', async () => {
    let previous: string | null = null
    for (const item of NAV_ITEMS) {
      await click(`nav-${item.id}`)
      await waitFor(item.view)
      expectEqual(await visible(item.view), true, `视图 ${item.view} 可见`)
      expectEqual(await attr(`nav-${item.id}`, 'aria-current'), 'page', `目录 ${item.id} 是当前页`)
      if (previous) {
        // 路由视图走 KeepAlive + 页面过渡：旧视图实例被缓存（仍在 DOM 里），
        // 退场动画结束后才变为不可见——必须等它「不可见」，不能只看「切完了」。
        await waitGone(previous)
        expectEqual(await visible(previous), false, `前一视图 ${previous} 已退场`)
      }
      previous = item.view
    }
  })

  // ==================== 项目容器 ====================

  /**
   * 建项目 → 起两条运行 → 终端有真实字节 → 运行间切换 → 刷新后列表仍在。
   *
   * 幂等性靠后端去重：同目录同执行环境已有项目时 `project.create` 返回既有项目
   * （`created:false`）并同样进工作台，所以重复跑本用例不会堆出一排同名项目。
   *
   * 终端字节的 oracle：xterm 渲染在 WebGL 画布，DOM 读不到文本；走 app 暴露的
   * 只读 buffer 句柄（`window.__bedcodeTerminalText`）：xterm 渲染在画布，DOM 读不到文本。
   */
  it('项目：建项目起运行，终端有真实输出，双运行切换与刷新持久', async () => {
    await click('nav-projects')
    await waitFor('projects-view')

    await click('projects-create')
    await waitFor('project-form-dir')
    await typeInto('project-form-dir', E2E_PROJECT_DIR)
    await click('project-form-submit')
    // 创建项目会一次性申请运行面路径（工作目录 + agent 集成模板）：
    // 隔离根 / 首次路径会弹宿主授权框，先点允许再等工作台跳转
    await allowFsAuthPrompts()

    // 创建成功即跳工作台（重复目录也跳，只是提示不同）
    await waitFor('project-workbench')
    expectEqual(await visible('project-workbench'), true, '项目工作台可见')
    // 主视图偏好按项目持久化：上一轮「查看项目」可能留下工程文件视图，先归一到终端
    if ((await attr('main-view-terminal', 'aria-selected')) !== 'true') {
      await click('main-view-terminal')
      await waitFor('pane-terminal')
    }

    // 同目录项目跨次复用：进工作台时**可能**已有历史运行，终端主面不是本步骤
    // 产生的元素（无运行时主面渲染 workbench-empty）。这里只断言主面结构在位。
    expectEqual(await exists('pane-terminal'), true, '终端主面在位')

    // 折叠状态 / 拼屏模式都是按项目持久化的偏好：用例先归一到「两侧展开 + 单屏」，
    // 不依赖上一轮或人工操作留下的布局（否则第一下点收起反而会把已收起的面板展开）。
    if (await exists('pane-runs-rail')) {
      await click('run-collapse')
      await waitFor('pane-runs')
    }
    if (await exists('pane-inspector-rail')) {
      await click('inspector-collapse')
      await waitFor('pane-inspector')
    }
    if ((await attr('run-tile-toggle', 'aria-pressed')) === 'true') {
      await click('run-tile-toggle')
      await waitGone('run-tile-grid')
    }

    // 工程文件主视图：整个下方切换为「左文件树 + 右代码标签区」。
    // 运行列表与检查器都让位；目录树按项目 workingDir 读目录（project.file-tree），
    // 点文件走 project.file-content 读出真实字节。手输目录的项目首次读树会触发
    // fs 授权，这里同真实用户一样点允许。
    await click('main-view-files')
    await waitFor('project-files-workspace')
    expectEqual(await visible('project-files-workspace'), true, '工程文件视图可见')
    expectEqual(await exists('pane-runs'), false, '工程文件模式让出运行列表')
    expectEqual(await exists('pane-inspector'), false, '工程文件模式让出检查器')
    await allowFsAuthPrompts()
    await waitForCount('file-tree-item', 1)
    expectEqual(
      await clickContaining('file-tree-item', E2E_PROJECT_FILE),
      true,
      '目录树里有锚点文件',
    )
    await waitForText('project-file-tab-content', E2E_PROJECT_FILE_TEXT)
    expectEqual(await text('file-tab'), E2E_PROJECT_FILE, '标签标题 = 文件名')

    // Markdown 标签默认进渲染预览；预览 ↔ 源码可来回切换
    expectEqual(
      await clickContaining('file-tree-item', E2E_PROJECT_MARKDOWN),
      true,
      '目录树里有 Markdown 文件',
    )
    await waitForText('project-file-tab-preview', E2E_PROJECT_MARKDOWN_TITLE)
    expectEqual(await exists('project-file-tab-content'), false, 'Markdown 默认不渲染逐行源码')
    await click('file-markdown-view-toggle')
    await waitForText('project-file-tab-content', E2E_PROJECT_MARKDOWN_TITLE)
    await click('file-markdown-view-toggle')
    await waitForText('project-file-tab-preview', E2E_PROJECT_MARKDOWN_TITLE)
    // 回到锚点文件，后续步骤从与之前相同的标签状态继续
    await clickContaining('file-tree-item', E2E_PROJECT_FILE)
    await waitForText('project-file-tab-content', E2E_PROJECT_FILE_TEXT)

    // 切回终端：左右栏恢复；右栏只剩 Git / 变更（文件页签已移除）。
    // 页签选择会持久化，显式点 Git，不依赖上一轮停留位置。
    await click('main-view-terminal')
    await waitFor('pane-terminal')
    await waitFor('pane-runs')
    await waitFor('pane-inspector')
    expectEqual(await exists('inspector-tab-files'), false, '检查器不再有文件页签')
    await click('inspector-tab-git')
    await waitForAttr('inspector-tab-git', 'aria-selected', 'true', 5_000)
    await waitFor('project-git')
    await waitForCount('git-commit-row', 1)
    expectEqual(await visible('inspector-git'), true, 'Git 面板可见')
    expectEqual(await exists('git-not-repo'), false, '目录是真 git 仓库')
    expectEqual((await text('git-branch')).length > 0, true, '显示当前分支')

    // 页签切换：Git ↔ 变更
    //
    // 变更面板有两种形态：有选中运行 = 占位卡（inspector-changes），无运行 = 先选一条
    // 运行（inspector-empty）。本步骤只验页签切换，不能假定项目已有历史运行——
    // 全新项目（或刚清理过数据）里没有任何运行，钉死 inspector-changes 就是状态依赖。
    await click('inspector-tab-changes')
    await waitForAttr('inspector-tab-changes', 'aria-selected', 'true', 5_000)
    expectEqual(await visible('inspector-git'), false, '变更页签隐藏提交图')
    expectEqual(
      (await exists('inspector-changes')) || (await exists('inspector-empty')),
      true,
      '变更面板在位（占位卡或先选运行）',
    )

    // 两侧面板可折叠：收起后完全不渲染（宽度还给终端），窄轨常驻当恢复入口
    await click('run-collapse')
    await waitFor('pane-runs-rail')
    expectEqual(await exists('pane-runs'), false, '收起后不渲染运行列表')
    expectEqual(await exists('split-runs'), false, '收起后不留空手柄')
    await click('run-collapse')
    await waitFor('pane-runs')
    expectEqual(await visible('split-runs'), true, '再点同一入口展开运行列表')

    await click('inspector-collapse')
    await waitFor('pane-inspector-rail')
    expectEqual(await exists('pane-inspector'), false, '收起后不渲染检查器面板')
    await click('inspector-collapse')
    await waitFor('pane-inspector')
    await waitForRunsSettled()
    const runsBefore = await count('run-item')

    // 第一条运行：启动弹窗按安装探测列出 agent；这里走「纯终端」——不依赖机器上
    // 装了哪个 agent，仍验证真实 PTY 与终端输出链路（纯终端不部署 agent 扩展）。
    await click('run-new')
    await waitFor('run-terminal-option')
    await click('run-terminal-option')

    // 运行列表**新增**一条运行（历史运行不能替这次起动作证），终端面板随之在位
    await waitForCount('run-item', runsBefore + 1)
    expectEqual(await count('run-item'), runsBefore + 1, '运行列表新增一条运行')
    await waitFor('run-terminal')
    expectEqual(await visible('run-terminal'), true, '终端主面显示该运行的终端')

    // 终端真实字节：证明 PTY 已起且输出进了渲染管线（不是只有空面板）
    const output = await waitForTerminalOutput()
    expectEqual(output.trim().length > 0, true, '终端主面有真实输出')

    // 第二条运行：同一项目并发
    await click('run-new')
    await waitFor('run-terminal-option')
    await click('run-terminal-option')
    await waitForCount('run-item', runsBefore + 2)
    const runsAfter = await count('run-item')
    expectEqual(runsAfter, runsBefore + 2, '同一项目可并发第二条运行')

    // 运行间切换：选中态跟随点击，终端主面保持
    const beforeActive = await attrs('run-item', 'data-active')
    expectEqual(
      beforeActive.filter((value) => value === 'true').length,
      1,
      '始终只有一条运行处于选中态',
    )
    const switchIndex = beforeActive.findIndex((value) => value !== 'true')
    expectEqual(await clickNth('run-item', switchIndex), true, '可点选另一条运行')
    await waitFor('run-terminal')
    const afterActive = await attrs('run-item', 'data-active')
    expectEqual(afterActive[switchIndex], 'true', '选中态跟随点击切换')
    expectEqual(await visible('run-terminal'), true, '切换运行后终端主面仍在位')

    // 拼屏（多终端同屏）：两条存活运行各一格，点格子换焦点，退出回单屏。
    // 只铺存活运行——本用例刚起了两条 running，格子数应为 2。
    await click('run-tile-toggle')
    await waitFor('run-tile-grid')
    await waitForCount('run-tile', 2)
    expectEqual(await count('run-tile'), 2, '拼屏铺开两条存活运行')
    expectEqual(await exists('run-terminal'), false, '拼屏时不渲染单屏主面')
    // 点第二格的标题条换焦点（格中心的 xterm 也会经 focusin 换焦点，但标题条更稳定）
    expectEqual(await clickNth('run-tile-header', 1), true, '可点选第二格')
    const tileActive = await attrs('run-tile', 'data-active')
    expectEqual(tileActive[1], 'true', '焦点格跟随点击')
    expectEqual(tileActive.filter((value) => value === 'true').length, 1, '始终只有一格聚焦')
    await click('run-tile-toggle')
    await waitGone('run-tile-grid')
    await waitFor('run-terminal')
    expectEqual(await visible('run-terminal'), true, '退出拼屏回到单屏终端')

    // 整页刷新后重新进入项目：运行列表来自后端持久化，不是前端缓存
    await click('project-back')
    await waitFor('projects-view')
    await browser.refresh()
    await waitForHostReady()
    await goHome()
    await openApp(APP_NAME)
    await waitFor('bedcode-root')
    // 项目列表异步取数：先等目标卡片真的渲染出来，再点进工作台；不能按「首帧是否
    // 已回到工作台」猜落点，刷新后既可能回工作台也可能回应用默认页。
    await ensureE2EProject()
    await waitForContaining('project-card', E2E_PROJECT_DIR)
    expectEqual(await clickContaining('project-card', E2E_PROJECT_DIR), true, '刷新后项目卡仍在')
    await waitFor('project-workbench')
    await waitForCount('run-item', runsAfter)
    expectEqual(await count('run-item'), runsAfter, '刷新后运行列表仍在')
  })

  it('项目代码工作区：查看项目直达、右键复制、标签菜单、分屏与设置', async () => {
    // 目标项目按目录幂等复用；列表取数完成后再判断，避免把加载帧当成「没有项目」
    await ensureE2EProject()

    expectEqual(await exists('project-card-start-coding'), true, '进入入口可见')
    expectEqual(await exists('project-card-open-code'), true, '查看项目入口可见')
    expectEqual(
      await clickWithin('project-card', E2E_PROJECT_DIR, 'project-card-open-code'),
      true,
      '在目标项目卡上点查看项目',
    )

    await waitFor('project-workbench')
    await waitForAttr('main-view-files', 'aria-selected', 'true', 5_000)
    await waitFor('project-files-workspace')
    expectEqual(await exists('pane-terminal'), false, '直达工程文件，终端不挂载')
    expectEqual(await exists('project-files-root'), false, '树上方不再显示工作目录路径')
    expectEqual(await exists('files-settings-toggle'), true, '代码显示设置入口可见')

    await allowFsAuthPrompts()
    await waitForCount('file-tree-item', 2)
    expectEqual(
      await clickByData('file-tree-item', 'data-path', E2E_PROJECT_FILE),
      true,
      '打开锚点文件',
    )
    await waitForText('project-file-tab-content', E2E_PROJECT_FILE_TEXT)
    expectEqual(
      await clickByData('file-tree-item', 'data-path', E2E_PROJECT_SOURCE),
      true,
      '打开源码文件',
    )
    await waitForCount('file-tab', 2)

    // 工程文件阅读面：大纲符号就绪后按符号折叠；折叠开关与占位行都是正文 DOM。
    await browser.execute(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'O',
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
        }),
      )
    })
    await waitFor('file-outline-panel')
    await waitForCount('file-fold-toggle', 1)
    await click('file-fold-toggle')
    await waitFor('file-fold-placeholder')
    expectEqual(await exists('file-fold-placeholder'), true, '折叠后出现占位行')
    await click('file-fold-placeholder')
    await waitGone('file-fold-placeholder')
    expectEqual(await exists('file-fold-toggle'), true, '展开后折叠开关仍在')

    // 面包屑：每段可点击；点文件段把树定位到该文件（无 JS 错误即通过）
    await waitFor('file-breadcrumb')
    expectEqual(await exists('file-breadcrumb-segment'), true, '面包屑段可见')
    expectEqual(
      await clickByData('file-breadcrumb-segment', 'data-path', E2E_PROJECT_SOURCE),
      true,
      '面包屑可点击定位',
    )

    // 文件树右键：复制相对路径；剪贴板成功或失败都必须给出显式 toast
    expectEqual(
      await rightClickByData('file-tree-item', 'data-path', E2E_PROJECT_FILE),
      true,
      '右键锚点文件',
    )
    await waitFor('file-tree-menu')
    await click('file-tree-menu-copy-relative')
    await waitGone('file-tree-menu')
    await browser.waitUntil(
      async () =>
        /已复制相对路径|Relative path copied|复制失败|Copy failed/.test(await bodyText()),
      { timeout: DEFAULT_TIMEOUT, interval: 120, timeoutMsg: '复制路径后未出现提示' },
    )

    // 标签右键：关闭其他，只保留目标标签
    expectEqual(
      await rightClickByData('file-tab', 'data-path', E2E_PROJECT_FILE),
      true,
      '右键锚点标签',
    )
    await waitFor('file-tab-menu')
    await click('file-tab-menu-close-others')
    await waitForCount('file-tab', 1)

    // 分屏：右侧关闭标签后保留空态，手动取消分屏才收起
    await click('file-tabs-split-toggle')
    await waitForCount('file-split-pane', 2)
    expectEqual(await rightClickInPane('right'), true, '右键右侧标签')
    await waitFor('file-tab-menu')
    await click('file-tab-menu-close')
    await waitFor('file-split-empty')
    await click('file-split-close')
    await waitGone('file-split-empty')

    // 设置浮层：改字号后关闭，不遮挡代码区的非模态形态
    await click('files-settings-toggle')
    await waitFor('code-settings-panel')
    await typeInto('code-settings-font-size', '16')
    expectEqual(await value('code-settings-font-size'), '16', '字号已改为 16')
    await click('files-settings-toggle')
    await waitGone('code-settings-panel')
  })

  it('设备配对：页签可切换，设备面板出现、配对面板退场', async () => {
    await click('nav-pairing')
    await waitFor('pairing-view')
    expectEqual(await attr('pairing-tab-pairing', 'aria-selected'), 'true', '默认选中配对页签')

    await click('pairing-tab-devices')
    await waitForAttr('pairing-tab-devices', 'aria-selected', 'true', 5_000)
    await waitFor('pairing-devices-panel')
    expectEqual(await attr('pairing-tab-pairing', 'aria-selected'), 'false', '配对页签解除选中')

    await click('pairing-tab-pairing')
    await waitForAttr('pairing-tab-pairing', 'aria-selected', 'true', 5_000)
    await waitGone('pairing-devices-panel')
    expectEqual(await visible('pairing-devices-panel'), false, '设备面板已退场')
  })


  it('Agent 任务：四个页签互斥切换，目标面板跟随出现', async () => {
    await click('nav-tasks')
    await waitFor('tasks-view')
    // 与界面页签顺序一致：自动任务 → 定时任务 → 任务日志 → 统计
    const tabs = ['current', 'scheduled', 'records', 'stats'] as const
    let previousPanel: string | null = null
    for (const key of tabs) {
      await click(`tasks-tab-${key}`)
      await waitForAttr(`tasks-tab-${key}`, 'aria-selected', 'true', 5_000)
      await waitFor(`tasks-panel-${key}`)
      if (previousPanel) {
        await waitGone(previousPanel)
      }
      previousPanel = `tasks-panel-${key}`
    }
    expectEqual(await visible('tasks-panel-stats'), true, '统计面板可见')
  })

  /**
   * 统一 tick：宿主同一插件只保留一个定时器。
   *
   * 修复前任务域与编排域各自注册，后注册者顶掉先注册者，过期任务永远停在
   * pending。本用例建一条「现在到期」的任务，断言下一 tick 将其推进到终态。
   */
  it('任务定时器：统一 tick 把过期任务从 pending 推进到终态', async () => {
    // 任务目标是「项目 × 受支持 agent」，后端会为每个项目补全全部受支持 agent；
    // 因此只要目标项目在场就选得到。显式确保项目存在，不依赖上一条用例的副作用。
    await ensureE2EProject()
    await click('nav-tasks')
    await waitFor('tasks-view')
    await click('tasks-tab-scheduled')
    await waitFor('tasks-panel-scheduled')

    // 目标选择：SDK Select 的选项面板 Teleport 到 body；首项是占位项（value 空），选第二项
    const pickOption = (testid: string) =>
      browser.execute((id: string) => {
        const root = document.querySelector(`[data-testid="${id}"]`) as HTMLElement | null
        const trigger = root?.querySelector('button') as HTMLButtonElement | null
        if (!trigger || trigger.disabled) return null
        trigger.click()
        let panel: HTMLUListElement | null = null
        const lists = document.querySelectorAll('ul')
        for (let i = 0; i < lists.length; i++) {
          const ul = lists[i] as HTMLUListElement
          if (ul.offsetParent !== null) panel = ul
        }
        if (!panel) return null
        const items = panel.querySelectorAll('li')
        if (items.length < 2) return null
        const option = items[1] as HTMLLIElement
        const label = (option.textContent || '').trim()
        option.click()
        return label
      }, testid)

    const project = await pickOption('task-scheduled-project')
    if (!project) {
      throw new Error('项目已创建但任务目标列表为空：统一 tick 断言未执行')
    }
    await browser.waitUntil(
      async () =>
        await browser.execute(() => {
          const root = document.querySelector('[data-testid="task-scheduled-agent"]')
          const button = root?.querySelector('button') as HTMLButtonElement | null
          return button !== null && !button.disabled
        }),
      { timeout: 5_000, interval: 150, timeoutMsg: 'Agent 选择器未在项目选定后启用' },
    )
    const agent = await pickOption('task-scheduled-agent')
    if (!agent) {
      throw new Error(`任务目标没有可用 agent（project=${project}）：统一 tick 断言未执行`)
    }

    const jobName = `E2E tick ${Date.now()}`
    await typeInto('task-scheduled-name', jobName)

    // 走 Datepicker 的正常交互：打开面板 → 选当前月 1 号（已过期）→ 确认。
    // 直接改 input.value 只变 DOM 不变 v-model，提交仍会被判「未选时间」。
    await browser.execute(() => {
      const root = document.querySelector('[data-testid="task-scheduled-trigger"]')
      ;(root?.querySelector('input') as HTMLInputElement | null)?.click()
    })
    await browser.waitUntil(
      async () => await browser.execute(() => !!document.querySelector('.dp__calendar')),
      { timeout: 5_000, interval: 150, timeoutMsg: '日期面板未展开' },
    )
    await browser.execute(() => {
      const cells = document.querySelectorAll('.dp__cell_inner')
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i] as HTMLElement
        if (
          !cell.classList.contains('dp__cell_offset') &&
          (cell.textContent || '').trim() === '1'
        ) {
          cell.click()
          break
        }
      }
    })
    await browser.execute(() => {
      ;(document.querySelector('.dp__action_select') as HTMLButtonElement | null)?.click()
    })

    await typeInto('task-scheduled-prompt-input', 'E2E tick probe')
    await browser.waitUntil(
      async () =>
        await browser.execute(() => {
          const button = document.querySelector(
            '[data-testid="task-scheduled-prompt-add"]',
          ) as HTMLButtonElement | null
          return button !== null && !button.disabled
        }),
      { timeout: 5_000, interval: 100, timeoutMsg: '任务内容添加按钮未启用' },
    )
    await click('task-scheduled-prompt-add')
    await click('task-scheduled-create')

    const formError = await browser.execute(() => {
      const errorBox = document.querySelector('[data-testid="task-scheduled-error"]')
      return errorBox?.textContent?.trim() ?? ''
    })
    if (formError) {
      throw new Error(`定时任务表单被拒绝：${formError}`)
    }

    const statusOf = (name: string) =>
      browser.execute((jobName: string) => {
        const cards = Array.from(
          document.querySelectorAll('[data-testid="task-scheduled-job"]'),
        ) as HTMLElement[]
        for (let i = 0; i < cards.length; i++) {
          const card = cards[i] as HTMLElement
          if (card.getAttribute('data-job-name') === jobName) {
            const status = card.querySelector('[data-testid="task-scheduled-job-status"]')
            return status?.getAttribute('data-status')
          }
        }
        return null
      }, name)
    // 过期任务由 tick 推进到 missed 后进入默认折叠的历史组：先展开再读状态。
    await waitFor('task-scheduled-finished-toggle')
    await click('task-scheduled-finished-toggle')
    await browser.waitUntil(async () => (await statusOf(jobName)) !== null, {
      timeout: 10_000,
      interval: 200,
      timeoutMsg: '新建定时任务未出现在列表',
    })
    const first = await statusOf(jobName)
    expectEqual(
      ['pending', 'missed', 'failed'].includes(first ?? ''),
      true,
      `新定时任务起态异常：${first}`,
    )
    await browser.waitUntil(
      async () => {
        const status = await statusOf(jobName)
        return status === 'missed' || status === 'failed'
      },
      { timeout: 20_000, interval: 300, timeoutMsg: '统一 tick 未把过期任务推进到终态' },
    )

    // 清理：删除本用例创建的任务，保持套件幂等
    await browser.execute((jobName: string) => {
      const cards = Array.from(
        document.querySelectorAll('[data-testid="task-scheduled-job"]'),
      ) as HTMLElement[]
      for (let i = 0; i < cards.length; i++) {
        const card = cards[i] as HTMLElement
        if (card.getAttribute('data-job-name') === jobName) {
          const del = card.querySelector(
            '[data-testid="task-scheduled-delete"]',
          ) as HTMLButtonElement | null
          del?.click()
          break
        }
      }
    }, jobName)
  })

  /**
   * 任务日志时间筛选：日期框必须为日历图标留出间隔。
   *
   * 回归成因（2026-11-05）：Agent 管理把日期框主题全局注入 document.head，
   * `.dp__input` 左内边距被改成 16px（对齐 hub 的 .ah-input），而 vendor 日历
   * 图标占 8–22px → 任务日志的开始/结束时间文字压在图标上。用例先访问 Agent
   * 管理再回来，覆盖的正是「样式泄漏」路径。
   */
  /**
   * Agent 池：编排的选人面。默认用例只验入口与稳定锚点，不创建成员——
   * 创建依赖本机已安装 pi/opencode，属于显式 E2E（bedcode.visual.spec.ts）
   * 的机器前提，不能污染默认套件的「不依赖机器状态」纪律。
   */
  it('Agent 池：从 Agent 编排进入，空态 / 成员清单可见', async () => {
    await click('nav-orchestrations')
    await waitFor('orchestration-list')
    await click('orchestration-tab-pool')
    await waitFor('orchestration-pool')

    // 池成员是异步取数：等「卡片 / 空态 / 错误」之一落定，避免把加载态当空态
    await browser.waitUntil(
      async () =>
        (await exists('orchestration-pool-card')) ||
        (await exists('orchestration-pool-empty')) ||
        (await exists('orchestration-pool-error')),
      { timeout: 15_000, interval: 150, timeoutMsg: 'Agent 池取数未落定' },
    )
    const hasCards = await exists('orchestration-pool-card')
    const hasEmpty = await exists('orchestration-pool-empty')
    expectEqual(hasCards || hasEmpty, true, 'Agent 池渲染成员清单或空态')
    expectEqual(await exists('orchestration-pool-create'), true, '新建 Agent 入口可见')
    // 复位到项目页：本用例只验入口，不把下一个用例的起始路由留在编排域
    await click('orchestration-tab-list')
    await waitFor('orchestration-list')
    await click('nav-projects')
    await waitFor('projects-view')
  })

  it('任务日志时间筛选：日期框为日历图标留出间隔（先访问 Agent 管理后仍成立）', async () => {
    await click('nav-agents')
    await waitFor('hub-view')
    await click('nav-tasks')
    await waitFor('tasks-view')
    await click('tasks-tab-records')
    await waitFor('tasks-panel-records')
    await waitFor('task-filter-since')

    const spacing = (await browser.execute(() => {
      const root = document.querySelector('[data-testid="task-filter-since"]') as HTMLElement | null
      const input = root?.querySelector('input') as HTMLElement | null
      const icon = root?.querySelector('.dp__input_icon') as HTMLElement | null
      if (!root || !input || !icon) return null
      const inputRect = input.getBoundingClientRect()
      const iconRect = icon.getBoundingClientRect()
      const padLeft = parseFloat(getComputedStyle(input).paddingLeft || '0')
      return {
        padLeft,
        gap: inputRect.left + padLeft - iconRect.right,
        iconWidth: iconRect.width,
      }
    })) as { padLeft: number; gap: number; iconWidth: number } | null

    expectEqual(spacing !== null, true, '开始时间日期框渲染出输入框与日历图标')
    expectEqual((spacing?.iconWidth ?? 0) > 0, true, '日历图标可见')
    expectEqual((spacing?.padLeft ?? 0) >= 30, true, '左内边距为图标预留 ≥30px')
    expectEqual((spacing?.gap ?? -1) >= 4, true, '图标与文字间隔 ≥4px')
  })

  /**
   * Skills 搜索行：本地 / 联网模式切换的界面契约。
   *
   * 联网搜索依赖外网 skills.sh（本机网络决定成败），默认套件不打真实网络
   * （默认套件不依赖机器状态）；真实取数由组件层单测与
   * `agent.search-skills` 的 Rust 单测覆盖，这里只锁锚点与模式切换。
   */
  it('Agent 管理 · Skills：搜索行在本地 / 联网之间切换', async () => {
    await click('nav-agents')
    await waitFor('hub-view')
    await click('hub-tab-skills')
    await waitFor('panel-skills')
    await waitFor('skill-search')
    await waitFor('skill-search-input')

    // 本地模式默认：没有联网搜索按钮，只给本地计数提示
    expectEqual(await exists('search-remote-go'), false, '本地模式不出现联网搜索按钮')

    await click('search-mode-remote')
    await waitFor('search-remote-go')
    await waitFor('search-idle')
    expectEqual(await exists('search-results'), false, '未发起搜索时不渲染结果表')

    await click('search-mode-local')
    await waitGone('search-remote-go')
    await waitGone('search-idle')
    await waitFor('skill-search-input')
  })

  it('Agent 管理 · 配置还原：空态提供选择入口，弹窗可关闭', async () => {
    await click('nav-agents')
    await waitFor('hub-view')
    await click('hub-restore-open')
    await waitFor('restore-dialog')
    await waitFor('restore-empty')
    expectEqual(await exists('restore-pick'), true, '空态提供选择备份文件入口')
    expectEqual(await visible('restore-pick'), true, '选择备份文件按钮可见')
    const disabled = (await browser.execute(() => {
      const button = document.querySelector(
        '[data-testid="restore-start"]',
      ) as HTMLButtonElement | null
      return button?.disabled ?? null
    })) as boolean | null
    expectEqual(disabled, true, '未选归档时开始还原禁用')
    await click('restore-close')
    await waitGone('restore-dialog')
  })

  it('设置：七个业务分组全部渲染', async () => {
    await click('nav-settings')
    await waitFor('settings-view')
    // 与 useSettingsSections 的静态表逐项对齐：遗漏分组的回归不能靠「前五个还在」蒙混过关
    const sections = [
      'appearance',
      'pairing',
      'relay',
      'linkCrypto',
      'voice',
      'session',
      'appUpdate',
    ] as const
    for (const key of sections) {
      await waitFor(`settings-section-${key}`)
      expectEqual(await visible(`settings-section-${key}`), true, `设置分组 ${key} 可见`)
    }
  })

  it('链路加密：固定强制档，不提供关闭/放行选择', async () => {
    await click('nav-settings')
    await waitFor('settings-view')
    await waitFor('link-crypto-policy')
    // 档位是只读状态徽标，不是三档选择器（配置层拒绝关闭）：三档按钮一律不存在
    expectEqual(await exists('link-crypto-policy-off'), false, '不提供「不要求加密」档')
    expectEqual(await exists('link-crypto-policy-preferred'), false, '不提供「尽量加密」档')
    expectEqual(await exists('link-crypto-policy-required'), false, '档位不是可选按钮')
    // 生效与否取决于宿主能力（旧宿主缺 WS 帧加密 / 身份），两种都是显性状态
    const enforced = await attr('link-crypto-policy', 'data-enforced')
    expectEqual(enforced === 'true' || enforced === 'false', true, '徽标带显性生效标记')
  })

  it('中转服务器：只读入口（配置已迁统一网络设置）', async () => {
    await click('nav-settings')
    await waitFor('settings-view')
    await waitFor('relay-moved-section')

    // 只读入口：状态可判读（已配置 / 未配置 / 显性错误）+ 跳转按钮
    expectEqual(
      (await exists('relay-moved-state')) ||
        (await exists('relay-moved-load-error')) ||
        (await exists('relay-moved-loading')),
      true,
      '只读入口必须给出可判读状态',
    )
    expectEqual(await exists('relay-moved-open'), true, '提供打开统一网络设置的入口')
    // 不再保留第二份编辑器（地址真源只有中心一处）
    expectEqual(await exists('relay-import-input'), false, '不保留导入输入框')
    expectEqual(await exists('relay-deploy-advertise'), false, '不保留部署文本编辑器')
    expectEqual(await exists('relay-probe-button'), false, '不保留探测按钮')
  })

  it('服务器诊断页：分区、端口和高级配置折叠可用（不写端口）', async () => {
    await openRoute('/server')
    await waitFor('server-view')
    for (const key of ['status', 'network', 'monitoring']) {
      await waitFor(`server-section-${key}`)
    }
    const port = Number(await value('server-port-input'))
    expectEqual(Number.isInteger(port) && port > 0, true, '端口为数字')
    expectEqual(await isDisabled('server-port-save'), true, '未修改时端口保存禁用')
    expectEqual(await visible('server-status-text'), true, '服务器状态可见')

    if (await exists('server-section-advanced')) {
      expectEqual(await attr('server-advanced-toggle', 'aria-expanded'), 'true', '高级配置默认展开')
      await click('server-advanced-toggle')
      await waitForAttr('server-advanced-toggle', 'aria-expanded', 'false', 5_000)
      await waitGone('server-advanced-panel')
      await click('server-advanced-toggle')
      await waitForAttr('server-advanced-toggle', 'aria-expanded', 'true', 5_000)
      await waitFor('server-advanced-panel')
    }
  })
})

/**
 * 多 Agent 编排 v2：锚点驱动用例。
 *
 * 交互面判据见编排域用例；依赖真实 Agent hook 的裁决 / 重试 / explain 用例
 * 在无桩宿主里显式 skip（不伪装通过），待测试桩接入后启用。
 */
describe('BedCode 编排 v2（桌面端 · 锚点）', () => {
  async function openOrchestrationRoute(path: string): Promise<void> {
    await browser.execute((p: string) => {
      history.pushState(null, '', p)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
  }

  beforeEach(async () => {
    await waitForHostReady()
    await goHome()
    await openApp(APP_NAME)
    await waitFor('bedcode-root')
  })

  it('编排列表渲染自动刷新入口与实时性降级徽标', async () => {
    await openOrchestrationRoute('/orchestrations')
    await waitFor('orchestration-list')
    await waitFor('orchestration-realtime-degraded')
    expectEqual(
      (await exists('orchestration-create')) || (await exists('orchestration-empty')),
      true,
      '列表必须给出创建入口或空态',
    )
  })

  it.skip('手动新建编排后进入详情并渲染计划编辑面（需可用项目 / Agent）', async () => {
    // 依赖宿主里的项目与 Agent 池；无夹具时提交会停在业务错误，不伪造通过。
  })

  it.skip('gate 裁决：hook 注入 questions → 卡片答复（需测试桩宿主）', async () => {
    // 依赖测试桩 hook 注入 questions；真实宿主不会凭空产生权限请求。
  })

  it.skip('节点重试 / force 重试（需真实失败节点）', async () => {
    // 依赖真实 Agent 失败路径；无桩环境下不可稳定复现。
  })

  it.skip('explain 面板展示等待对象与下一次到期（需真实等待节点）', async () => {
    // 依赖真实运行节点；无桩环境下不可稳定复现。
  })
})
