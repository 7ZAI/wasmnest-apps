#!/usr/bin/env node
/**
 * NSH 真实宿主集成测试 —— 自动起宿主（Xvfb + 平台仓 NSH 桌面宿主），在宿主
 * 窗口里逐个打开本仓 desktop 应用 / 服务，验证真实宿主 + 真实 wasm 插件 +
 * 真实 TSX bundle 的装载、激活、渲染与最少的界面交互回流。
 *
 * 用法：
 *   node scripts/nsh-host-integration.mjs [options]
 *
 * 选项：
 *   --only <slug[,slug]>   只跑指定工程（目录 slug；默认全部 desktop 工程）
 *   --build                跑之前先对各工程执行 build 脚本（否则直接用现有 .build 产物）
 *   --host <path>          宿主二进制或宿主产物目录（默认平台仓
 *                          wasmnest-desktop/target/{debug,release}/nsh-app-wasmnest-desktop，
 *                          也可用 WASMNEST_HOST_BIN）
 *   --out <dir>            报告 / 日志 / 截图输出目录（默认 target/host-integration/<时间戳>）
 *   --timeout <ms>         单场景等待 AppView 装载的上限（默认 45000）
 *   --list                 只打印场景表
 *
 * 退出码：0 全部通过；1 任一场景失败 / 宿主启动失败 / 产物校验失败。
 */
import { spawn, spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'

import { projectScriptCommand } from './lib/project-script.mjs'
import {
  APPS_ROOT,
  HOST_WINDOW_TITLE,
  RENDER_NON_BG_THRESHOLD,
  VIEWPORT,
  frameDiff,
  frameStats,
  listDesktopProjects,
  missingExpectations,
  resolveHostBinary,
  stagePlugins,
  validateArtifact,
} from './lib/host-integration.mjs'
import {
  HOST_SCENARIOS,
  SCENARIO_BY_ID,
  SCENARIO_BY_SLUG,
} from './lib/host-integration-scenarios.mjs'

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function fail(message) {
  console.error(message)
  process.exit(1)
}

function parseArgs(argv) {
  const options = {
    only: [],
    build: false,
    host: null,
    out: null,
    timeout: 45_000,
    list: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i]
    const eq = raw.indexOf('=')
    const key = eq === -1 ? raw : raw.slice(0, eq)
    const value = eq === -1 ? null : raw.slice(eq + 1)
    const takeValue = () => {
      if (value !== null) return value
      const next = argv[i + 1]
      if (!next || next.startsWith('--')) fail(`[host-int] ${key} 需要一个值`)
      i += 1
      return next
    }
    switch (key) {
      case '--only':
        options.only = takeValue()
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        break
      case '--build':
        options.build = true
        break
      case '--host':
        options.host = takeValue()
        break
      case '--out':
        options.out = takeValue()
        break
      case '--timeout':
        options.timeout = Number(takeValue())
        if (!Number.isFinite(options.timeout) || options.timeout <= 0) {
          fail('[host-int] --timeout 必须是正数毫秒')
        }
        break
      case '--list':
        options.list = true
        break
      case '--help':
      case '-h':
        console.log(
          '用法：node scripts/nsh-host-integration.mjs [--only=a,b] [--build] [--host <path>] [--out <dir>] [--timeout <ms>] [--list]',
        )
        process.exit(0)
        break
      default:
        fail(`[host-int] 未知参数：${raw}`)
    }
  }
  return options
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function shellEnv(extra = {}) {
  const env = { ...process.env, ...extra }
  // 某些宿主运行环境注入的 libstdc++ 会盖过系统库（GTK/ffmpeg 均会失败）。
  delete env.LD_LIBRARY_PATH
  return env
}

// ==================== 进程与 X11 驱动 ====================

function pickDisplay() {
  for (let n = 90; n < 130; n += 1) {
    if (!existsSync(`/tmp/.X11-unix/X${n}`)) return `:${n}`
  }
  throw new Error('找不到空闲的 X display（:90..:129 全部被占用）')
}

function parseGeometry(stdout) {
  // `xdotool getwindowgeometry --shell` 输出大写键：WINDOW=… WIDTH=1280 HEIGHT=800 …
  const width = Number(/width=(\d+)/i.exec(stdout)?.[1] ?? 0)
  const height = Number(/height=(\d+)/i.exec(stdout)?.[1] ?? 0)
  return { width, height }
}

class HostDriver {
  constructor({ outDir, hostBin, display, pluginsDir }) {
    this.outDir = outDir
    this.hostBin = hostBin
    this.display = display
    this.pluginsDir = pluginsDir
    this.logPath = join(outDir, 'host.log')
    this.hostProcess = null
    this.xvfbProcess = null
    this.windowId = null
    this.stopping = false
  }

  xdo(args, { allowFailure = true } = {}) {
    const res = spawnSync('xdotool', args, {
      env: shellEnv({ DISPLAY: this.display }),
      encoding: 'utf8',
    })
    if (res.error) throw new Error(`xdotool 启动失败：${res.error.message}`)
    if (res.status !== 0 && !allowFailure) {
      throw new Error(`xdotool ${args.join(' ')} 失败：${res.stderr?.trim() || res.status}`)
    }
    return res
  }

  async start() {
    this.xvfbProcess = spawn(
      'Xvfb',
      [this.display, '-screen', '0', `${VIEWPORT.width}x${VIEWPORT.height}x24`, '-nolisten', 'tcp'],
      { stdio: 'ignore', env: shellEnv() },
    )
    this.xvfbProcess.on('exit', (code) => {
      if (code && code !== 0) console.error(`[host-int] Xvfb 退出（code=${code}）`)
    })
    const socket = `/tmp/.X11-unix/X${this.display.slice(1)}`
    for (let i = 0; i < 50; i += 1) {
      if (existsSync(socket)) break
      await sleep(50)
    }
    if (!existsSync(socket)) throw new Error(`Xvfb ${this.display} 启动超时（缺 ${socket}）`)

    const xdg = (name) => join(this.outDir, 'xdg', name)
    for (const dir of ['data', 'config', 'cache', 'state']) mkdirSync(xdg(dir), { recursive: true })
    mkdirSync(join(this.outDir, 'user-plugins'), { recursive: true })
    mkdirSync(join(this.outDir, 'logs'), { recursive: true })
    mkdirSync(join(this.outDir, 'screenshots'), { recursive: true })

    const logFd = openSync(this.logPath, 'a')
    const env = shellEnv({
      DISPLAY: this.display,
      XDG_DATA_HOME: xdg('data'),
      XDG_CONFIG_HOME: xdg('config'),
      XDG_CACHE_HOME: xdg('cache'),
      XDG_STATE_HOME: xdg('state'),
      WASMNEST_PLUGINS_DIR: this.pluginsDir,
      WASMNEST_USER_PLUGINS_DIR: join(this.outDir, 'user-plugins'),
      WASMNEST_LOG_DIR: join(this.outDir, 'logs'),
      WASMNEST_LOG_STDERR: '1',
      RUST_LOG: 'info',
    })
    this.hostProcess = spawn(this.hostBin, [], {
      cwd: join(this.outDir),
      env,
      stdio: ['ignore', logFd, logFd],
    })
    closeSync(logFd)
    this.hostProcess.on('exit', (code, signal) => {
      if (!this.stopping && code && code !== 0) {
        console.error(`[host-int] 宿主进程退出（code=${code}, signal=${signal}）`)
      }
    })
  }

  readLog() {
    try {
      return readFileSync(this.logPath, 'utf-8')
    } catch {
      return ''
    }
  }

  async waitFor(predicate, timeoutMs, intervalMs = 120) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const value = predicate()
      if (value) return value
      await sleep(intervalMs)
    }
    return null
  }

  async waitForBoot(expectedPlugins) {
    const ready = await this.waitFor(
      () => this.readLog().includes('first_frame'),
      Math.max(90_000, expectedPlugins * 4_000),
    )
    if (!ready) {
      const tail = this.readLog().split('\n').slice(-15).join('\n')
      throw new Error(`宿主启动 90s 内未输出 first_frame（最后日志：\n${tail}）`)
    }
    const log = this.readLog()
    const scan = /\[PluginLoader\] Scanned (\d+) dir\(s\), loaded (\d+) plugin\(s\)/.exec(log)
    if (!scan) throw new Error('宿主日志缺少 PluginLoader 扫描结果')
    const loaded = Number(scan[2])
    if (loaded !== expectedPlugins) {
      const failures = log
        .split('\n')
        .filter((line) => line.includes('Failed to load plugin'))
        .join('\n')
      throw new Error(
        `宿主只装载了 ${loaded}/${expectedPlugins} 个插件：\n${failures || '(日志里没有 Failed to load plugin 行)'}`,
      )
    }
    // 启动链（服务激活 + 各插件 on_startup）完成前发出的场景输入会被宿主吞掉：
    // 首启若遇插件 fs 授权等待（30s 超时）会晚于 first_frame 完成，等它再进场景。
    const chainBudget = Math.max(90_000, expectedPlugins * 4_000)
    const chainDone = await this.waitFor(
      () => this.readLog().includes('host startup chain complete'),
      chainBudget,
    )
    if (!chainDone) {
      const tail = this.readLog().split('\n').slice(-15).join('\n')
      throw new Error(
        `宿主启动链 ${chainBudget}ms 内未输出 host startup chain complete（最后日志：\n${tail}）`,
      )
    }
    this.windowId = await this.waitForWindow(15_000)
    if (!this.windowId) throw new Error('找不到 WasmNest 宿主窗口')
    await this.focusWindow()
  }

  async waitForWindow(timeoutMs) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const res = this.xdo(['search', '--name', HOST_WINDOW_TITLE])
      const ids = (res.stdout || '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      for (const id of ids) {
        if (id === '0') continue
        const geo = this.xdo(['getwindowgeometry', '--shell', id])
        const { width, height } = parseGeometry(geo.stdout || '')
        if (width === VIEWPORT.width && height === VIEWPORT.height) return id
      }
      await sleep(200)
    }
    return null
  }

  async focusWindow() {
    if (!this.windowId) return
    this.xdo(['windowactivate', '--sync', this.windowId])
    this.xdo(['windowfocus', this.windowId])
    await sleep(150)
  }

  async key(combo) {
    this.xdo(['key', '--clearmodifiers', combo])
  }

  async type(text) {
    this.xdo(['type', '--delay', '30', text])
  }

  async click(x, y, button = 1) {
    this.xdo(['mousemove', x, y, 'click', String(button)])
  }

  async move(x, y) {
    this.xdo(['mousemove', x, y])
  }

  /** 抓一帧 RGB24 原始像素（不依赖图像库）。 */
  captureRaw() {
    const res = spawnSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-f',
        'x11grab',
        '-video_size',
        `${VIEWPORT.width}x${VIEWPORT.height}`,
        '-i',
        this.display,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      {
        env: shellEnv(),
        maxBuffer: VIEWPORT.width * VIEWPORT.height * 3 * 2,
      },
    )
    if (res.error) throw new Error(`ffmpeg 启动失败：${res.error.message}`)
    if (
      res.status !== 0 ||
      !res.stdout ||
      res.stdout.length < VIEWPORT.width * VIEWPORT.height * 3
    ) {
      throw new Error(`ffmpeg 抓帧失败：${res.stderr?.toString?.().trim() || res.status}`)
    }
    return res.stdout
  }

  capturePng(path) {
    const res = spawnSync(
      'ffmpeg',
      [
        '-loglevel',
        'error',
        '-f',
        'x11grab',
        '-video_size',
        `${VIEWPORT.width}x${VIEWPORT.height}`,
        '-i',
        this.display,
        '-frames:v',
        '1',
        '-y',
        path,
      ],
      { env: shellEnv() },
    )
    if (res.error || res.status !== 0) {
      return `ffmpeg 截图失败：${res.error?.message ?? res.stderr?.toString?.().trim() ?? res.status}`
    }
    return null
  }

  async stop() {
    this.stopping = true
    for (const child of [this.hostProcess, this.xvfbProcess]) {
      if (!child || child.exitCode !== null) continue
      try {
        child.kill('SIGTERM')
      } catch {
        // ignore
      }
    }
    await sleep(250)
    for (const child of [this.hostProcess, this.xvfbProcess]) {
      if (!child || child.exitCode !== null) continue
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
    }
  }
}

// ==================== 场景执行 ====================

function buildFatalPatterns(id) {
  const escaped = escapeRegExp(id)
  return [
    { label: 'shell action failed', re: /shell action failed/ },
    {
      label: 'plugin activate failed',
      re: new RegExp(`Plugin activate\\(\\) failed plugin_id=${escaped}`),
    },
    {
      label: 'wasm component instantiate failed',
      re: new RegExp(`Failed to instantiate WASM component for plugin '${escaped}'`),
    },
    {
      label: 'plugin runtime error',
      re: new RegExp(`Plugin runtime error .*plugin_id=${escaped}`),
    },
  ]
}

function findFatal(logSlice, patterns) {
  for (const { label, re } of patterns) {
    const line = logSlice.split('\n').find((entry) => re.test(entry))
    if (line) return { label, line }
  }
  return null
}

async function openScenario(driver, scenario) {
  await driver.key('ctrl+shift+h')
  await sleep(350)
  if (scenario.open.type === 'home-search') {
    await driver.type(scenario.open.query)
    await sleep(180)
    await driver.key('Return')
    return
  }
  if (scenario.open.type === 'services-card') {
    await driver.type('services')
    await sleep(180)
    await driver.key('Return')
    await sleep(700)
    if (scenario.open.scrollClicks > 0) {
      const [sx, sy] = scenario.open.scrollAt ?? [640, 500]
      await driver.move(sx, sy)
      for (let i = 0; i < scenario.open.scrollClicks; i += 1) {
        driver.xdo(['click', '5'])
        await sleep(40)
      }
      await sleep(250)
    }
    const [cx, cy] = scenario.open.click
    await driver.click(cx, cy)
    return
  }
  throw new Error(`未知的 open.type：${scenario.open.type}`)
}

async function runScenario(driver, scenario, index, { timeoutMs, outDir, display }) {
  const started = Date.now()
  const result = {
    slug: scenario.slug,
    id: scenario.id,
    note: scenario.note,
    status: 'fail',
    durationMs: 0,
    steps: [],
    errors: [],
    warnings: [],
    screenshot: null,
  }
  const step = (name, info = '') => result.steps.push({ name, atMs: Date.now() - started, info })
  const fatalPatterns = buildFatalPatterns(scenario.id)
  const loadRe = new RegExp(
    `loaded AppView surface ${scenario.surface} for ${escapeRegExp(scenario.id)} \\(bundle\\.js\\)`,
  )

  try {
    // 日志起点必须在打开动作之前取：AppView 装载行可能在 click 返回后立刻出现。
    const mark = driver.readLog().length - 1
    await openScenario(driver, scenario)
    step('open', JSON.stringify(scenario.open))

    let loadHit = false
    const openWaitMs = scenario.openWaitMs ?? timeoutMs
    const loadDeadline = Date.now() + openWaitMs
    let fatal = null
    while (Date.now() < loadDeadline) {
      const slice = driver.readLog().slice(mark)
      fatal = findFatal(slice, fatalPatterns)
      if (fatal) break
      if (loadRe.test(slice)) {
        loadHit = true
        break
      }
      await sleep(150)
    }
    if (fatal) {
      result.errors.push(`${fatal.label}: ${fatal.line.trim()}`)
      step('load-appview', 'fatal')
      throw new Error('fatal')
    }
    if (!loadHit) {
      result.errors.push(`等待 AppView 装载超时（${openWaitMs}ms，期望日志：${loadRe.source}）`)
      step('load-appview', 'timeout')
      throw new Error('fatal')
    }
    step('load-appview')

    // 等首屏真正画出来（非背景像素占比超过阈值），并在此窗口内持续检查 fatal 日志。
    let stats = null
    let rendered = false
    const renderStart = Date.now()
    while (Date.now() - renderStart < scenario.maxRenderWaitMs) {
      const slice = driver.readLog().slice(mark)
      fatal = findFatal(slice, fatalPatterns)
      if (fatal) {
        result.errors.push(`${fatal.label}: ${fatal.line.trim()}`)
        break
      }
      const frame = driver.captureRaw()
      stats = frameStats(frame)
      if (stats.nonBgRatio >= RENDER_NON_BG_THRESHOLD) {
        rendered = true
        break
      }
      await sleep(300)
    }
    if (!rendered) {
      if (!result.errors.length) {
        result.errors.push(
          `AppView 已装载但 ${scenario.maxRenderWaitMs}ms 内未渲染出内容（nonBgRatio=${stats?.nonBgRatio?.toFixed(4) ?? 'n/a'}，阈值 ${RENDER_NON_BG_THRESHOLD}）`,
        )
      }
      step('render', 'failed')
      throw new Error('fatal')
    }
    step('render', `nonBgRatio=${stats.nonBgRatio.toFixed(4)}`)

    const shotPath = join(
      outDir,
      'screenshots',
      `${String(index + 1).padStart(2, '0')}-${scenario.slug}.png`,
    )
    const shotError = driver.capturePng(shotPath)
    if (shotError) {
      result.warnings.push(shotError)
    } else {
      result.screenshot = shotPath
    }

    // 期望：宿主统一的激活成功日志 + 场景自定义功能日志。
    const log = driver.readLog()
    const activateRe = new RegExp(
      `Plugin activated successfully plugin_id=${escapeRegExp(scenario.id)}`,
    )
    if (!activateRe.test(log)) {
      result.errors.push(`日志缺少宿主激活成功行：${activateRe.source}`)
    }
    for (const missing of missingExpectations(log, scenario.expect)) {
      result.errors.push(`日志缺少应用功能证据：${missing.source}`)
    }

    // 可选界面交互：点击后内容区像素必须有变化（真实命令 → 界面回流）。
    if (scenario.interaction) {
      const { click, settleMs = 1000, minChangedPixels = 500 } = scenario.interaction
      await driver.move(1100, 740)
      await sleep(180)
      const before = driver.captureRaw()
      await driver.click(click[0], click[1])
      await sleep(settleMs)
      const after = driver.captureRaw()
      const changed = frameDiff(before, after)
      if (changed < minChangedPixels) {
        result.errors.push(
          `交互后界面未变化：点击 (${click[0]}, ${click[1]}) 后内容区变化像素 ${changed} < ${minChangedPixels}`,
        )
        step('interaction', `changed=${changed}`)
      } else {
        step('interaction', `changed=${changed}px`)
        const afterPath = join(
          outDir,
          'screenshots',
          `${String(index + 1).padStart(2, '0')}-${scenario.slug}-after.png`,
        )
        driver.capturePng(afterPath)
        result.interactionScreenshot = afterPath
      }
    }

    // 收集该应用在本次窗口内的 WARN 行（报告用，不判失败）。
    const slice = driver.readLog().slice(mark)
    const pluginWarn = new RegExp(`WARN.*\\[plugin:${escapeRegExp(scenario.id)}\\]`)
    result.warnings.push(
      ...slice
        .split('\n')
        .filter((line) => pluginWarn.test(line))
        .slice(0, 3)
        .map((line) => line.trim()),
    )

    result.status = result.errors.length === 0 ? 'pass' : 'fail'
  } catch (error) {
    if (error.message !== 'fatal') {
      result.errors.push(`驱动异常：${error.message}`)
    }
    if (!result.screenshot) {
      const failedShot = join(
        outDir,
        'screenshots',
        `${String(index + 1).padStart(2, '0')}-${scenario.slug}-failed.png`,
      )
      const shotError = driver.capturePng(failedShot)
      if (!shotError) result.screenshot = failedShot
    }
  } finally {
    // 回主屏，避免污染下一个场景
    try {
      await driver.key('ctrl+shift+h')
      await sleep(250)
    } catch {
      // ignore
    }
    result.durationMs = Date.now() - started
  }
  return result
}

// ==================== 主流程 ====================

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.list) {
    for (const scenario of HOST_SCENARIOS) {
      console.log(
        `${scenario.slug.padEnd(14)} ${scenario.id.padEnd(28)} ${scenario.open.type.padEnd(13)} ${scenario.note}`,
      )
    }
    return
  }

  const projects = listDesktopProjects()
  let selected = HOST_SCENARIOS
  if (options.only.length > 0) {
    const picked = []
    for (const spec of options.only) {
      const scenario = SCENARIO_BY_SLUG.get(spec) ?? SCENARIO_BY_ID.get(spec)
      if (!scenario) {
        fail(
          `[host-int] --only=${spec} 未匹配任何场景；可选：\n  ${HOST_SCENARIOS.map((s) => s.slug).join(', ')}`,
        )
      }
      picked.push(scenario)
    }
    selected = [...new Set(picked)]
  }

  const projectBySlug = new Map(projects.map((project) => [project.slug, project]))
  for (const scenario of selected) {
    if (!projectBySlug.has(scenario.slug)) {
      fail(`[host-int] 场景 ${scenario.slug} 没有对应的 desktop 工程`)
    }
    if (projectBySlug.get(scenario.slug).manifest.id !== scenario.id) {
      fail(
        `[host-int] 场景 ${scenario.slug} 的 id=${scenario.id} 与插件清单 id=${projectBySlug.get(scenario.slug).manifest.id} 不一致`,
      )
    }
  }

  if (options.build) {
    for (const scenario of selected) {
      const project = projectBySlug.get(scenario.slug)
      console.log(`\n[host-int] 构建 ${project.rel} ...`)
      const command = projectScriptCommand(project.dir, 'build')
      if (!command) fail(`[host-int] ${project.rel} 未声明 build 脚本`)
      const res = spawnSync(command, {
        cwd: project.dir,
        env: shellEnv(),
        stdio: 'inherit',
        shell: true,
      })
      if (res.error) fail(`[host-int] ${project.rel} 构建启动失败：${res.error.message}`)
      if (res.status !== 0) fail(`[host-int] ${project.rel} 构建失败（exit=${res.status}）`)
    }
  }

  // 产物校验（fail-visible：缺 worker / wasmHash 不符 / 缺 bundle 在起宿主前就报）。
  // 无论是否 `--only`，都暂存全部 desktop 产物：宿主主屏与服务管理页的布局
  // （搜索结果 / 服务卡片顺序）依赖完整的插件集合；`--only` 只裁剪要跑的场景。
  const artifacts = []
  const artifactIssues = []
  for (const project of projects) {
    const artifact = validateArtifact(project)
    if (!artifact.ok) {
      artifactIssues.push({ slug: project.slug, id: project.manifest.id, issues: artifact.issues })
    }
    artifacts.push(artifact)
  }
  if (artifactIssues.length > 0) {
    console.error('[host-int] 插件产物校验失败：')
    for (const entry of artifactIssues) {
      console.error(`  - ${entry.slug} (${entry.id}):`)
      for (const issue of entry.issues) console.error(`      · ${issue}`)
    }
    console.error('  修复：在对应工程跑 node scripts/build.js（或加 --build 让本脚本重建）。')
    process.exit(1)
  }

  const hostBin = resolveHostBinary({ explicit: options.host })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const outDir = resolve(options.out ?? join(APPS_ROOT, 'target', 'host-integration', stamp))
  mkdirSync(outDir, { recursive: true })
  const pluginsDir = join(outDir, 'plugins')
  mkdirSync(pluginsDir, { recursive: true })
  stagePlugins(artifacts, pluginsDir)

  console.log(`[host-int] 宿主：${hostBin}`)
  console.log(`[host-int] 输出：${outDir}`)
  console.log(`[host-int] 场景：${selected.length} 个（staged ${artifacts.length} 个插件产物）`)

  const display = pickDisplay()
  const driver = new HostDriver({ outDir, hostBin, display, pluginsDir })
  const results = []
  let bootError = null
  const cleanup = async () => {
    await driver.stop()
  }
  process.once('SIGINT', () => {
    cleanup().finally(() => process.exit(130))
  })

  try {
    await driver.start()
    console.log(`[host-int] Xvfb ${display} 已启动，等待宿主就绪 ...`)
    await driver.waitForBoot(artifacts.length)
    console.log('[host-int] 宿主就绪，开始逐场景验证\n')
    for (let i = 0; i < selected.length; i += 1) {
      const scenario = selected[i]
      const result = await runScenario(driver, scenario, i, {
        timeoutMs: options.timeout,
        outDir,
        display,
      })
      results.push(result)
      const label = result.status === 'pass' ? 'PASS' : 'FAIL'
      console.log(
        `  ${label}  ${scenario.slug.padEnd(14)} ${String(result.durationMs).padStart(6)}ms  ${result.steps.map((s) => s.name).join(' → ')}`,
      )
      for (const error of result.errors) console.log(`         ✗ ${error.split('\n')[0]}`)
    }
  } catch (error) {
    bootError = error.message
    console.error(`[host-int] 启动阶段失败：${error.message}`)
  } finally {
    await cleanup()
  }

  const summary = {
    startedAt: stamp,
    hostBin,
    outDir,
    display,
    selected: selected.map((scenario) => scenario.slug),
    bootError,
    results,
    passed: results.filter((r) => r.status === 'pass').length,
    failed: results.filter((r) => r.status === 'fail').length,
  }
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(summary, null, 2)}\n`)

  console.log('\n[host-int] 汇总：')
  console.log(
    `  PASS ${summary.passed} / FAIL ${summary.failed}（报告 ${join(outDir, 'report.json')}）`,
  )
  if (bootError) {
    console.error(`  宿主启动失败：${bootError}`)
    process.exit(1)
  }
  if (summary.failed > 0 || summary.passed + summary.failed !== selected.length) {
    console.error('\n失败场景详情：')
    for (const result of results.filter((r) => r.status === 'fail')) {
      console.error(`  - ${result.slug} (${result.id})`)
      for (const error of result.errors) console.error(`      · ${error.split('\n')[0]}`)
    }
    process.exit(1)
  }
  console.log('[host-int] 全部场景通过')
}

main().catch((error) => {
  console.error(error?.stack ?? error)
  process.exit(1)
})
