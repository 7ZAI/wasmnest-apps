/**
 * BedCode 编排视觉验收（opt-in，不参与默认 E2E）
 *
 * 默认 E2E 只跑 `bedcode.spec.ts`；本文件用于在真实宿主里生成列表 / 详情 /
 * 计划编辑器的截图，供样式改动前后对比。跑法：
 *
 *   XDG_DATA_HOME=<隔离数据根> node scripts/e2e.mjs --app bedcode \
 *     --spec e2e/specs/bedcode.visual.spec.ts
 *
 * 截图输出 /tmp/bedcode-orch-shots/。用隔离数据根的原因：本机旧插件库可能缺少
 * 新列（orchestrations.planner_*），命令会以 host.internal 失败；把数据根复制到
 * 临时目录并重置 orchestration_* 表即可让宿主按最新 schema 建表，不影响真实数据。
 */

import { browser } from '@wdio/globals'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  allowFsAuthPrompts,
  click,
  clickContaining,
  clickWithin,
  exists,
  isDisabled,
  text,
  typeInto,
  visible,
  waitFor,
  waitForEnabled,
  waitForHostReady,
  waitGone,
} from '../harness/driver'
import { clickAppCard, goHome, waitForAppRoute } from '../harness/shell'

const APP_NAME = 'BedCode'
const SHOT_DIR = '/tmp/bedcode-orch-shots'
const PROJECT_DIR = join(homedir(), 'bedcode-orchestration-visual')
/** 视觉验收编排的固定标题：用于复用前清理，避免每跑一次就在列表里堆一行 */
const VISUAL_ORCH_NAME = '编排视觉审核'

mkdirSync(SHOT_DIR, { recursive: true })
mkdirSync(PROJECT_DIR, { recursive: true })
writeFileSync(join(PROJECT_DIR, 'README.md'), '# orchestration visual seed\n')

async function shot(name: string): Promise<void> {
  await browser.saveScreenshot(join(SHOT_DIR, `${name}.png`))
}

/** 编排列表异步取数：等行或空态落定，再判断有没有历史数据 */
async function waitForOrchestrationListSettled(): Promise<void> {
  await browser.waitUntil(
    async () => (await exists('orchestration-row')) || (await exists('orchestration-empty')),
    { timeout: 15_000, interval: 150, timeoutMsg: '编排列表未到稳态（既无行也无空态）' },
  )
}

/** 当前可见的编排行文本：KeepAlive 缓存里可能还留着旧列表，不能用全量 DOM 判断 */
function visibleOrchestrationRows(): Promise<string[]> {
  return browser.execute(() => {
    const els = Array.from(
      document.querySelectorAll('[data-testid="orchestration-row"]'),
    ) as HTMLElement[]
    return els
      .filter((el) => {
        const style = window.getComputedStyle(el)
        if (style.display === 'none' || style.visibility === 'hidden') return false
        return el.getClientRects().length > 0
      })
      .map((el) => (el.textContent || '').trim())
  })
}

/** 删除历史视觉验收编排，保持列表截图只有本次这一行（失败留下时下次也能自愈） */
async function cleanupVisualOrchestrations(): Promise<void> {
  for (let attempt = 0; attempt < 12; attempt++) {
    const rows = await visibleOrchestrationRows()
    if (!rows.some((row) => row.includes(VISUAL_ORCH_NAME))) return
    if (!(await clickWithin('orchestration-row', VISUAL_ORCH_NAME, 'orchestration-row-delete'))) {
      throw new Error('历史视觉验收编排存在，但行内删除按钮不可用（item.deletable=false）')
    }
    await waitFor('orchestration-delete-confirm')
    await click('orchestration-delete-confirm')
    try {
      await browser.waitUntil(
        async () =>
          !(await visibleOrchestrationRows()).some((row) => row.includes(VISUAL_ORCH_NAME)),
        { timeout: 10_000, interval: 150, timeoutMsg: '历史视觉验收编排未删除' },
      )
    } catch {
      const remaining = await visibleOrchestrationRows()
      throw new Error(`历史视觉验收编排未删除：${JSON.stringify(remaining)}`)
    }
  }
  throw new Error('清理视觉验收编排超过上限（疑似删除失败）')
}

async function scrollTop(): Promise<void> {
  await browser.execute(() => {
    const root = document.querySelector('[data-testid="orchestration-detail"]')
    const scroller = root?.querySelector('.overflow-auto')
    scroller?.scrollTo(0, 0)
  })
}

describe('BedCode 编排视觉验收（opt-in）', () => {
  it('截图列表 / 详情 / 计划编辑', async () => {
    await waitForHostReady()
    await goHome()
    // 隔离数据根首次激活会弹「文件访问授权」并挡住壳路由：先点卡片，
    // 允许授权，再等路由离开主屏（默认套件假设 app 已激活，不适用于隔离根）。
    await clickAppCard(APP_NAME, 45_000)
    await allowFsAuthPrompts()
    await waitForAppRoute(APP_NAME, 45_000)
    await waitFor('bedcode-root')

    try {
      await browser.setWindowSize(1920, 1080)
    } catch {
      // 窗口管理器不支持时按宿主默认尺寸截图
    }

    // 项目是新建编排的前置；已有项目时直接复用
    await click('nav-projects')
    await waitFor('projects-view')
    if (!(await exists('project-card'))) {
      await click('projects-create')
      await waitFor('project-form-dir')
      await typeInto('project-form-dir', PROJECT_DIR)
      await click('project-form-submit')
      // 创建项目会一次性申请运行面路径（工作目录 + agent 集成模板）：隔离根会弹授权
      await allowFsAuthPrompts()
      await waitFor('project-workbench')
    }

    // 编排 v2 的前置：Agent 池里至少有一个可派发的子 agent（从已安装的桥接 CLI 创建）。
    // 本机没有 pi/opencode 时无法创建，直接跳过截图（opt-in 套件的机器前提）。
    await click('nav-orchestrations')
    await waitFor('orchestration-list')
    await waitForOrchestrationListSettled()
    await cleanupVisualOrchestrations()
    await click('orchestration-tab-pool')
    await waitFor('orchestration-pool')
    // 池成员异步取数：先等卡片 / 空态 / 错误之一落定，不能把加载帧当成空池
    // （否则已有成员时会重复建同名 Agent，保存被拒、弹窗不关）。
    await browser.waitUntil(
      async () =>
        (await exists('orchestration-pool-card')) ||
        (await exists('orchestration-pool-empty')) ||
        (await exists('orchestration-pool-error')),
      { timeout: 15_000, interval: 150, timeoutMsg: 'Agent 池取数未落定' },
    )
    if (await exists('orchestration-pool-error')) {
      console.warn('[visual] Agent 池取数失败；跳过编排截图')
      return
    }
    if (!(await exists('orchestration-pool-card'))) {
      let canCreate = true
      try {
        if (await isDisabled('orchestration-pool-create')) {
          // 探测是异步的：显式刷新 CLI 状态，再等按钮从 disabled 变为可点
          await click('orchestration-pool-refresh-cli')
        }
        await waitForEnabled('orchestration-pool-create', 45_000)
      } catch {
        canCreate = false
      }
      if (!canCreate || (await isDisabled('orchestration-pool-create'))) {
        console.warn('[visual] no bridge-capable CLI installed; skipping orchestration screenshots')
        return
      }
      await click('orchestration-pool-create')
      await waitFor('orchestration-pool-name')
      await typeInto('orchestration-pool-name', '视觉验收 Agent')
      await typeInto('orchestration-pool-specialties', '前端实现, 样式还原')
      await typeInto('orchestration-pool-description', '负责前端页面实现与联调，不改 Rust 后端。')
      await click('orchestration-pool-save')
      // 保存成功的判据是弹窗退场；被拒时表单留在原地并给出错误，先辨明再断言
      await browser.waitUntil(
        async () =>
          !(await visible('orchestration-pool-form')) ||
          (await exists('orchestration-pool-form-error')),
        { timeout: 10_000, interval: 150, timeoutMsg: 'Agent 池保存后表单既未关闭也无错误提示' },
      )
      const saveError = await text('orchestration-pool-form-error')
      if (saveError) throw new Error(`Agent 池保存失败：${saveError}`)
      await waitGone('orchestration-pool-form')
      await waitFor('orchestration-pool-card')
    }
    await shot('00-pool')
    await click('orchestration-tab-list')
    await waitFor('orchestration-list')

    await click('orchestration-create')
    await waitFor('orchestration-create-name')
    await typeInto('orchestration-create-name', VISUAL_ORCH_NAME)
    await typeInto('orchestration-create-goal', '验证列表与详情的层级、状态色与表单密度')
    await click('orchestration-create-submit')
    await waitFor('orchestration-detail')
    await waitFor('orchestration-plan-editor')
    await shot('01-detail-plan-editor')

    // 填一个可保存的节点，让工作流 / 流水线 / 节点卡都有内容
    await typeInto('orchestration-plan-title', '登录页联调')
    await typeInto('orchestration-plan-goal', '验证列表与详情的层级、状态色与表单密度')
    await click('orchestration-plan-add-node')
    await waitFor('orchestration-plan-node-title')
    await typeInto('orchestration-plan-node-title', '实现登录表单')
    await typeInto(
      'orchestration-plan-node-prompt',
      '在 src/pages/login 下实现登录表单与校验，并补充单测。',
    )
    await typeInto('orchestration-plan-node-scope', 'src/pages/login')
    await shot('02-detail-plan-filled')
    await click('orchestration-plan-save')
    await waitFor('orchestration-plan-node')
    await waitGone('orchestration-plan-editor')
    await scrollTop()
    await shot('03-detail-with-plan')

    // 选中节点：检查工作流与流水线的选中态
    await click('orchestration-workflow-node')
    await shot('04-detail-selected')

    // 列表（新建后返回）：KeepAlive 返回时列表会重新取数，等行出现再截图
    await click('orchestration-back')
    await waitGone('orchestration-detail')
    await waitFor('orchestration-list')
    await waitFor('orchestration-row')
    await shot('05-list')

    // 窄窗口再看一次（验证筛选条 / 卡片换行与详情动作区）
    try {
      await browser.setWindowSize(1024, 760)
      await shot('06-list-narrow')
      if (await clickContaining('orchestration-row', VISUAL_ORCH_NAME)) {
        await waitFor('orchestration-detail')
        await waitGone('orchestration-list')
        await shot('07-detail-narrow')
      }
    } catch {
      // 忽略窗口尺寸不受支持的环境
    }

    // 清掉本次生成的编排：视觉验收可重复跑，列表截图不会一次比一次长
    if (await visible('orchestration-detail')) {
      await click('orchestration-back')
      await waitGone('orchestration-detail')
    }
    await waitFor('orchestration-list')
    await waitForOrchestrationListSettled()
    await cleanupVisualOrchestrations()
  })
})
