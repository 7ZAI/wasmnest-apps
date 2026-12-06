/**
 * 桌面应用返回接入锁（平台返回键 ↔ 各挂载包）
 *
 * 平台契约：`AppMountHandle.back?(): boolean` —— 平台返回键（工具栏 / 悬浮导航）
 * 在应用前台时先问应用；应用侧把请求转给 `src/backRequest.ts` 的分发器，由
 * 「当前有可退状态的界面」消费（true = 已退一层；全部 false = 平台兜底回主页面）。
 *
 * 锁三件事：
 * 1. 有内部层级的应用（弹层 / 二级面 / 目录层级）都接入分发器：入口
 *    `back: () => requestAppBack()`；
 * 2. 分发模块在各挂载包之间**逐字同源**（独立包各自持有一份，不共享运行时；
 *    语义漂移只能来自这里）；
 * 3. 单页服务不接分发器——没有内部可退状态，平台兜底即正确语义，避免
 *    「声明了却不生效」的假接入；所有桌面入口的挂载句柄仍声明可选 `back`
 *    与宿主契约同形。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** 接入返回分发器的应用（有内部弹层 / 二级面 / 目录层级） */
const BACK_APPS = [
  'apps/bedcode/desktop',
  'apps/ai-chatbox/desktop',
  'apps/file-transfer/desktop',
  'apps/lanbitou/desktop',
  'apps/news/desktop',
  'servers/net-config/desktop',
  'servers/monitor/desktop',
]

/** 单页服务（不接分发器，平台兜底直接回主页面） */
const SINGLE_PAGE_SERVICES = [
  'servers/auth-center/desktop',
  'servers/speech/desktop',
  'servers/vision/desktop',
  'servers/assistant/desktop',
]

function read(rel) {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}

test('接入应用：入口把平台返回请求转给分发器', () => {
  for (const dir of BACK_APPS) {
    const entry = read(`${dir}/src/entry.ts`)
    // 允许同时导入 registerAppBack（入口自己也可能注册处理器，如 bedcode 的路由层级）
    assert.match(
      entry,
      /import \{[^}]*\brequestAppBack\b[^}]*\} from '\.\/backRequest'/,
      `${dir} 必须导入 requestAppBack`,
    )
    assert.match(entry, /back: \(\) => requestAppBack\(\)/, `${dir} 入口必须实现 back()`)
  }
})

test('接入应用：分发模块逐字同源（独立挂载包各自持有一份）', () => {
  const first = read(`${BACK_APPS[0]}/src/backRequest.ts`)
  assert.match(first, /export function registerAppBack\(/)
  assert.match(first, /export function requestAppBack\(/)

  for (const dir of BACK_APPS.slice(1)) {
    assert.equal(
      read(`${dir}/src/backRequest.ts`),
      first,
      `${dir}/src/backRequest.ts 与 ${BACK_APPS[0]} 不一致（返回消费语义必须同源）`,
    )
  }
})

test('单页服务：不接分发器（平台兜底即正确语义）', () => {
  for (const dir of SINGLE_PAGE_SERVICES) {
    const entry = read(`${dir}/src/entry.ts`)
    assert.ok(!entry.includes('requestAppBack'), `${dir} 单页服务不应接入返回分发`)
    assert.ok(
      !existsSync(resolve(ROOT, `${dir}/src/backRequest.ts`)),
      `${dir} 单页服务不应有 backRequest 模块`,
    )
  }
})

test('全部桌面入口：挂载句柄声明可选 back（与宿主契约同形）', () => {
  for (const dir of [...BACK_APPS, ...SINGLE_PAGE_SERVICES]) {
    const entry = read(`${dir}/src/entry.ts`)
    assert.match(
      entry,
      /interface AppMountHandle \{[\s\S]*?back\?\(\): boolean/,
      `${dir} 挂载句柄缺可选 back 声明`,
    )
  }
})
