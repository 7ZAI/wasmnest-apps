// A2 票据：平台 SDK 本地 link / unlink 的 seam 单测（node:test）。
//
// 被测面 = `scripts/platform-sdk-link.mjs` 的纯函数（plan / apply / revert / status）。
// 用临时目录 + 最小 fixture 覆盖「写入、还原、幂等、fail-visible、路径含空格」。
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'

import {
  LINK_BLOCK_BEGIN,
  MOBILE_SDK_PACKAGE_NAME,
  SDK_PACKAGE_NAME,
  applyLinkPlan,
  createLinkPlan,
  inspectLinkStatus,
  resolvePlatformRoot,
  revertLink,
  toFileSpec,
} from '../platform-sdk-link.mjs'

const APP_SLUGS = ['ai-chatbox', 'bedcode', 'file-transfer', 'monitor']
const MOBILE_APP_SLUGS = ['news', 'speech']

const ORIGINAL_CARGO_CONFIG =
  '# ==================== wasm 应用共享 target 目录 ====================\n' +
  '[build]\n' +
  'target-dir = "target/wasm-apps"\n' +
  '\n' +
  'jobs = 4\n'

function writeFileDeep(file, content) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

function writeJson(file, value) {
  writeFileDeep(file, JSON.stringify(value, null, 2))
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

function desktopPackageFile(appsRoot, slug) {
  return join(appsRoot, 'apps', slug, 'desktop', 'package.json')
}

function mobilePackageFile(appsRoot, slug) {
  return join(appsRoot, 'apps', slug, 'mobile', 'package.json')
}

function packageFiles(appsRoot) {
  return [
    join(appsRoot, 'package.json'),
    ...APP_SLUGS.map((slug) => desktopPackageFile(appsRoot, slug)),
    ...MOBILE_APP_SLUGS.map((slug) => mobilePackageFile(appsRoot, slug)),
  ]
}

/**
 * 最小 R1 布局 fixture：
 *   <root>/apps/package.json + apps/<slug>/{desktop,mobile}/package.json + .cargo/config.toml
 *   <root>/<platformDirName>/wasmnest-desktop/packages/plugin-sdk-desktop/**
 *   <root>/<platformDirName>/wasmnest-mobile/packages/plugin-sdk-mobile/**
 *   <root>/lib/wasmnest-server-*（bedcode dev-deps 的 git tag patch 目标）
 */
function makeFixture({ platformDirName = 'platform', withLib = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'wasmnest-link-'))
  const appsRoot = join(root, 'apps')
  const platformRoot = join(root, platformDirName)
  const libRoot = withLib ? join(root, 'lib') : null

  writeJson(join(appsRoot, 'package.json'), {
    name: 'wasmnest-apps',
    version: '0.0.1',
    private: true,
    devDependencies: { [SDK_PACKAGE_NAME]: '0.0.1', eslint: '^9.0.0' },
  })
  for (const slug of APP_SLUGS) {
    writeJson(desktopPackageFile(appsRoot, slug), {
      name: `@wasmnest/wasm-app-${slug}`,
      version: '0.0.1',
      dependencies: { [SDK_PACKAGE_NAME]: '0.0.1' },
    })
  }
  for (const slug of MOBILE_APP_SLUGS) {
    writeJson(mobilePackageFile(appsRoot, slug), {
      name: `@wasmnest/plugin-${slug}-mobile`,
      version: '0.0.1',
      dependencies: { [MOBILE_SDK_PACKAGE_NAME]: '0.0.1' },
    })
  }
  writeFileDeep(join(appsRoot, '.cargo', 'config.toml'), ORIGINAL_CARGO_CONFIG)

  const sdkDir = join(platformRoot, 'wasmnest-desktop', 'packages', 'plugin-sdk-desktop')
  writeJson(join(sdkDir, 'package.json'), { name: SDK_PACKAGE_NAME, version: '0.0.1' })
  writeFileDeep(
    join(sdkDir, 'rust', 'Cargo.toml'),
    '[package]\nname = "wasmnest-plugin-api"\nversion = "0.0.1"\n',
  )
  writeFileDeep(
    join(sdkDir, 'rust-macros', 'Cargo.toml'),
    '[package]\nname = "wasmnest-plugin-api-macros"\nversion = "0.0.1"\n',
  )

  const mobileSdkDir = join(platformRoot, 'wasmnest-mobile', 'packages', 'plugin-sdk-mobile')
  writeJson(join(mobileSdkDir, 'package.json'), {
    name: MOBILE_SDK_PACKAGE_NAME,
    version: '0.0.1',
  })

  if (libRoot) {
    for (const crate of [
      'wasmnest-base',
      'wasmnest-server-http',
      'wasmnest-server-websocket',
    ]) {
      writeFileDeep(join(libRoot, crate, 'Cargo.toml'), `[package]\nname = "${crate}"\nversion = "0.0.1"\n`)
    }
  }

  return { root, appsRoot, platformRoot, libRoot, sdkDir, mobileSdkDir }
}

function link(fixture) {
  const plan = createLinkPlan({
    appsRoot: fixture.appsRoot,
    platformRoot: fixture.platformRoot,
    libRoot: fixture.libRoot,
  })
  return applyLinkPlan(plan, { now: () => '2026-10-21T00:00:00.000Z' })
}

function specOf(file, sdkName) {
  const name = sdkName ?? (file.includes('/mobile/') ? MOBILE_SDK_PACKAGE_NAME : SDK_PACKAGE_NAME)
  const pkg = readJson(file)
  return pkg.dependencies?.[name] ?? pkg.devDependencies?.[name]
}

describe('link-platform-sdk / createLinkPlan + applyLinkPlan', () => {
  it('写入 file: 依赖、cargo patch 与 marker（marker 记录原始 spec）', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    const marker = link(fx)

    // 根 package.json：file: 指向平台 SDK（相对路径、正斜杠、无尾斜杠）
    assert.equal(
      specOf(join(fx.appsRoot, 'package.json')),
      'file:../platform/wasmnest-desktop/packages/plugin-sdk-desktop',
    )
    // app 深 3 层的相对路径
    assert.equal(
      specOf(desktopPackageFile(fx.appsRoot, 'bedcode')),
      'file:../../../../platform/wasmnest-desktop/packages/plugin-sdk-desktop',
    )
    // 移动工程指向移动 SDK 本地源码
    assert.equal(
      specOf(mobilePackageFile(fx.appsRoot, 'news'), MOBILE_SDK_PACKAGE_NAME),
      'file:../../../../platform/wasmnest-mobile/packages/plugin-sdk-mobile',
    )

    // marker：7 个文件 + 原始 spec
    const markerFile = join(fx.appsRoot, '.platform-sdk-link.json')
    assert.ok(existsSync(markerFile))
    const onDisk = readJson(markerFile)
    assert.deepEqual(onDisk, marker)
    assert.equal(onDisk.platformRoot, fx.platformRoot)
    assert.equal(onDisk.linkedAt, '2026-10-21T00:00:00.000Z')
    assert.equal(Object.keys(onDisk.files).length, 7)
    for (const file of packageFiles(fx.appsRoot)) {
      assert.equal(onDisk.files[file], '0.0.1')
    }
    assert.equal(onDisk.sdks[join(fx.appsRoot, 'package.json')], SDK_PACKAGE_NAME)
    assert.equal(
      onDisk.sdks[mobilePackageFile(fx.appsRoot, 'news')],
      MOBILE_SDK_PACKAGE_NAME,
    )

    // .cargo/config.toml：原文保留 + 追加 patch 块
    const config = readFileSync(join(fx.appsRoot, '.cargo', 'config.toml'), 'utf8')
    assert.ok(config.startsWith(ORIGINAL_CARGO_CONFIG))
    assert.ok(config.includes('[patch.crates-io]'))
    assert.ok(
      config.includes(`wasmnest-plugin-api = { path = "${join(fx.sdkDir, 'rust')}" }`),
    )
    assert.ok(
      config.includes(`wasmnest-plugin-api-macros = { path = "${join(fx.sdkDir, 'rust-macros')}" }`),
    )
    assert.ok(
      !config.includes('[patch."https://github.com/7ZAI/wasmnest-lib"]'),
      '能力仓依赖已改 crates.io 版本，不再写 git 源 patch',
    )
    for (const crate of [
      'wasmnest-base',
      'wasmnest-server-http',
      'wasmnest-server-websocket',
    ]) {
      assert.ok(config.includes(`${crate} = { path = "${join(fx.libRoot, crate)}" }`))
    }
    assert.equal(config.split(LINK_BLOCK_BEGIN).length - 1, 1)
  })

  it('未声明 SDK 依赖的工程跳过，只改写声明了依赖的 package.json', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    // 模拟 NSH 迁移后的现状：应用工程 package.json 只有 scripts，没有任何 npm 依赖。
    for (const file of packageFiles(fx.appsRoot).slice(1)) {
      const pkg = readJson(file)
      delete pkg.dependencies
      writeJson(file, pkg)
    }

    const marker = link(fx)

    assert.deepEqual(Object.keys(marker.files), [join(fx.appsRoot, 'package.json')])
    assert.equal(
      specOf(join(fx.appsRoot, 'package.json')),
      'file:../platform/wasmnest-desktop/packages/plugin-sdk-desktop',
    )
    for (const file of packageFiles(fx.appsRoot).slice(1)) {
      assert.equal(specOf(file), undefined)
    }
    assert.equal(inspectLinkStatus({ appsRoot: fx.appsRoot }).state, 'linked')

    const result = revertLink({ appsRoot: fx.appsRoot })
    assert.equal(result.restored.length, 1)
    assert.equal(specOf(join(fx.appsRoot, 'package.json')), '0.0.1')
    assert.equal(inspectLinkStatus({ appsRoot: fx.appsRoot }).state, 'published')
  })

  it('幂等：连续 link 两次不重复写块，marker 仍记录原始值', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    link(fx)
    const firstMarker = readJson(join(fx.appsRoot, '.platform-sdk-link.json'))
    link(fx)
    const secondMarker = readJson(join(fx.appsRoot, '.platform-sdk-link.json'))

    assert.deepEqual(secondMarker.files, firstMarker.files)
    assert.equal(secondMarker.linkedAt, firstMarker.linkedAt, '第二次 link 不应重写 linkedAt')

    const config = readFileSync(join(fx.appsRoot, '.cargo', 'config.toml'), 'utf8')
    assert.equal(config.split(LINK_BLOCK_BEGIN).length - 1, 1)
    assert.equal(config.split('[patch.crates-io]').length - 1, 1)
  })

  it('平台根缺失：createLinkPlan fail-visible，且不写半套文件', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    const missing = join(fx.root, 'missing-platform')
    assert.throws(
      () => createLinkPlan({ appsRoot: fx.appsRoot, platformRoot: missing, libRoot: null }),
      /plugin-sdk-desktop/,
    )
    assert.equal(specOf(join(fx.appsRoot, 'package.json')), '0.0.1')
    assert.equal(readFileSync(join(fx.appsRoot, '.cargo', 'config.toml'), 'utf8'), ORIGINAL_CARGO_CONFIG)
    assert.equal(existsSync(join(fx.appsRoot, '.platform-sdk-link.json')), false)
  })

  it('平台根解析：环境变量指向不存在目录时 fail-visible 并点名变量', () => {
    const missing = join(tmpdir(), 'wasmnest-platform-does-not-exist')
    assert.throws(
      () => resolvePlatformRoot({ envRoot: missing, mainWorktreeRoot: tmpdir() }),
      /WASMNEST_PLATFORM_ROOT/,
    )
  })
})

describe('link-platform-sdk / revertLink', () => {
  it('unlink 精确还原 package.json 与 .cargo/config.toml，并删除 marker', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    link(fx)
    const result = revertLink({ appsRoot: fx.appsRoot })

    assert.equal(result.markerExisted, true)
    assert.equal(result.restored.length, 7)
    for (const file of packageFiles(fx.appsRoot)) {
      assert.equal(specOf(file), '0.0.1')
    }
    assert.equal(readFileSync(join(fx.appsRoot, '.cargo', 'config.toml'), 'utf8'), ORIGINAL_CARGO_CONFIG)
    assert.equal(existsSync(join(fx.appsRoot, '.platform-sdk-link.json')), false)
  })

  it('marker 缺失时仍按精确版本恢复（unlink 两次幂等）', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    link(fx)
    rmSync(join(fx.appsRoot, '.platform-sdk-link.json'))
    const first = revertLink({ appsRoot: fx.appsRoot })
    assert.equal(first.markerExisted, false)
    for (const file of packageFiles(fx.appsRoot)) {
      assert.equal(specOf(file), '0.0.1')
    }

    // 第二次：不再有 file: 依赖 / patch 块，保持原样且不抛错
    const second = revertLink({ appsRoot: fx.appsRoot })
    assert.deepEqual(second.restored, [])
    assert.equal(readFileSync(join(fx.appsRoot, '.cargo', 'config.toml'), 'utf8'), ORIGINAL_CARGO_CONFIG)
  })
})

describe('link-platform-sdk / 路径与空格', () => {
  it('路径含空格：file: spec 不转义', (t) => {
    const fx = makeFixture({ platformDirName: 'platform with space' })
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    link(fx)
    assert.equal(
      specOf(join(fx.appsRoot, 'package.json')),
      'file:../platform with space/wasmnest-desktop/packages/plugin-sdk-desktop',
    )
    assert.equal(
      toFileSpec(join(fx.root, 'a b', 'desktop'), join(fx.root, 'c d', 'sdk')),
      'file:../../c d/sdk',
    )
  })
})

describe('link-platform-sdk / inspectLinkStatus', () => {
  it('published → linked → inconsistent → published', (t) => {
    const fx = makeFixture()
    t.after(() => rmSync(fx.root, { recursive: true, force: true }))

    assert.equal(inspectLinkStatus({ appsRoot: fx.appsRoot }).state, 'published')

    link(fx)
    const linked = inspectLinkStatus({ appsRoot: fx.appsRoot })
    assert.equal(linked.state, 'linked')
    assert.equal(linked.marker.platformRoot, fx.platformRoot)

    // 模拟手工改回精确版本但 marker / patch 仍在：状态必须显性报不一致
    const one = desktopPackageFile(fx.appsRoot, 'monitor')
    const pkg = readJson(one)
    pkg.dependencies[SDK_PACKAGE_NAME] = '0.0.1'
    writeJson(one, pkg)
    assert.equal(inspectLinkStatus({ appsRoot: fx.appsRoot }).state, 'inconsistent')

    revertLink({ appsRoot: fx.appsRoot })
    assert.equal(inspectLinkStatus({ appsRoot: fx.appsRoot }).state, 'published')
  })
})
