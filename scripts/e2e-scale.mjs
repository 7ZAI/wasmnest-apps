#!/usr/bin/env node
/**
 * 规模阶梯 E2E 运行器（真实 GUI 容量测试 · 应用仓层）
 *
 * 回答「真实桌面环境里装 N 个应用副本，前端 + 后端整体什么时候开始卡」：
 * 以 monitor 随包产物为「典型应用」原型，按 tier 生成 N 个改名副本
 * （com.wasmnest.scale.NN）+ 1 个真 monitor 探针，逐 tier 起一次真实宿主
 * （cargo debug 二进制 + dev server），由 `e2e/specs/scale.spec.ts` 在真
 * WebView 里做 RAF 卡顿探测 / 主屏卡列表渲染 / monitor 面板就绪与指标读数，
 * JSON 证据落 `e2e/artifacts/scale/tier-<N>.json`。
 *
 *   node scripts/e2e-scale.mjs                          # 默认阶梯全跑
 *   node scripts/e2e-scale.mjs --tiers 1,8,64          # 只跑指定 tier
 *
 * ## 副本形态（为什么这么改 manifest）
 *
 * 原型 = 平台仓 `wasmnest-desktop/resources/plugins/desktop/com.wasmnest.monitor/`
 * （真实 wasm + 真实前端整包 + icon）。每副本只改写 `plugin.json`：
 * - `id` = `com.wasmnest.scale.<NN>`、`name` = `Scale <NN>`（NN 两位零填充起于 01）；
 * - 删 `contributes`：commands 全局唯一，同名不改会被注册表 fail-closed 拒
 *   （ADR 0003 已记录），副本不需要命令面；
 * - 删 `permissions`：副本不被调用，无权限也可激活，同时避免 N 个授权弹窗；
 * - 删 `type`：缺省 = 业务应用（L3）进**应用网格**——要测的卡列表成本在应用网格
 *   （internal-business 会进「服务管理」页而非应用网格）；
 * - 删 `update` 段：副本不参与更新检查；
 * - `rustLibrary` / `wasmHash` / wasm / index.js / icon 原样保留：同一 wasm 文件
 *   → wasmHash 天然匹配，宿主扫描按 PluginSource::Wasm 信任域免审批。
 *
 * ## 探针应用（真 monitor）
 *
 * 保留原 id（com.wasmnest.monitor，internal-business）：随包信任域免弹窗，路由
 * `/monitor` 已在宿主前端注册。它既是交互测量的目标（真实点击打开、面板就绪
 * 耗时），又是透过真实 IPC 读宿主指标的仪表（每插件内存合计 / KPI）。探针产物 =
 * 原型目录**原样**拷贝（manifest 不动）——随包产物与被测宿主同源同新鲜度，
 * 不引入应用仓构建依赖，也消掉「探针比宿主新/旧」的漂移面。
 *
 * ## tier 编排
 *
 * 阶梯 {1, 4, 8, 16, 32, 64, 128}（--tiers 可改）。**每 tier 一次 wdio**（桌面
 * 宿主单实例，见 e2e.mjs 同款纪律）：staging = N 副本 + 1 探针，tier 经
 * `WASMNEST_SCALE_TIER` 注入 spec，证据目录经 `WASMNEST_SCALE_ARTIFACTS_DIR` 注入。
 * 各 tier 串行。
 *
 * 禁止 import `scripts/platform-paths.mjs`（G2 导入锁）：平台根一律走
 * `host-runtime.mjs#detectPlatformRoot`。
 */

import { spawn, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { APPS_ROOT, detectPlatformRoot } from './host-runtime.mjs'
import { cargoHostBin, needsDevServer, planStaging } from './e2e-plan.mjs'

const HOST_DEV_URL = 'http://localhost:1420/'
const SCALE_ID_PREFIX = 'com.wasmnest.scale.'
const DEFAULT_TIERS = [1, 4, 8, 16, 32, 64, 128]

/** NN 两位零填充（01…128）：id 段与显示名共用，排序即数值序 */
function nn2(n) {
  return String(n).padStart(2, '0')
}

// ==================== 参数 ====================

function parseArgs(argv) {
  const args = { tiers: DEFAULT_TIERS, isolate: false, help: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--tiers') {
      const raw = argv[++i]
      args.tiers = raw
        .split(',')
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0)
      if (args.tiers.length === 0) throw new Error(`--tiers 解析失败：${raw}（示例：1,4,8）`)
    } else if (a === '--isolate') args.isolate = true
    else if (a === '--help' || a === '-h') args.help = true
    else throw new Error(`未知参数：${a}（--help 看用法）`)
  }
  return args
}

function usage() {
  console.log(
    [
      '用法：node scripts/e2e-scale.mjs [选项]',
      '',
      '  --tiers <列表>   阶梯（逗号分隔正整数；默认 1,4,8,16,32,64,128）',
      '  --isolate        用临时 XDG_DATA_HOME 隔离宿主持久状态',
    ].join('\n'),
  )
}

function fail(msg, hint) {
  console.error(`\n[scale] ✗ ${msg}`)
  if (hint) console.error(`[scale]   ${hint}`)
  process.exit(1)
}

// ==================== 预检 / dev server（与 e2e.mjs cargo 模式同款编排） ====================

function which(cmd) {
  const r = spawnSync('sh', ['-c', `command -v ${cmd}`], { encoding: 'utf-8' })
  return (r.stdout || '').trim() || null
}

function preflightDrivers() {
  const tauriDriver =
    which('tauri-driver') ||
    (existsSync(join(process.env.HOME || '', '.cargo/bin/tauri-driver'))
      ? '~/.cargo/bin/tauri-driver'
      : null)
  if (!tauriDriver) {
    fail('未找到 tauri-driver', '安装：cargo install tauri-driver')
  }
  if (process.platform === 'linux' && !which('WebKitWebDriver')) {
    fail(
      '未找到 WebKitWebDriver（Linux 的 WebKit 驱动）',
      '安装：sudo apt install libwebkit2gtk-4.1-dev / webkit2gtk-driver（发行版包名可能不同）',
    )
  }
  console.log(`[scale] 驱动就绪：tauri-driver=${tauriDriver}`)
}

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1500) })
    return res.ok
  } catch {
    return false
  }
}

/** 确保 cargo 模式必需的 dev server 在跑（debug 二进制走 devUrl；已在跑则复用） */
async function ensureDevServer(hostDir) {
  if (await isReachable(HOST_DEV_URL)) {
    console.log(`[scale] 复用已在运行的宿主前端 dev server（${HOST_DEV_URL}）`)
    return null
  }
  console.log('[scale] 启动宿主前端 dev server（vite）…')
  // detached：独立进程组 → 收尾时整组杀掉（pnpm 会再起 vite 子孙进程，见 e2e.mjs 同款注释）
  const child = spawn('pnpm', ['run', 'dev'], {
    cwd: hostDir,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  })
  let log = ''
  child.stdout.on('data', (d) => {
    log += String(d)
  })
  child.stderr.on('data', (d) => {
    log += String(d)
  })
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      fail('宿主前端 dev server 启动失败', log.split('\n').slice(-15).join('\n'))
    }
    if (await isReachable(HOST_DEV_URL)) {
      console.log(`[scale] dev server 就绪：${HOST_DEV_URL}`)
      return child
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  fail('宿主前端 dev server 120s 内未就绪', log.split('\n').slice(-15).join('\n'))
  return null
}

// ==================== 副本生成 ====================

/** 原型产物目录（平台仓随包 monitor 整包；真实 wasm + 前端 + icon） */
function prototypeDir(platformRoot) {
  const dir = join(
    platformRoot,
    'wasmnest-desktop',
    'resources',
    'plugins',
    'desktop',
    'com.wasmnest.monitor',
  )
  if (!existsSync(join(dir, 'plugin.json'))) {
    fail(
      `副本原型产物不存在：${dir}`,
      '构建随包产物：cd <平台仓>/wasmnest-desktop && pnpm run plugins:build（或参考其构建文档）',
    )
  }
  return dir
}

/**
 * 副本 manifest（只改 id/name，删 contributes/permissions/type/update，其余原样）
 *
 * 语义见文件头「副本形态」；保持字段顺序可读（JSON.stringify 原对象改字段）。
 */
function replicaManifest(protoDir, n) {
  const m = JSON.parse(readFileSync(join(protoDir, 'plugin.json'), 'utf-8'))
  m.id = `${SCALE_ID_PREFIX}${nn2(n)}`
  m.name = `Scale ${nn2(n)}`
  delete m.contributes
  delete m.permissions
  delete m.type
  delete m.update
  return `${JSON.stringify(m, null, 2)}\n`
}

/** 把 tier 的 staging 摆好：N 副本 + 1 探针（先清后摆，tier 之间互不残留） */
function stageTier(pluginsDir, tier, protoDir) {
  rmSync(pluginsDir, { recursive: true, force: true })
  mkdirSync(pluginsDir, { recursive: true })
  for (let n = 1; n <= tier; n++) {
    const dst = join(pluginsDir, `${SCALE_ID_PREFIX}${nn2(n)}`)
    mkdirSync(dst, { recursive: true })
    for (const f of readdirSync(protoDir)) {
      if (f === 'plugin.json') continue
      cpSync(join(protoDir, f), join(dst, f))
    }
    writeFileSync(join(dst, 'plugin.json'), replicaManifest(protoDir, n))
  }
  // 探针 = 原型原样（manifest 不动）：真 monitor，见文件头「探针应用」
  const probeDst = join(pluginsDir, 'com.wasmnest.monitor')
  rmSync(probeDst, { recursive: true, force: true })
  cpSync(protoDir, probeDst, { recursive: true })
  console.log(`[scale] staging 就位：tier=${tier}（${tier} 副本 + 探针 monitor）→ ${pluginsDir}`)
}

// ==================== 主流程 ====================

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    usage()
    return
  }

  const platformRoot = detectPlatformRoot({ appsRoot: APPS_ROOT })
  if (!platformRoot) {
    fail(
      '规模阶梯需要平台仓工作树（cargo 模式），但没解析到平台根',
      '设 WASMNEST_PLATFORM_ROOT=<平台仓根> 后重试',
    )
  }
  const hostBin = process.env.WASMNEST_E2E_HOST_BIN || cargoHostBin({ platformRoot })
  if (!existsSync(hostBin)) {
    fail(
      `宿主 debug 二进制不存在：${hostBin}`,
      '构建：source ~/.local/share/wasmnest-sysdeps/env.sh && cd <平台仓>/wasmnest-desktop && ' +
        'cargo build --manifest-path src-tauri/Cargo.toml（wdio 插件只在 debug 构建注册）',
    )
  }
  const hostDir = join(platformRoot, 'wasmnest-desktop')
  const staging = planStaging({ mode: 'cargo', stagingDir: null, platformRoot })
  const artifactsDir = resolve(APPS_ROOT, 'e2e', 'artifacts', 'scale')
  mkdirSync(artifactsDir, { recursive: true })
  const protoDir = prototypeDir(platformRoot)
  preflightDrivers()

  console.log(
    `[scale] 宿主二进制：${hostBin}\n` +
      `[scale] 阶梯：${args.tiers.join(' → ')}\n` +
      `[scale] 证据目录：${artifactsDir}`,
  )
  const devServer = needsDevServer('cargo') ? await ensureDevServer(hostDir) : null

  let failed = 0
  const summary = []
  try {
    for (const tier of args.tiers) {
      stageTier(staging.pluginsDir, tier, protoDir)

      const runEnv = {
        ...process.env,
        WASMNEST_E2E_HOST_BIN: hostBin,
        WASMNEST_PLUGINS_DIR: staging.pluginsDir,
        WASMNEST_SCALE_TIER: String(tier),
        WASMNEST_SCALE_ARTIFACTS_DIR: artifactsDir,
      }
      if (args.isolate) {
        const dataHome = mkdtempSync(join(tmpdir(), 'wasmnest-scale-data-'))
        runEnv.XDG_DATA_HOME = dataHome
        runEnv.XDG_CONFIG_HOME = join(dataHome, 'config')
        console.log(`[scale] tier=${tier} 宿主状态隔离：XDG_DATA_HOME=${dataHome}`)
      }

      console.log(`[scale] 启动 wdio：tier=${tier}`)
      const r = spawnSync(
        'pnpm',
        ['exec', 'wdio', 'run', 'e2e/wdio.conf.ts', '--spec', 'e2e/specs/scale.spec.ts'],
        { cwd: APPS_ROOT, stdio: 'inherit', env: runEnv },
      )
      const ok = r.status === 0 && existsSync(join(artifactsDir, `tier-${tier}.json`))
      if (!ok) {
        failed += 1
        console.error(`[scale] ✗ tier=${tier} 未全绿或证据缺失`)
      }
      summary.push({ tier, ok })
    }
  } finally {
    // cargo staging 是平台 target 下的固定目录（历史行为，同 e2e.mjs），不整体删除；
    // 但清掉副本，避免下一轮非 scale 运行拿到 N 个残留副本（fail-visible 的反面是脏现场）
    rmSync(staging.pluginsDir, { recursive: true, force: true })
    if (devServer) {
      console.log('[scale] 收掉本次起的 dev server')
      try {
        process.kill(-devServer.pid, 'SIGTERM')
      } catch {
        try {
          process.kill(devServer.pid, 'SIGTERM')
        } catch {
          /* 已退出 */
        }
      }
      devServer.stdout?.destroy()
      devServer.stderr?.destroy()
      devServer.unref()
    }
  }

  // 汇总（证据细节在 JSON；这里只给扫一眼能判断的表）
  console.log('\n[scale] ===== 阶梯汇总 =====')
  for (const { tier, ok } of summary) {
    const file = join(artifactsDir, `tier-${tier}.json`)
    if (!ok || !existsSync(file)) {
      console.log(`tier=${nn2(tier)}  ✗ 无证据（wdio 失败或 spec 未落 JSON）`)
      continue
    }
    const j = JSON.parse(readFileSync(file, 'utf-8'))
    const raf = j.raf ?? {}
    console.log(
      `tier=${nn2(tier)}  fps=${raf.fps ?? '?'}  帧p95=${raf.p95Ms ?? '?'}ms  ` +
        `长帧=${raf.longFrameRatio ?? '?'}  cards=${j.cards?.count ?? '?'}  ` +
        `open=${j.monitor?.openMs ?? '?'}ms  mem=${j.monitor?.overviewMemory ?? '?'}`,
    )
  }

  if (failed > 0) {
    console.error(`\n[scale] ✗ ${failed} / ${args.tiers.length} 个 tier 未全绿`)
    process.exit(1)
  }
  console.log(`\n[scale] ✓ ${args.tiers.length} 个 tier 全部完成`)
}

main().catch((e) => {
  console.error(`[scale] ✗ ${e?.message ?? e}`)
  process.exit(1)
})
