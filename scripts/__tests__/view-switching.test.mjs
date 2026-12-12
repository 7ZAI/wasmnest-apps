/**
 * 视图切换回归锁（应用仓静态测试）
 *
 * 页面 / 视图切换统一用「旧页淡出、新页同帧就位」：新视图第一帧就完整就位并决定容器
 * 高度，旧视图脱离布局、盖在新视图上只做 `opacity` 淡出。`mode="out-in"`（先出后进）
 * 会在两个视图之间留出一段空容器：闪一下底色，容器高度塌成 0 再弹回，滚动位置被夹回
 * 顶部 —— 切换页面时最容易看到的几种抖动都来自这里。
 *
 * 本测试只锁一件事：应用 SFC 里不出现 `<Transition … mode="out-in">`。
 * 确实需要先出后进的特殊效果，在这里显式登记例外（写清原因），不要顺手加回去。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { APPS_ROOT, listProjects } from '../lib/projects.mjs'

const SKIP_DIRS = new Set(['node_modules', '__tests__', 'dist', '.build', '.dev-host'])

/** 递归收集一个目录下的 .vue（跳过生成物与测试目录） */
function vueFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    if (statSync(abs).isDirectory()) {
      if (!SKIP_DIRS.has(name)) vueFiles(abs, out)
      continue
    }
    if (name.endsWith('.vue')) out.push(abs)
  }
  return out
}

test('视图切换不用 mode="out-in"（先出后进会留出空容器）', () => {
  const hits = []
  const seen = new Set()
  for (const project of listProjects()) {
    const dirs = [join(project.dir, 'src'), join(APPS_ROOT, project.group, project.slug, 'shared')]
    for (const dir of dirs) {
      if (!existsSync(dir)) continue
      for (const abs of vueFiles(dir)) {
        if (seen.has(abs)) continue
        seen.add(abs)
        const text = readFileSync(abs, 'utf8')
        for (const match of text.matchAll(/<Transition\b[^>]*\bmode="out-in"[^>]*>/g)) {
          hits.push(`${relative(APPS_ROOT, abs)}: ${match[0]}`)
        }
      }
    }
  }
  assert.deepEqual(
    hits,
    [],
    '以下切换仍是先出后进：\n  ' +
      hits.join('\n  ') +
      '\n改成默认的重叠模式，并让离场元素脱离布局（position: absolute + 只淡出 opacity），' +
      '新元素同帧就位；写法见 docs/FRONTEND.md 的「视图切换」口径。',
  )
})
