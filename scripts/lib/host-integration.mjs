/**
 * NSH 真实宿主集成测试的纯逻辑辅助：桌面工程枚举 → 插件产物校验 → 暂存 →
 * 宿主二进制定位 → 日志断言。进程 / X11 / xdotool 驱动在
 * `scripts/nsh-host-integration.mjs`。
 *
 * 口径：宿主 = 平台仓的 NSH 桌面宿主（`wasmnest-desktop`，NSH Rust app）；
 * 被测产物 = 本仓各 desktop 工程的 `.build/plugins/<pluginId>/`（`nsh build` +
 * `cargo build wasm` 产物）；测试在真实 GTK 窗口里用 xdotool 驱动宿主，
 * 用宿主日志与截图像素做断言。
 */
import { createHash } from 'node:crypto'
import { cpSync, existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { APPS_ROOT, listProjects } from './projects.mjs'
import { platformRoot } from '../platform-paths.mjs'

export const VIEWPORT = Object.freeze({ width: 1280, height: 800 })
export const UI_CONTRACT = 'nsh-ui/1'
export const HOST_BINARY_NAME = 'nsh-app-wasmnest-desktop'
/** 宿主窗口按固定尺寸跑（Linux GTK，无 WM 的 Xvfb 下也一致）。 */
export const HOST_WINDOW_TITLE = 'WasmNest'

/** 渲染判据：内容区（去掉工具栏 50px 与底部状态 30px）非背景像素占比阈值。 */
export const RENDER_NON_BG_THRESHOLD = 0.015
export const CONTENT_TOP = 50
export const CONTENT_BOTTOM = 30

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf-8'))
}

/** 全部 desktop 工程（apps + servers），带源清单。 */
export function listDesktopProjects(root = APPS_ROOT) {
  return listProjects({
    root,
    ends: ['desktop'],
    requireManifest: true,
    requirePackage: true,
  }).map((project) => ({
    ...project,
    manifest: readJson(join(project.dir, 'plugin.json')),
  }))
}

/** `.build/plugins/<pluginId>/` 产物目录（build.js 默认落点）。 */
export function artifactDir(project) {
  return join(project.dir, '.build', 'plugins', project.manifest.id)
}

export function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/**
 * 校验一个桌面工程的构建产物是否可被宿主装载。
 * 校验项：产物 plugin.json / ui.contract / bundle entry / wasm / wasmHash /
 * plugin.json `workers[]` 声明的 worker 文件（宿主按 `<dir>/worker/<file>` 定位）。
 *
 * @returns {{ok:boolean,id:string,slug:string,group:string,dir:string,issues:string[]}}
 */
export function validateArtifact(project) {
  const id = project.manifest.id
  const dir = artifactDir(project)
  const issues = []
  const pluginJson = join(dir, 'plugin.json')
  let manifest = null
  if (!existsSync(pluginJson)) {
    issues.push(`缺产物目录或 plugin.json：${dir}（先在该工程跑 node scripts/build.js）`)
  } else {
    try {
      manifest = readJson(pluginJson)
    } catch (error) {
      issues.push(`产物 plugin.json 解析失败：${error.message}`)
    }
  }
  if (manifest) {
    if (manifest.id !== id) {
      issues.push(`产物 plugin.json 的 id=${manifest.id} 与源清单 id=${id} 不一致`)
    }
    const ui = manifest.ui ?? {}
    if (ui.contract !== UI_CONTRACT) {
      issues.push(`ui.contract=${ui.contract ?? '(缺失)'}，期望 ${UI_CONTRACT}`)
    }
    const entry = typeof ui.entry === 'string' && ui.entry ? ui.entry : 'bundle.js'
    if (!existsSync(join(dir, entry))) {
      issues.push(`缺 NSH 界面入口 ${entry}（nsh build 未产出）`)
    }
    const lib = typeof manifest.rustLibrary === 'string' ? manifest.rustLibrary.trim() : ''
    if (!lib) {
      issues.push('plugin.json 缺 rustLibrary（无法定位 wasm 产物）')
    } else {
      const wasm = join(dir, `${lib}.wasm`)
      if (!existsSync(wasm)) {
        issues.push(`缺 WASM 产物 ${lib}.wasm`)
      } else {
        const actual = sha256File(wasm)
        if (!manifest.wasmHash) {
          issues.push('plugin.json 缺 wasmHash（构建链未注入）')
        } else if (manifest.wasmHash !== actual) {
          issues.push(`wasmHash 与产物不一致：清单 ${manifest.wasmHash}，实际 ${actual}`)
        }
      }
    }
    for (const worker of manifest.workers ?? []) {
      const file = typeof worker.file === 'string' ? worker.file : ''
      if (!file || !existsSync(join(dir, 'worker', file))) {
        issues.push(
          `缺内嵌 worker worker/${file || '(未命名)'}（plugin.json workers[${worker.name ?? '?'}] 声明，宿主装载期硬校验）`,
        )
      }
    }
  }
  return {
    ok: issues.length === 0,
    id,
    slug: project.slug,
    group: project.group,
    dir,
    issues,
  }
}

/** 把选中的插件产物复制到隔离的 plugins 目录（宿主只读这份副本）。 */
export function stagePlugins(artifacts, stagingDir) {
  for (const artifact of artifacts) {
    cpSync(artifact.dir, join(stagingDir, artifact.id), { recursive: true })
  }
  return stagingDir
}

/**
 * 解析 NSH 桌面宿主二进制。优先级：显式 `--host` → `WASMNEST_HOST_BIN` →
 * 平台仓 `wasmnest-desktop/target/{debug,release}/nsh-app-wasmnest-desktop`。
 * 缺失 fail-visible，带可执行的下一步指引。
 */
export function resolveHostBinary({
  explicit = null,
  env = process.env,
  platformRootFn = platformRoot,
} = {}) {
  const probe = (candidate) => {
    if (!candidate || !existsSync(candidate)) return null
    const stat = statSync(candidate)
    if (stat.isFile()) return candidate
    if (stat.isDirectory()) {
      const inside = join(candidate, HOST_BINARY_NAME)
      if (existsSync(inside) && statSync(inside).isFile()) return inside
    }
    return null
  }
  if (explicit) {
    const hit = probe(explicit)
    if (!hit) {
      throw new Error(`--host 指向的宿主产物不存在，或目录里没有 ${HOST_BINARY_NAME}：${explicit}`)
    }
    return hit
  }
  if (env.WASMNEST_HOST_BIN) {
    const hit = probe(env.WASMNEST_HOST_BIN)
    if (!hit) {
      throw new Error(`WASMNEST_HOST_BIN 指向的宿主产物不存在：${env.WASMNEST_HOST_BIN}`)
    }
    return hit
  }
  const root = platformRootFn()
  for (const profile of ['debug', 'release']) {
    const hit = probe(join(root, 'wasmnest-desktop', 'target', profile, HOST_BINARY_NAME))
    if (hit) return hit
  }
  throw new Error(
    [
      `未找到 NSH 桌面宿主二进制（${HOST_BINARY_NAME}）。`,
      `  1) 在平台仓构建宿主：cd ${join(root, 'wasmnest-desktop')} && cargo build --offline（或 release）`,
      `  2) 或显式指定：--host <宿主二进制 | 宿主产物目录>，或设置 WASMNEST_HOST_BIN`,
    ].join('\n'),
  )
}

/** 返回日志里缺失的期望模式（RegExp[] → 未命中的项）。 */
export function missingExpectations(logText, patterns = []) {
  return patterns.filter((pattern) => !pattern.test(logText))
}

/**
 * 帧统计：内容区非背景像素占比（背景 = 量化后出现最多的颜色）。
 * 空白（纯白错误面/未渲染）≈ 0.002，真实应用界面 ≥ 0.03；阈值 0.015。
 */
export function frameStats(rgb, width = VIEWPORT.width, height = VIEWPORT.height) {
  const y0 = CONTENT_TOP
  const y1 = height - CONTENT_BOTTOM
  const counts = new Map()
  let total = 0
  for (let y = y0; y < y1; y += 2) {
    let offset = y * width * 3
    for (let x = 0; x < width; x += 2) {
      const i = offset + x * 3
      const key = ((rgb[i] >> 4) << 8) | ((rgb[i + 1] >> 4) << 4) | (rgb[i + 2] >> 4)
      counts.set(key, (counts.get(key) ?? 0) + 1)
      total += 1
    }
  }
  let modal = 0
  for (const count of counts.values()) if (count > modal) modal = count
  return {
    distinct: counts.size,
    nonBgRatio: total === 0 ? 0 : (total - modal) / total,
  }
}

/** 两帧在内容区（采样）的改变像素数。 */
export function frameDiff(
  a,
  b,
  width = VIEWPORT.width,
  height = VIEWPORT.height,
  channelThreshold = 12,
) {
  const y0 = CONTENT_TOP
  const y1 = height - CONTENT_BOTTOM
  let changed = 0
  for (let y = y0; y < y1; y += 2) {
    const row = y * width * 3
    for (let x = 0; x < width; x += 2) {
      const i = row + x * 3
      if (
        Math.abs(a[i] - b[i]) > channelThreshold ||
        Math.abs(a[i + 1] - b[i + 1]) > channelThreshold ||
        Math.abs(a[i + 2] - b[i + 2]) > channelThreshold
      ) {
        changed += 1
      }
    }
  }
  return changed
}

export { APPS_ROOT }
