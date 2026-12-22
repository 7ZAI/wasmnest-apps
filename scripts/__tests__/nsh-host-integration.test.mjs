/**
 * NSH 真实宿主集成测试的辅助单测。
 *
 * 锁点：
 * - 场景表必须覆盖仓里**每一个 desktop 工程**（apps + servers），防止新增应用漏接
 *   宿主集成测试；场景 id / slug 与 plugin.json 对齐；
 * - 产物校验必须能抓出宿主装载期会炸的缺陷：缺 wasmHash / hash 不符 /
 *   缺 NSH bundle / 缺 worker 文件 / 缺产物目录；
 * - 宿主二进制定位 fail-visible（显式 / env / 平台仓默认落点）；
 * - 帧统计（渲染判据）与帧差（交互判据）在空白 / 内容 / 工具栏区域的语义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  HOST_BINARY_NAME,
  RENDER_NON_BG_THRESHOLD,
  VIEWPORT,
  frameDiff,
  frameStats,
  listDesktopProjects,
  missingExpectations,
  resolveHostBinary,
  validateArtifact,
} from '../lib/host-integration.mjs'
import { HOST_SCENARIOS, SCENARIO_BY_ID } from '../lib/host-integration-scenarios.mjs'

const tempRoots = []
function makeTemp() {
  const root = mkdtempSync(join(tmpdir(), 'host-int-test-'))
  tempRoots.push(root)
  return root
}
test.after(() => {
  for (const root of tempRoots) rmSync(root, { recursive: true, force: true })
})

function writeFile(path, content) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

/** 造假工程目录 + 产物目录（mini 版 build.js 产物形态）。 */
function makeProject(root, { id, rustLibrary, wasm, wasmHash, workers = [], bundle = true }) {
  const projectDir = join(root, 'apps', 'demo', 'desktop')
  const manifest = {
    id,
    name: 'Demo',
    version: '0.0.1',
    platform: 'desktop',
    pluginType: 'full',
    rustLibrary,
    ui: { contract: 'nsh-ui/1', entry: 'bundle.js', assets: [] },
    ...(workers.length ? { workers } : {}),
  }
  writeFile(join(projectDir, 'plugin.json'), JSON.stringify(manifest))
  writeFile(join(projectDir, 'package.json'), '{}')
  const artifact = join(projectDir, '.build', 'plugins', id)
  writeFile(
    join(artifact, 'plugin.json'),
    JSON.stringify({ ...manifest, ...(wasmHash ? { wasmHash } : {}) }),
  )
  if (bundle) writeFile(join(artifact, 'bundle.js'), 'console.log("demo")')
  if (wasm !== undefined) writeFile(join(artifact, `${rustLibrary}.wasm`), wasm)
  for (const worker of workers) {
    if (worker.present !== false) {
      writeFile(join(artifact, 'worker', worker.file), 'wasm')
    }
  }
  return {
    group: 'apps',
    slug: 'demo',
    end: 'desktop',
    dir: projectDir,
    rel: 'apps/demo/desktop',
    manifest,
  }
}

test('场景表覆盖所有 desktop 工程，且 slug / id / 打开方式自洽', () => {
  const projects = listDesktopProjects()
  assert.ok(projects.length >= 12, `desktop 工程数异常：${projects.length}`)
  assert.equal(
    HOST_SCENARIOS.length,
    projects.length,
    'HOST_SCENARIOS 与 desktop 工程数量不一致（新增工程要补宿主集成场景）',
  )
  const bySlug = new Map(HOST_SCENARIOS.map((scenario) => [scenario.slug, scenario]))
  assert.equal(bySlug.size, HOST_SCENARIOS.length, '场景 slug 重复')
  const queries = new Set()
  for (const project of projects) {
    const scenario = bySlug.get(project.slug)
    assert.ok(scenario, `工程 ${project.rel} 缺宿主集成场景`)
    assert.equal(scenario.id, project.manifest.id, `${project.rel} 场景 id 与 plugin.json 不一致`)
    assert.ok(SCENARIO_BY_ID.has(project.manifest.id), 'id 索引缺失')
    assert.ok(scenario.expect.length > 0, `${scenario.slug} 缺应用功能日志证据（expect）`)
    assert.ok(
      scenario.expect.every((re) => re instanceof RegExp),
      `${scenario.slug} expect 必须全是 RegExp`,
    )
    assert.ok(scenario.maxRenderWaitMs > 0, `${scenario.slug} 缺 maxRenderWaitMs`)
    if (scenario.open.type === 'home-search') {
      assert.ok(
        scenario.id.includes(scenario.open.query),
        `${scenario.slug} 的查询 ${scenario.open.query} 匹配不到插件 id（宿主主屏按 id/名称过滤）`,
      )
      assert.ok(!queries.has(scenario.open.query), `主屏查询重复：${scenario.open.query}`)
      queries.add(scenario.open.query)
    } else {
      assert.equal(scenario.open.type, 'services-card')
      const [cx, cy] = scenario.open.click
      assert.ok(
        cx > 0 && cx < VIEWPORT.width && cy > 0 && cy < VIEWPORT.height,
        `${scenario.slug} 点击坐标越界`,
      )
    }
    const [cx, cy] = scenario.interaction?.click ?? []
    if (scenario.interaction) {
      assert.ok(cx > 0 && cx < VIEWPORT.width && cy > 0 && cy < VIEWPORT.height)
    }
  }
})

test('validateArtifact：合法产物通过（含 worker）', () => {
  const root = makeTemp()
  const project = makeProject(root, {
    id: 'com.example.demo',
    rustLibrary: 'demo_plugin',
    wasm: 'wasm',
    wasmHash: undefined,
    workers: [],
  })
  // 先写一份无 wasmHash 的，再按真实 hash 修正，验证 hash 复算
  const hash = createHash('sha256').update('wasm').digest('hex')
  const manifestPath = join(project.dir, '.build', 'plugins', 'com.example.demo', 'plugin.json')
  writeFile(
    manifestPath,
    JSON.stringify({
      ...project.manifest,
      wasmHash: hash,
      workers: [{ name: 'outline', file: 'outline.wasm' }],
    }),
  )
  writeFile(
    join(project.dir, '.build', 'plugins', 'com.example.demo', 'worker', 'outline.wasm'),
    'w',
  )
  const result = validateArtifact(project)
  assert.equal(result.ok, true, result.issues.join('\n'))
})

test('validateArtifact：抓出宿主装载期会炸的产物缺陷', () => {
  const root = makeTemp()
  const badHash = makeProject(root, {
    id: 'com.example.bad-hash',
    rustLibrary: 'bad_hash_plugin',
    wasm: 'wasm',
    wasmHash: 'deadbeef',
  })
  const badHashResult = validateArtifact(badHash)
  assert.equal(badHashResult.ok, false)
  assert.ok(badHashResult.issues.some((issue) => issue.includes('wasmHash 与产物不一致')))

  const missingWorker = makeProject(root, {
    id: 'com.example.worker',
    rustLibrary: 'worker_plugin',
    wasm: 'wasm',
    wasmHash: undefined,
    workers: [{ name: 'outline', file: 'outline.wasm', present: false }],
  })
  // 给一个正确的 hash，让唯一失败点落在 worker 上
  const workerDir = join(missingWorker.dir, '.build', 'plugins', 'com.example.worker')
  const hash = createHash('sha256').update('wasm').digest('hex')
  writeFile(
    join(workerDir, 'plugin.json'),
    JSON.stringify({
      ...missingWorker.manifest,
      wasmHash: hash,
      workers: [{ name: 'outline', file: 'outline.wasm' }],
    }),
  )
  const workerResult = validateArtifact(missingWorker)
  assert.equal(workerResult.ok, false)
  assert.ok(workerResult.issues.some((issue) => issue.includes('worker/outline.wasm')))

  const missingBundle = makeProject(root, {
    id: 'com.example.no-bundle',
    rustLibrary: 'no_bundle_plugin',
    wasm: 'wasm',
    wasmHash: undefined,
    bundle: false,
  })
  const noBundleDir = join(missingBundle.dir, '.build', 'plugins', 'com.example.no-bundle')
  writeFile(
    join(noBundleDir, 'plugin.json'),
    JSON.stringify({ ...missingBundle.manifest, wasmHash: hash }),
  )
  const noBundleResult = validateArtifact(missingBundle)
  assert.equal(noBundleResult.ok, false)
  assert.ok(noBundleResult.issues.some((issue) => issue.includes('bundle.js')))

  // 完全没有产物目录
  const emptyRoot = makeTemp()
  writeFile(
    join(emptyRoot, 'apps', 'demo', 'desktop', 'plugin.json'),
    JSON.stringify({ id: 'com.example.none' }),
  )
  writeFile(join(emptyRoot, 'apps', 'demo', 'desktop', 'package.json'), '{}')
  const noneResult = validateArtifact({
    group: 'apps',
    slug: 'demo',
    end: 'desktop',
    dir: join(emptyRoot, 'apps', 'demo', 'desktop'),
    rel: 'apps/demo/desktop',
    manifest: { id: 'com.example.none' },
  })
  assert.equal(noneResult.ok, false)
  assert.ok(noneResult.issues.some((issue) => issue.includes('缺产物目录或 plugin.json')))
})

test('resolveHostBinary：显式文件 / 目录 / env / 平台仓默认落点 / fail-visible', () => {
  const root = makeTemp()
  const platform = join(root, 'wasmnest')
  const bin = join(platform, 'wasmnest-desktop', 'target', 'debug', HOST_BINARY_NAME)
  writeFile(bin, 'bin')
  assert.equal(resolveHostBinary({ platformRootFn: () => platform }), bin)

  const dir = join(root, 'host-dist')
  const dirBin = join(dir, HOST_BINARY_NAME)
  writeFile(dirBin, 'bin')
  assert.equal(resolveHostBinary({ explicit: dir, platformRootFn: () => platform }), dirBin)
  assert.equal(resolveHostBinary({ explicit: dirBin, platformRootFn: () => platform }), dirBin)

  assert.equal(
    resolveHostBinary({ env: { WASMNEST_HOST_BIN: dirBin }, platformRootFn: () => platform }),
    dirBin,
  )
  assert.throws(() => resolveHostBinary({ explicit: join(root, 'nope') }), /不存在/)
  assert.throws(
    () => resolveHostBinary({ env: {}, platformRootFn: () => join(root, 'empty') }),
    /未找到/,
  )
})

test('missingExpectations：只返回未命中的模式', () => {
  const patterns = [/alpha/, /beta/, /gamma/]
  assert.deepEqual(missingExpectations('alpha gamma', patterns).map(String), ['/beta/'])
  assert.deepEqual(missingExpectations('alpha beta gamma', patterns), [])
})

test('frameStats / frameDiff：空白不及格、内容及格、工具栏变化不计入内容区', () => {
  const w = VIEWPORT.width
  const h = VIEWPORT.height
  const blank = Buffer.alloc(w * h * 3, 255)
  assert.equal(frameStats(blank).nonBgRatio, 0)
  assert.ok(frameStats(blank).nonBgRatio < RENDER_NON_BG_THRESHOLD)

  // 内容区画一块 200x200 的异色块（每 2px 采样 → 100*100 = 10000 采样点，总量约 371k）
  const content = Buffer.from(blank)
  for (let y = 200; y < 400; y += 1) {
    for (let x = 200; x < 400; x += 1) {
      const i = (y * w + x) * 3
      content[i] = 0
      content[i + 1] = 0
      content[i + 2] = 0
    }
  }
  const stats = frameStats(content)
  assert.ok(stats.nonBgRatio > RENDER_NON_BG_THRESHOLD, `nonBgRatio=${stats.nonBgRatio}`)
  assert.ok(stats.distinct >= 2)

  const toolbarChanged = Buffer.from(blank)
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < 40; y += 1) {
      const i = (y * w + x) * 3
      toolbarChanged[i] = 0
    }
  }
  assert.equal(frameDiff(blank, toolbarChanged), 0, '工具栏（y<50）变化不应计入内容区帧差')
  assert.ok(frameDiff(blank, content) > 5000)
})
