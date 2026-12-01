/**
 * E2E 宿主壳层 —— 桌面宿主的「壳」交互（主屏 / 应用卡）
 *
 * 桌面 UI 宿主（方案 C 壳）的结构：**主屏**（应用网格 + 系统网格）→ 点应用卡 →
 * 挂载槽装载该 app 的独立前端整包（同一 webview 同一 document，非 iframe）→
 * 壳路由切到该 app 的路由前缀（bedcode = `/sessions`）。
 *
 * 所以 E2E 里「打开某个 app」= 主屏点应用卡，「回主屏」= 壳路由回 `/`。
 *
 * ## 选择器说明
 *
 * 壳元素**没有** `data-testid`（宿主仓未加），本层只依赖 **ARIA 语义**
 * （`role="list"` / `role="listitem"` / `aria-label`）+ 可见文本，不依赖内部 class
 * 名——class 名是实现细节，改样式就会碎。
 *
 * 「回主屏」用壳路由 `history.pushState` + `popstate`（与平台仓既有 smoke spec 同形）：
 * 壳标题栏的「主页」按钮没有稳定锚点，且它带本地化文案（`aria-label` 随语言变）。
 * 导航属于**前置步骤**而非被测对象，用路由直达更稳；被测对象（app 内部交互）一律走
 * 真实点击。
 */

import { browser } from '@wdio/globals'
import { DEFAULT_TIMEOUT } from './driver'

export type AppDisplayName = string | readonly string[]

/** 主屏上的一个应用卡（显示名 + 状态文案） */
export interface HomeAppCard {
  /** 应用显示名（当前语言下的 `nameI18n` / 回退 `name`） */
  name: string
  /** 状态文案（未启动 / 运行中 / 待授权 …，宿主 i18n） */
  status: string
}

/** 主屏应用网格里的卡片列表（第一个 `role="list"` = 应用网格；系统宫格在其后）。
    宿主系统级服务（L1/L2）不进应用网格，见 `homeSystemCards`。 */
export async function homeAppCards(): Promise<HomeAppCard[]> {
  return browser.execute(() => {
    const grid = document.querySelector('[role="list"]')
    if (!grid) return []
    const items = Array.from(grid.querySelectorAll('[role="listitem"]'))
    const out: Array<{ name: string; status: string }> = []
    for (const item of items) {
      const aria = item.getAttribute('aria-label') || ''
      const sep = aria.indexOf('，')
      const status = sep >= 0 ? aria.slice(sep + 1) : ''
      const name = sep >= 0 ? aria.slice(0, sep) : (item.textContent || '').trim()
      out.push({ name, status })
    }
    return out
  })
}

/** 主屏系统宫格条目列表（第二个 `role="list"`：宿主系统页 + 宿主系统级服务，
    条目名 = 宿主本地化名，如 zh-CN 下「认证中心 / 运行监控」）。 */
export async function homeSystemCards(): Promise<HomeAppCard[]> {
  return browser.execute(() => {
    const grids = Array.from(document.querySelectorAll('[role="list"]'))
    if (grids.length < 2) return []
    const items = Array.from(grids[1].querySelectorAll('[role="listitem"]'))
    const out: Array<{ name: string; status: string }> = []
    for (const item of items) {
      const nm = item.querySelector('.nm')?.textContent?.trim() || ''
      out.push({ name: nm, status: '' })
    }
    return out
  })
}

/** 主屏是否已渲染（应用网格或系统宫格任一出现卡片） */
export async function waitForHome(timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.waitUntil(
    async () => (await homeAppCards()).length > 0 || (await homeSystemCards()).length > 0,
    {
      timeout,
      interval: 150,
      timeoutMsg: '宿主主屏未渲染（应用网格 / 系统宫格均为空）',
    },
  )
}

/** 回主屏（壳路由 '/'） */
export async function goHome(timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.execute(() => {
    history.pushState(null, '', '/')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await waitForHome(timeout)
}

/**
 * 点主屏应用卡（只点，不等路由）
 *
 * 首次激活可能弹「文件访问授权」（挡住路由切换），需要调用方自己 `allowFsAuthPrompts`
 * 再 `waitForAppRoute`；一般的 app 直接用 `openApp` 省事。
 *
 * @param displayName 应用显示名或候选名（当前语言下的 `nameI18n` / 回退 `name`）
 * @throws 找不到卡片时抛错（fail-visible：静默跳过会把「应用没装上」伪装成「用例通过」）
 */
export async function clickAppCard(
  displayName: AppDisplayName,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  const names = typeof displayName === 'string' ? [displayName] : [...displayName]
  try {
    await browser.waitUntil(
      async () =>
        await browser.execute((candidates: string[]) => {
          const grid = document.querySelector('[role="list"]')
          if (!grid) return false
          const items = Array.from(grid.querySelectorAll('[role="listitem"]'))
          const hit = items.find((el) => {
            const label = el.getAttribute('aria-label') || ''
            const nm = (el.querySelector('.nm')?.textContent || label.split('，')[0] || '').trim()
            return candidates.some((name) => nm === name || label.startsWith(name + '，'))
          }) as HTMLElement | undefined
          if (!hit) return false
          hit.click()
          return true
        }, names),
      {
        timeout,
        interval: 150,
        timeoutMsg: `主屏找不到可点击的应用卡「${names.join(' / ')}」`,
      },
    )
  } catch {
    const cards = await homeAppCards()
    throw new Error(`主屏找不到应用卡「${names.join(' / ')}」。当前主屏卡片：${JSON.stringify(cards)}`)
  }
}

/** 等壳路由离开主屏（应用装载成功的判据） */
export async function waitForAppRoute(
  displayName: AppDisplayName,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  const label = typeof displayName === 'string' ? displayName : displayName.join(' / ')
  await browser.waitUntil(
    async () => {
      const href = await browser.execute(() => window.location.pathname)
      return typeof href === 'string' && href !== '/' && href !== ''
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `点开「${label}」后壳路由未离开主屏（应用可能装载失败）`,
    },
  )
}

/** 点主屏应用卡，打开该 app */
export async function openApp(displayName: AppDisplayName, timeout = DEFAULT_TIMEOUT): Promise<void> {
  await clickAppCard(displayName, timeout)
  await waitForAppRoute(displayName, timeout)
}

/**
 * 点主屏系统宫格条目，打开宿主系统级服务（如 Monitor / Auth Center）
 *
 * @param displayName 系统宫格显示名（宿主本地化名，如 zh-CN 下 `运行监控`）
 * @throws 找不到条目时抛错（fail-visible：静默跳过会把「服务没装上」伪装成「用例通过」）
 */
export async function openSystemApp(displayName: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
  try {
    await browser.waitUntil(
      async () =>
        await browser.execute((name: string) => {
          const grids = Array.from(document.querySelectorAll('[role="list"]'))
          if (grids.length < 2) return false
          const items = Array.from(grids[1].querySelectorAll('[role="listitem"]'))
          const hit = items.find((el) => {
            const nm = (el.querySelector('.nm')?.textContent || '').trim()
            return nm === name
          }) as HTMLElement | undefined
          if (!hit) return false
          hit.click()
          return true
        }, displayName),
      {
        timeout,
        interval: 150,
        timeoutMsg: `主屏系统宫格找不到可点击的「${displayName}」`,
      },
    )
  } catch {
    const cards = await homeSystemCards()
    throw new Error(
      `主屏系统宫格找不到「${displayName}」。当前系统宫格条目：${JSON.stringify(cards)}`,
    )
  }
  await browser.waitUntil(
    async () => {
      const href = await browser.execute(() => window.location.pathname)
      return typeof href === 'string' && href !== '/' && href !== ''
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `点开系统服务「${displayName}」后壳路由未离开主屏（应用可能装载失败）`,
    },
  )
}

/**
 * 经「服务管理」系统页打开服务型应用（monitor / auth-center / net-config 等 L1/L2）
 *
 * 服务入口 2026-11-20 起从主屏宫格收敛到「服务管理」系统页（壳层 ShellHome.vue：
 * 主屏系统宫格只剩宿主系统页卡，不再铺服务宫格）——所以「打开服务」不再是
 * 主屏宫格点卡，而是：进 `/sys/services` → 点服务卡。
 *
 * 前置导航（去服务页）走壳路由直达（同 goHome 的理由：主屏系统宫格卡没有
 * testid，条目名随宿主语言变）；被测交互 = **真实点击**服务卡（testid 稳定，
 * `SysServicesView.vue` 的 `sys-services-card-<pluginId>`）。
 *
 * @param pluginId 服务插件 id（服务卡 testid 键，如 `com.wasmnest.monitor`）
 * @param routePrefix 服务运行面的路由前缀（如 `/monitor`；keepalive 续接上次
 *   路由时同前缀）
 * @throws 服务卡不存在时点名并列出当前服务卡（fail-visible：静默跳过会把
 *   「服务没装上 / 没进服务清单」伪装成「用例通过」）
 */
export async function openServiceApp(
  pluginId: string,
  routePrefix: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  const card = `sys-services-card-${pluginId}`
  // 1) 前置导航：路由直达「服务管理」系统页（壳路由 /sys/<pageId>）
  await browser.execute(() => {
    history.pushState(null, '', '/sys/services')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  // 2) 等服务卡渲染（服务清单随注册表投影异步拉取），失败时点名当前清单
  try {
    await browser.waitUntil(
      async () =>
        await browser.execute(
          (t: string) => document.querySelector(`[data-testid="${t}"]`) !== null,
          card,
        ),
      { timeout, interval: 150 },
    )
  } catch {
    const present = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid^="sys-services-card-"]')).map((el) =>
        el.getAttribute('data-testid'),
      ),
    )
    throw new Error(
      `「服务管理」页找不到服务卡「${card}」（服务可能没装上 / 没进服务清单）。当前服务卡：${JSON.stringify(present)}`,
    )
  }
  // 3) 真实点击服务卡，等壳路由切到服务运行面
  const clicked = await browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`) as HTMLElement | null
    if (!el) return false
    el.click()
    return true
  }, card)
  if (!clicked) {
    throw new Error(`服务卡「${card}」点击失败（步骤 2 已确认存在，此处不可达即壳层异常）`)
  }
  try {
    await browser.waitUntil(
      async () => {
        const path = await browser.execute(() => window.location.pathname)
        return typeof path === 'string' && path.startsWith(routePrefix)
      },
      { timeout, interval: 150 },
    )
  } catch {
    // 路由没切过去 = openApp 的激活链在某步失败（壳层只在 activate 成功后 push）。
    // 点名现场：按钮 disabled 态（busyId 挂起检测）+ history.state + 补点「服务
    // 详情」首按钮（open(app) 直连 handler）再复查路由——区分「handler 没跑」
    // 「激活挂起」「激活失败静默返回」
    const diag = await browser.execute(async (prefix: string, card: string) => {
      const sel = `[data-testid="${card}"]`
      const btnState = () =>
        Array.from(
          document.querySelectorAll(`${sel} button, ${sel} [role="switch"]`),
        ).map((b) => (b as HTMLButtonElement).disabled === true)
      const state = JSON.stringify(history.state)
      const btnBefore = btnState()
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const btnAfter = btnState()
      const actions = document.querySelector(`${sel} .actions, ${sel}`)!
      const firstBtn = actions.querySelector('button') as HTMLElement | null
      firstBtn?.click()
      await new Promise((resolve) => setTimeout(resolve, 2000))
      const view = document.querySelector('[data-testid$="-view"]')
      return {
        pathname: window.location.pathname,
        state,
        btnBefore,
        btnAfter1s5: btnAfter,
        pathnameAfterDetailClick: window.location.pathname,
        targetMounted: !!view,
        viewProbe: view ? view.getAttribute('data-testid') : null,
        bodySnippet: (document.body?.innerText || '').slice(0, 300),
      }
    }, routePrefix, card)
    throw new Error(
      `点开服务卡「${card}」后壳路由未到 ${routePrefix}（服务可能装载失败）。现场：${JSON.stringify(diag)}`,
    )
  }
}

/** 当前壳路由路径 */
export async function currentRoute(): Promise<string> {
  return browser.execute(() => window.location.pathname)
}
