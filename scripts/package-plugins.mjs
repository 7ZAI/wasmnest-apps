#!/usr/bin/env node
/**
 * package-plugins — 桌面端 + 移动端插件统一构建与打包脚本
 *
 * 功能：
 *   1. 按插件清单构建两端插件的前后端：
 *      - 前端：vite build（各插件 build 脚本串联，产物 dist/index.js）
 *      - 后端：cargo build wasm32 + Componentize 组件化（Component Model）
 *      构建委托给各 app 自己的 `pnpm run build`（`apps/<slug>/<end>`），与宿主构建链一致。
 *   2. 收集产物（平台仓宿主 `src-tauri/resources/plugins/{desktop,mobile}/<id>/`）为每个插件
 *      各打一个 zip：
 *      - <out>/<target>/<id>.zip（zip 根 = 插件文件，与移动端 SDK package 分发格式一致），
 *        一个插件一个包，发布后按需单独安装/更新。
 *      - 多后端插件（桌面同时有 rust/ 与 go/ 后端）额外各打一份：
 *        <out>/desktop/<id>-<backend>.zip。默认包（<id>.zip）= 宿主默认加载的后端（rust）；
 *        变体包由各 app build.js `--variants <dir>` 物化，本脚本经 `--variants-dir` 读取。
 *
 * 三仓拆分（spec §5-E6）后本脚本随应用仓走：插件源码在 `<group>/<slug>/{desktop,mobile}`
 * （group ∈ apps / servers，枚举经 `scripts/lib/projects.mjs`），插件清单由目录扫描得出
 * （不再依赖旧仓 `scripts/plugin-package-list.json`）；宿主资源目录仍由平台仓提供
 * （产物落点，见 `scripts/platform-paths.mjs`）。
 *
 * 用法：
 *   node scripts/package-plugins.mjs [options]
 *
 * 选项：
 *   --target <desktop|mobile|all>  打包目标端（默认 all）
 *   --config <path>                可选清单文件（默认扫描 apps/<slug>/<end>/plugin.json；
 *                                  文件格式 {desktop:[],mobile:[]} 或平铺数组，路径相对应用仓根）
 *   --plugin <name|id>             额外追加打包插件，可重复；目录名或 plugin.json id，两端自动匹配
 *   --only <name|id>               忽略配置文件列表，只打包指定插件，可重复（与 --plugin 的区别：
 *                                  不叠加 config 中其余插件）
 *   --exclude <name|id>            从打包列表中排除，可重复
 *   --out <dir>                    输出目录（默认 dist/plugin-packages，相对仓库根）
 *   --variants-dir <dir>           多后端变体目录（默认 <out>/variants；由 build.js --variants 写入）
 *                                  布局 = <dir>/<backend>/<id>/，每个目录各打一份变体 zip
 *   --version <ver>                zip 文件名版本号（默认读应用仓 package.json 的 version）
 *   --no-zip                       只构建收集产物，不打包 zip
 *   --skip-build                   跳过构建，直接打包平台仓宿主 resources/plugins 已有产物
 *   --keep-stage                   保留中间 stage 目录（默认完成后清理）
 *   --list                         仅打印解析后的插件清单，不构建不打包
 *
 * 本地示例：
 *   node scripts/package-plugins.mjs --list
 *   node scripts/package-plugins.mjs --target desktop --plugin bedcode
 *   node scripts/package-plugins.mjs --target all --exclude file-transfer --version 2.1.0
 */

import { execSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { deflateRawSync } from 'node:zlib'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { platform } from 'node:os'
// 桌面端 manifest 自动填充 / 产物 WASM 摘要复核：经 SDK 包（node_modules 解析）引用，
// 不直接读平台仓源码路径——SDK 是 app 的构建期依赖，也是这两个 bin 的唯一真源。
import { generateManifest } from '@binblink/wasmnest-plugin-sdk-desktop/bin/manifest-gen.js'
import { verifyWasmHash } from '@binblink/wasmnest-plugin-sdk-desktop/bin/wasm-hash.js'
import { mobileHostResourcesDir } from './platform-paths.mjs'
import { listProjects, locate, projectDir } from './lib/projects.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const IS_WIN = platform() === 'win32'

// ==================== 参数解析 ====================

const TARGETS = ['desktop', 'mobile', 'all']

function parseArgs(argv) {
  const args = {
    target: 'all',
    config: null,
    plugin: [],
    only: [],
    exclude: [],
    out: 'dist/plugin-packages',
    pluginsDir: null,
    variantsDir: null,
    version: null,
    noZip: false,
    skipBuild: false,
    keepStage: false,
    list: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) {
      console.error(`[package-plugins] 意外的位置参数: ${a}`)
      process.exit(1)
    }
    const eq = a.indexOf('=')
    let key, val
    if (eq !== -1) {
      key = a.slice(2, eq)
      val = a.slice(eq + 1)
    } else {
      key = a.slice(2)
      val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
    }
    switch (key) {
      case 'target':
        if (!TARGETS.includes(val)) {
          console.error(`[package-plugins] --target 取值非法: ${val}（允许 ${TARGETS.join('|')}）`)
          process.exit(1)
        }
        args.target = val
        break
      case 'config':
        args.config = String(val)
        break
      case 'plugin':
        args.plugin.push(String(val))
        break
      case 'only':
        args.only.push(String(val))
        break
      case 'exclude':
        args.exclude.push(String(val))
        break
      case 'out':
        args.out = String(val)
        break
      case 'plugins-dir':
        // 桌面产物来源目录（build.js `--out` 的那一层）；缺省 = <out>/plugins
        args.pluginsDir = String(val)
        break
      case 'variants-dir':
        // 多后端变体目录（build.js `--variants` 的那一层）；缺省 = <out>/variants
        args.variantsDir = String(val)
        break
      case 'version':
        args.version = String(val)
        break
      case 'no-zip':
        args.noZip = true
        break
      case 'skip-build':
        args.skipBuild = true
        break
      case 'keep-stage':
        args.keepStage = true
        break
      case 'list':
        args.list = true
        break
      default:
        console.error(`[package-plugins] 未知参数: --${key}`)
        process.exit(1)
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))

// ==================== 工具函数 ====================

function readJson(path, what) {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'))
  } catch (e) {
    console.error(`[package-plugins] 解析 ${what} 失败（${path}）: ${e.message}`)
    process.exit(1)
  }
}

function warn(msg) {
  console.warn(`[package-plugins] 警告: ${msg}`)
}

/** 执行命令（stdio 透传，失败即终止）；Windows 下 pnpm 需 pnpm.cmd */
function toExecutable(c) {
  return IS_WIN && c === 'pnpm' ? 'pnpm.cmd' : c
}
function run(cmdArray, { cwd, label }) {
  const cmd = cmdArray.map(toExecutable)
  console.log(`\n[package-plugins] ${label || cmd.join(' ')}\n  $ ${cmd.join(' ')}  (cwd=${cwd})`)
  try {
    execSync(cmd.join(' '), { cwd, stdio: 'inherit' })
  } catch (e) {
    console.error(`[package-plugins] 命令失败（${label || cmd.join(' ')}）: ${e.message}`)
    process.exit(1)
  }
}

/** 递归收集目录下所有文件（绝对路径） */
function walk(dir) {
  const out = []
  for (const d of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, d.name)
    if (d.isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

function fmtSize(n) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} KB`
}

// ==================== 插件列表解析 ====================

/**
 * 解析单个插件名（工程目录名 / `group:slug` / plugin.json id）在指定端的实际工程。
 *
 * 布局：`<group>/<slug>/<end>`（group ∈ apps / servers，end = desktop|mobile）；
 * 优先按目录名直配（跨分组唯一），其次扫描两个分组按 manifest.id 匹配
 * （双端同 id 的 app 如 bedcode 按端各自命中）。
 *
 * @returns {{group: string, dir: string, id: string} | null} `dir` = slug（日志与产物键沿用）
 */
function resolvePlugin(target, name) {
  const located = locate(name)
  if (located && existsSync(join(projectDir(located.group, located.slug, target), 'plugin.json'))) {
    const manifestPath = join(projectDir(located.group, located.slug, target), 'plugin.json')
    return {
      group: located.group,
      dir: located.slug,
      id: readJson(manifestPath, `插件 ${name} 的 plugin.json`).id,
    }
  }
  for (const project of listProjects({ ends: [target], requireManifest: true })) {
    let m
    try {
      m = JSON.parse(readFileSync(join(project.dir, 'plugin.json'), 'utf-8'))
    } catch {
      continue
    }
    if (m.id === name) return { group: project.group, dir: project.slug, id: m.id }
  }
  return null
}

/**
 * 解析打包插件清单：--only（忽略清单）或 默认扫描 + --plugin 追加，再 --exclude 排除 + --target 过滤。
 *
 * 默认清单 = 扫描全部工程分组的 `<end>/plugin.json`（应用仓是插件源码唯一真源，不再维护
 * 旧仓的 plugin-package-list.json；该清单已并入平台仓 release-manifest 的产品级片段）。
 */
function loadPlugins() {
  const list = { desktop: new Set(), mobile: new Set() }
  if (args.only.length > 0) {
    for (const name of args.only) {
      list.desktop.add(name)
      list.mobile.add(name)
    }
  } else {
    // 显式清单文件（可选）：支持 {desktop:[], mobile:[]} 或平铺数组——两端同名匹配
    if (args.config) {
      const raw = readJson(resolve(ROOT, args.config), '插件列表配置文件')
      if (Array.isArray(raw)) {
        for (const name of raw) {
          if (typeof name === 'string' && name.trim()) {
            list.desktop.add(name)
            list.mobile.add(name)
          }
        }
      } else {
        for (const t of ['desktop', 'mobile']) {
          for (const name of raw[t] || []) {
            if (typeof name === 'string' && name.trim()) list[t].add(name)
          }
        }
      }
    } else {
      // 默认扫描：每个工程的每一端只要有 plugin.json 即为打包目标
      for (const project of listProjects({ requireManifest: true })) {
        list[project.end].add(project.slug)
      }
    }
    // --plugin 追加（同名插件两端都尝试，resolve 后去重）
    for (const name of args.plugin) {
      list.desktop.add(name)
      list.mobile.add(name)
    }
  }
  // --exclude 排除（按工程目录名或 id 删除）
  for (const name of args.exclude) {
    list.desktop.delete(name)
    list.mobile.delete(name)
  }
  // 解析为具体插件条目
  const plugins = []
  for (const t of ['desktop', 'mobile']) {
    if (args.target !== 'all' && args.target !== t) continue
    for (const name of list[t]) {
      const hit = resolvePlugin(t, name)
      if (hit) plugins.push({ target: t, ...hit })
      else warn(`插件「${name}」在 ${t} 端不存在，已跳过（--config / --plugin 名应为工程目录名、group:slug 或 plugin.json id）`)
    }
  }
  // 按 target 去重（--plugin 与清单可能重复指定）
  const seen = new Set()
  return plugins.filter((p) => {
    const key = `${p.target}/${p.id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const plugins = loadPlugins()

if (plugins.length === 0) {
  console.error('[package-plugins] 无插件可打包（检查 apps/<slug>/<end>/plugin.json 或 --plugin 参数）')
  process.exit(1)
}

if (args.list) {
  console.log('[package-plugins] 打包插件清单：')
  for (const p of plugins) {
    console.log(`  ${p.target.padEnd(8)} ${p.id}  (${p.group}/${p.dir})`)
  }
  process.exit(0)
}

// ==================== 构建 ====================

// 产物根与桌面 plugins 来源目录在构建前就要确定：桌面构建显式 `--out` 写这里，
// 收集阶段从同一目录读（构建与读取同源 = 不会把平台仓宿主 resources 里的陈旧副本打包）。
const outDir = resolve(ROOT, args.out)
const stageDir = join(outDir, 'stage')
const desktopPluginsDir = resolve(ROOT, args.pluginsDir || join(args.out, 'plugins'))
const mobilePluginsDir = resolve(ROOT, args.pluginsDir || join(args.out, 'mobile-plugins'))
const variantsDir = resolve(ROOT, args.variantsDir || join(args.out, 'variants'))
const version = args.version || readJson(join(ROOT, 'package.json'), 'package.json').version

function buildDesktopPlugin({ group, dir, id }) {
  const pluginDir = projectDir(group, dir, 'desktop', ROOT)
  const nshApp = existsSync(join(pluginDir, 'nsh.json'))
  if (nshApp) {
    console.log('  [manifest] NSH 应用：跳过旧 manifest 自动填充')
  } else {
    // manifest 自动填充（SDK bin/manifest-gen.js，与宿主插件构建链同源，保证产物与源码一致；
    // wasmHash 是产物侧注入字段，不参与该一致性口径）
    try {
      const { changed, report } = generateManifest(pluginDir)
      if (changed) for (const line of report) console.log(`  [manifest] ${line}`)
      else console.log('  [manifest] plugin.json 已是最新，无需更新')
    } catch (e) {
      console.error(`[package-plugins] ${id} manifest 自动填充失败: ${e.message}`)
      process.exit(1)
    }
  }
  // 插件构建 = vite build + cargo wasm（+ file-transfer 组件化）→ 写 --out 指定目录
  rmSync(join(desktopPluginsDir, id), { recursive: true, force: true })
  // `--variants` 只有多后端 app 会用到（其余 build.js 忽略未识别参数）：
  // 未安装的后端物化成 <variantsDir>/<backend>/<id>/，供本脚本各打一份 zip。
  run(
    [process.execPath, 'scripts/build.js', '--out', desktopPluginsDir, '--variants', variantsDir],
    {
      cwd: pluginDir,
      label: `构建桌面端插件 ${id}`,
    },
  )
}

function buildMobilePlugin({ group, dir, id }) {
  // 各 app 自己声明构建链（bedcode/ai-chatbox 走 SDK CLI；file-transfer 单产物
  // 走共享 rust 构建），本脚本只负责编排与打包，不复制构建逻辑。
  const pluginDir = projectDir(group, dir, 'mobile', ROOT)
  if (existsSync(join(pluginDir, 'nsh.json'))) {
    rmSync(join(mobilePluginsDir, id), { recursive: true, force: true })
    run([process.execPath, 'scripts/build.js', '--out', mobilePluginsDir], {
      cwd: pluginDir,
      label: `构建移动端 NSH 插件 ${id}`,
    })
    return
  }
  run(['pnpm', 'run', 'build'], {
    cwd: pluginDir,
    label: `构建移动端插件 ${id}`,
  })
}

if (!args.skipBuild) {
  console.log(`\n========== 开始构建 ${plugins.length} 个插件（前端 + WASM 后端） ==========`)
  for (const p of plugins) {
    console.log(`\n========== [${p.target}] ${p.id} ==========`)
    if (p.target === 'desktop') buildDesktopPlugin(p)
    else buildMobilePlugin(p)
  }
} else {
  console.log('\n[package-plugins] --skip-build：跳过构建，直接打包已有产物')
}

// ==================== 收集产物 ====================

function collectArtifacts() {
  // 桌面 = 本次构建的 `--out` 目录（构建与读取同源；平台仓不在场也能打包）；
  // 移动：已迁 NSH 的应用读 `--plugins-dir` / `mobile-plugins`（应用自有 build.js 产出），
  // 尚未迁移的旧应用仍读平台移动构建写进宿主 resources 的那一份。
  const resourcesRoots = {
    desktop: desktopPluginsDir,
    mobile: mobilePluginsDir,
  }
  for (const p of plugins) {
    const nshMobile =
      p.target === 'mobile' &&
      existsSync(join(projectDir(p.group, p.dir, 'mobile', ROOT), 'nsh.json'))
    const root =
      p.target === 'desktop'
        ? resourcesRoots.desktop
        : nshMobile
          ? resourcesRoots.mobile
          : mobileHostResourcesDir()
    const src = resolve(root, p.id)
    const dst = join(stageDir, p.target, p.id)
    if (!existsSync(src)) {
      console.error(
        `[package-plugins] 产物缺失: ${src}\n` +
          `  桌面：先跑构建（或 --plugins-dir 指向 build.js --out 的那一层）\n` +
          `  移动：先跑平台移动构建（写宿主 resources）；确认是否误用了 --skip-build`,
      )
      process.exit(1)
    }
    rmSync(dst, { recursive: true, force: true })
    mkdirSync(dst, { recursive: true })
    cpSync(src, dst, { recursive: true })
  }
  collectVariantArtifacts()
}

/**
 * 汇总多后端变体（`<variantsDir>/<backend>/<id>/`）到 stage：`<stage>/desktop-variants/<backend>/<id>`。
 *
 * 目录缺失 = 没有多后端插件（或走了 `--skip-build` 且构建时没传 `--variants`）：只提示，不报错。
 */
function collectVariantArtifacts() {
  const desktopIds = new Set(plugins.filter((p) => p.target === 'desktop').map((p) => p.id))
  if (!existsSync(variantsDir)) {
    console.log(`[package-plugins] 无多后端变体目录（${variantsDir}），跳过变体打包`)
    return
  }
  for (const backend of readdirSync(variantsDir, { withFileTypes: true })) {
    if (!backend.isDirectory()) continue
    for (const entry of readdirSync(join(variantsDir, backend.name), { withFileTypes: true })) {
      if (!entry.isDirectory() || !desktopIds.has(entry.name)) continue
      const src = join(variantsDir, backend.name, entry.name)
      const dst = join(stageDir, 'desktop-variants', backend.name, entry.name)
      rmSync(dst, { recursive: true, force: true })
      mkdirSync(dst, { recursive: true })
      cpSync(src, dst, { recursive: true })
      console.log(`  [variant] ${entry.name} @ ${backend.name}`)
    }
  }
}

/** stage 下的变体目录清单：[{ backend, id, dir }] */
function stagedVariants() {
  const root = join(stageDir, 'desktop-variants')
  if (!existsSync(root)) return []
  const out = []
  for (const backend of readdirSync(root, { withFileTypes: true })) {
    if (!backend.isDirectory()) continue
    for (const entry of readdirSync(join(root, backend.name), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      out.push({ backend: backend.name, id: entry.name, dir: join(root, backend.name, entry.name) })
    }
  }
  return out
}

// ==================== 产物摘要复核（审计票 14）====================

/**
 * 桌面产物逐条复核 wasmHash：缺失 / 陈旧 / 形态非法一律拒发。
 *
 * 注入发生在构建链（各插件 scripts/build.js 复制产物后），本处只裁决：绕过构建直接改产物目录、
 * 或拿一份旧 resources 来打包，最终都会被宿主安装端用同一批字节拒装（`manager/downloader.rs`）——
 * 与其发出装不上的包，不如在发布链上失败。移动端本轮不检查（该端字段仍无生产者，见票 14 裁决项 3）。
 */
function verifyDesktopArtifacts() {
  for (const p of plugins) {
    if (p.target !== 'desktop') continue
    const dir = join(stageDir, p.target, p.id)
    const res = verifyWasmHash(dir)
    if (!res.ok) {
      console.error(`[package-plugins] 桌面产物 ${p.id} 摘要复核失败: ${res.error}`)
      process.exit(1)
    }
    if (res.hash) console.log(`  [desktop/${p.id}] wasmHash ${res.hash}`)
  }
  // 变体包同样逐条复核：否则变体 zip 里的 wasmHash 与自身 wasm 对不上，宿主拒装
  for (const v of stagedVariants()) {
    const res = verifyWasmHash(v.dir)
    if (!res.ok) {
      console.error(`[package-plugins] 桌面变体产物 ${v.id}@${v.backend} 摘要复核失败: ${res.error}`)
      process.exit(1)
    }
    if (res.hash) console.log(`  [desktop/${v.id}@${v.backend}] wasmHash ${res.hash}`)
  }
}

// ==================== ZIP 打包 ====================

// CRC32（zip 规范校验和；不依赖 Node 版本内置的 zlib.crc32）
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/**
 * 构建 zip 二进制（store/deflate 自适应，目录条目显式写入）。
 * entries: [{ name: 'dir/...', data: Buffer }]；data 为 null/undefined 时写为目录条目。
 * 参考移动端 SDK `bin/cli.js` 的 buildZip，增强目录层级 + deflate 压缩。
 */
function buildZip(entries) {
  const chunks = []
  const central = []
  let offset = 0
  // 可复现构建：设了 SOURCE_DATE_EPOCH（通常取发布提交的 unix 时间）时固定 zip 条目时间戳，
  // 同一源码两次打包得到同一份字节（发布产物 sha256 才有跨构建比较意义）；未设时沿用当前时间。
  const epoch = Number(process.env.SOURCE_DATE_EPOCH)
  const now = Number.isFinite(epoch) && epoch > 0 ? new Date(epoch * 1000) : new Date()
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf-8')
    const data = entry.data || Buffer.alloc(0)
    const crc = crc32(data)
    let payload = data
    let method = 0
    if (entry.data && data.length > 0) {
      const deflated = deflateRawSync(data, { level: 9 })
      if (deflated.length < data.length) {
        payload = deflated
        method = 8
      }
    }

    // 本地文件头
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0) // signature
    lh.writeUInt16LE(20, 4) // version needed
    lh.writeUInt16LE(0, 6) // flags
    lh.writeUInt16LE(method, 8) // compression method
    lh.writeUInt16LE(dosTime, 10)
    lh.writeUInt16LE(dosDate, 12)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(payload.length, 18) // compressed size
    lh.writeUInt32LE(data.length, 22) // uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26)
    lh.writeUInt16LE(0, 28) // extra len
    chunks.push(lh, nameBuf, payload)

    // 中央目录项
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0) // signature
    ch.writeUInt16LE(20, 4) // version made by
    ch.writeUInt16LE(20, 6) // version needed
    ch.writeUInt16LE(0, 8) // flags
    ch.writeUInt16LE(method, 10)
    ch.writeUInt16LE(dosTime, 12)
    ch.writeUInt16LE(dosDate, 14)
    ch.writeUInt32LE(crc, 16)
    ch.writeUInt32LE(payload.length, 20)
    ch.writeUInt32LE(data.length, 24)
    ch.writeUInt16LE(nameBuf.length, 28)
    ch.writeUInt16LE(0, 30) // extra len
    ch.writeUInt16LE(0, 32) // comment len
    ch.writeUInt16LE(0, 34) // disk start
    ch.writeUInt16LE(0, 36) // internal attrs
    ch.writeUInt32LE(0, 38) // external attrs
    ch.writeUInt32LE(offset, 42) // local header offset
    central.push(ch, nameBuf)

    offset += lh.length + nameBuf.length + payload.length
  }

  const centralSize = central.reduce((sum, b) => sum + b.length, 0)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0) // signature
  eocd.writeUInt16LE(0, 4) // disk number
  eocd.writeUInt16LE(0, 6) // cd start disk
  eocd.writeUInt16LE(entries.length, 8) // entries on this disk
  eocd.writeUInt16LE(entries.length, 10) // total entries
  eocd.writeUInt32LE(centralSize, 12)
  eocd.writeUInt32LE(offset, 16) // cd offset
  eocd.writeUInt16LE(0, 20) // comment len

  return Buffer.concat([...chunks, ...central, eocd])
}

/** 从文件条目中补全目录条目（zip 内目录路径显式声明，兼容严格解压器） */
function withDirEntries(entries) {
  const out = []
  const seenDirs = new Set()
  const pushDir = (dir) => {
    if (!dir || seenDirs.has(dir)) return
    const parts = dir.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const prefix = parts.slice(0, i).join('/') + '/'
      if (!seenDirs.has(prefix)) {
        seenDirs.add(prefix)
        out.push({ name: prefix, data: null })
      }
    }
  }
  for (const e of entries) {
    const idx = e.name.lastIndexOf('/')
    if (idx !== -1) pushDir(e.name.slice(0, idx))
    out.push(e)
  }
  return out
}

function toPosix(p) {
  return p.split(sep).join('/')
}

/** 读取某目录，生成 zip 条目（name 相对该目录，`prefix` 可加前缀） */
function entriesFromDir(dir, prefix = '') {
  return walk(dir).map((f) => ({
    name: `${prefix}${toPosix(relative(dir, f))}`,
    data: readFileSync(f),
  }))
}

/** 读取 stage 下某插件目录，生成 zip 条目（name 以给定 prefix 打头） */
function pluginEntries(target, id, prefix = '') {
  return entriesFromDir(join(stageDir, target, id), prefix)
}

function makeZip(entries, outFile, label) {
  const buf = buildZip(withDirEntries(entries))
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, buf)
  console.log(`  ${label}: ${outFile} (${fmtSize(buf.length)}, ${entries.length} 文件)`)
}

function zipPlugins() {
  // 一个插件一个 zip：<out>/<target>/<id>.zip，zip 根 = 插件文件（与移动端 SDK package 分发格式一致）
  for (const p of plugins) {
    makeZip(
      pluginEntries(p.target, p.id),
      join(outDir, p.target, `${p.id}.zip`),
      `[${p.target}/${p.id}]`,
    )
  }
  // 多后端变体：<out>/desktop/<id>-<backend>.zip（默认包 = 宿主默认后端，变体包同名换后端）
  for (const v of stagedVariants()) {
    makeZip(
      entriesFromDir(v.dir),
      join(outDir, 'desktop', `${v.id}-${v.backend}.zip`),
      `[desktop/${v.id}@${v.backend}]`,
    )
  }
}

// ==================== 主流程 ====================

console.log(`\n[package-plugins] 打包版本: ${version}，共 ${plugins.length} 个插件`)
for (const p of plugins) console.log(`  - [${p.target}] ${p.id} (${p.group}/${p.dir})`)

collectArtifacts()
verifyDesktopArtifacts()
if (!args.noZip) zipPlugins()
else console.log('\n[package-plugins] --no-zip：跳过 zip 打包，仅收集产物')

if (!args.keepStage) {
  rmSync(stageDir, { recursive: true, force: true })
  console.log(`\n[package-plugins] 已清理中间 stage 目录: ${stageDir}`)
}

console.log(`\n[package-plugins] 完成。产物目录: ${outDir}`)
console.log('  - 插件包: <target>/<plugin-id>.zip（一个插件一个 zip）')
console.log('  - 多后端变体包: desktop/<plugin-id>-<backend>.zip（默认包 = 宿主默认后端，当前为 rust）')
