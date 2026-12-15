/**
 * 宿主 ↔ 应用样式层级锁（应用仓静态测试）
 *
 * 桌面应用与宿主共用一个文档，应用 CSS 注入在宿主样式表之后；移动端应用 CSS 同样以全局
 * `<style>` 注入。只要应用产物里出现一条能命中宿主元素的规则，宿主界面就会被改掉，而且
 * 应用卸载后不会恢复。本测试把「不打架」钉成四条：
 *
 * 1. 桌面 Tailwind 主题：宿主定义过的名字（颜色 / 字号 / 字体 / 圆角 / 阴影）必须与宿主
 *    逐字同值；preflight 的取值点（`borderColor.DEFAULT` / `colors.gray.400`）应用不得
 *    自行定义；应用自定义的关键帧名必须带应用前缀（不许覆盖 Tailwind 默认的 spin / ping /
 *    pulse / bounce）。
 * 2. 应用 CSS 的文档根选择器（`:root` / `html` / `body` / `*` / 裸伪元素）不得声明标准
 *    属性；只允许发布带应用命名空间的自定义属性。
 * 3. 应用自己写的全局 `@keyframes` 必须带应用前缀（关键帧名是文档级的，与选择器作用域
 *    无关）。SFC 的 `<style scoped>` 块由编译器给选择器与关键帧名加作用域哈希，不在扫描
 *    范围内。
 * 4. 契约快照与平台仓宿主 `tailwind.config.js` 一致（平台仓在场时）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

import { APPS_ROOT, listProjects } from '../lib/projects.mjs'
import { platformRoot } from '../platform-paths.mjs'
import {
  HOST_TAILWIND_THEME,
  findHostThemeMismatches,
  findKeyframesViolations,
  findRootSelectorViolations,
  findUnprefixedThemeKeyframes,
  flattenThemePaths,
  projectNamespaces,
  vueStyleBlocks,
} from '../lib/style-layering.mjs'

const SKIP_DIRS = new Set(['node_modules', '__tests__', 'dist', '.build', '.dev-host'])

/** 递归收集一个目录下的 .css / .vue（跳过生成物与测试目录） */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    if (statSync(abs).isDirectory()) {
      if (!SKIP_DIRS.has(name)) walk(abs, out)
      continue
    }
    if (name.endsWith('.css') || name.endsWith('.vue')) out.push(abs)
  }
  return out
}

/** 全仓应用样式源：各端 `src/**` + 服务型工程跨端共享的 `shared/**`（按绝对路径去重） */
function styleSources() {
  const seen = new Map()
  for (const project of listProjects()) {
    const dirs = [join(project.dir, 'src'), join(APPS_ROOT, project.group, project.slug, 'shared')]
    for (const dir of dirs) {
      if (!existsSync(dir)) continue
      for (const abs of walk(dir)) {
        if (!seen.has(abs)) seen.set(abs, { slug: project.slug, abs })
      }
    }
  }
  return [...seen.values()].sort((a, b) => a.abs.localeCompare(b.abs))
}

/** 一个文件里需要按全局样式扫描的 CSS 片段 `{ css, line }[]`（.vue 只取非 scoped 块） */
function globalCssSegments(abs, text) {
  if (!abs.endsWith('.vue')) return [{ css: text, line: 1 }]
  return vueStyleBlocks(text)
    .filter((block) => !block.scoped)
    .map((block) => ({ css: block.css, line: block.line }))
}

const sources = styleSources()

test('桌面 Tailwind 主题：宿主定义过的名字必须同值，自定义关键帧必须带应用前缀', async () => {
  const desktop = listProjects({ ends: ['desktop'] }).filter((project) =>
    existsSync(join(project.dir, 'tailwind.config.js')),
  )
  assert.ok(desktop.length >= 11, `带 Tailwind 的桌面工程数量异常：${desktop.length}`)

  for (const project of desktop) {
    const configPath = join(project.dir, 'tailwind.config.js')
    const config = (await import(pathToFileURL(configPath).href)).default

    const mismatches = findHostThemeMismatches(config).map(
      ({ path, expected, actual }) =>
        `${path}: 宿主 ${JSON.stringify(expected)} ≠ 应用 ${JSON.stringify(actual)}`,
    )
    assert.deepEqual(
      mismatches,
      [],
      `${project.rel} 的 Tailwind 主题与宿主不同值 / 缺定义。应用 CSS 注入在宿主样式表之后，` +
        `同名工具类不同值会把宿主壳一起改掉：\n  ${mismatches.join('\n  ')}`,
    )

    const unprefixed = findUnprefixedThemeKeyframes(config, projectNamespaces(project.slug).keyframes)
    assert.deepEqual(
      unprefixed,
      [],
      `${project.rel} 在 Tailwind 主题里定义了不带应用前缀的关键帧（${unprefixed.join(', ')}）：` +
        `关键帧名是文档级的，会连宿主与其它应用的同名关键帧一起换掉`,
    )
  }
})

test('应用 CSS：文档根选择器只允许发布带命名空间的自定义属性', () => {
  const violations = []
  for (const { slug, abs } of sources) {
    const text = readFileSync(abs, 'utf8')
    const namespaces = projectNamespaces(slug)
    for (const segment of globalCssSegments(abs, text)) {
      for (const v of findRootSelectorViolations(segment.css, { tokenPrefixes: namespaces.tokens })) {
        const where = `${relative(APPS_ROOT, abs)}:${segment.line + v.line - 1}`
        const why =
          v.kind === 'standard-property'
            ? `文档根上声明了标准属性 ${v.prop}（会改宿主）`
            : `自定义属性 ${v.prop} 不在应用命名空间（${namespaces.tokens.join(' / ')}）内`
        violations.push(`${where}  ${v.selector} { ${why} }`)
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `应用 CSS 命中宿主元素 / 抢占宿主 token：\n  ${violations.join('\n  ')}\n` +
      `标准属性请挂到应用自己的根容器上；token 请改用带应用前缀的名字`,
  )
})

test('应用 CSS：全局 @keyframes 必须带应用前缀', () => {
  const violations = []
  for (const { slug, abs } of sources) {
    const text = readFileSync(abs, 'utf8')
    const namespaces = projectNamespaces(slug)
    for (const segment of globalCssSegments(abs, text)) {
      for (const v of findKeyframesViolations(segment.css, { keyframePrefixes: namespaces.keyframes })) {
        violations.push(
          `${relative(APPS_ROOT, abs)}:${segment.line + v.line - 1}  @keyframes ${v.name}` +
            `（允许前缀：${namespaces.keyframes.join(' / ')}）`,
        )
      }
    }
  }
  assert.deepEqual(
    violations,
    [],
    `应用定义了不带前缀的全局关键帧：\n  ${violations.join('\n  ')}\n` +
      `关键帧名是文档级的，后注入的一份会替换宿主与其它应用的同名关键帧`,
  )
})

test('契约快照与平台仓宿主 Tailwind 主题一致', async (t) => {
  let hostConfigPath
  try {
    hostConfigPath = join(platformRoot(), 'wasmnest-desktop', 'tailwind.config.js')
  } catch (error) {
    t.skip(`平台仓不在场，跳过与宿主真源的比对：${error.message}`)
    return
  }
  assert.ok(existsSync(hostConfigPath), `宿主 Tailwind 配置缺失：${hostConfigPath}`)

  const hostConfig = (await import(pathToFileURL(hostConfigPath).href)).default
  const hostPaths = flattenThemePaths(hostConfig.theme?.extend)
  const snapshotPaths = flattenThemePaths(HOST_TAILWIND_THEME)

  const missing = [...hostPaths.keys()].filter((path) => !snapshotPaths.has(path))
  const extra = [...snapshotPaths.keys()].filter((path) => !hostPaths.has(path))
  const different = [...snapshotPaths.keys()]
    .filter((path) => hostPaths.has(path))
    .filter((path) => JSON.stringify(hostPaths.get(path)) !== JSON.stringify(snapshotPaths.get(path)))

  assert.deepEqual(
    { missing, extra, different },
    { missing: [], extra: [], different: [] },
    'scripts/lib/style-layering.mjs 的 HOST_TAILWIND_THEME 与宿主 tailwind.config.js 的 theme.extend 不一致：' +
      '宿主新增 / 删除 / 改值的 token 必须同步进快照，否则应用会继续用旧值生成同名工具类',
  )
})
