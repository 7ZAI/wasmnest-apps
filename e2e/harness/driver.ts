/**
 * E2E 驱动层 —— 宿主 webview 内的 DOM 操作原语
 *
 * ## 为什么用 `browser.execute` 而不是 `browser.tauri.execute`
 *
 * `browser.tauri.execute` 每次都要走一遍「webview → Rust IPC → webview」的往返，且
 * 它的回调**首参固定是 tauri api 对象**（user args 从第二参起，见 @wdio/tauri-plugin
 * 的 `(${script})(__wdio_tauri, ...__wdio_args)` 包装）。纯 DOM 操作走 WebDriver 原生的
 * `browser.execute`（Execute Script）更短也更快；只有需要「定向到某个窗口」或「调 tauri
 * 命令面」时才用 `browser.tauri.execute`（见 `shell.ts`）。
 *
 * ## 闭包限制（踩过的坑）
 *
 * WebDriver 会把回调 `toString()` 后丢进页面求值：**外层变量一律带不过去**（只有形参能
 * 经 `arguments` 传进来）。所以本文件每个原语都写成「自包含函数 + 形参」，函数体内
 * **不定义具名内部函数**（打包器给具名函数加 `__name` 包装后，那段源码会被原样送进页面
 * → 页面里没有 `__name` → ReferenceError）。需要复用的逻辑请复制粘贴或提升为模块级纯函数。
 *
 * ## 选择器纪律
 *
 * 只认 `data-testid`（应用侧约定，见 `docs/E2E.md`）。宿主壳元素没有 testid，用
 * 「语义属性 + 文本」定位（见 `shell.ts`），不依赖内部 class 名。
 */

/** 默认等待超时（毫秒）——单步交互的合理上限；机器慢时用显式传参放宽 */
export const DEFAULT_TIMEOUT = 10_000

/**
 * 宿主 webview 是否已就绪（前端挂载完成、document 可交互）
 *
 * debug 二进制走 `devUrl`（平台仓 vite dev server）；没起服务时页面是 `about:blank`，
 * 此时任何 DOM 断言都会「假绿」（元素不存在 ≠ 功能坏）。故所有用例前先等这一条。
 */
export async function waitForHostReady(timeout = 30_000): Promise<void> {
  await browser.waitUntil(
    async () => {
      try {
        return await browser.execute(() => {
          if (document.readyState !== 'complete') return false
          if (window.location.href === 'about:blank') return false
          return document.body !== null && document.body.childElementCount > 0
        })
      } catch {
        // 页面还没建好时 execute 会抛（无 browsing context）——当作「还没就绪」
        return false
      }
    },
    {
      timeout,
      interval: 250,
      timeoutMsg:
        '宿主 webview 未就绪（页面空白）。检查：平台仓 vite dev server 是否在 1420 端口；' +
        'debug 二进制走 devUrl，不启 dev server 时页面是 about:blank。',
    },
  )
}

/** 元素是否存在（不关心可见性） */
export function exists(testid: string): Promise<boolean> {
  return browser.execute(
    (t: string) => document.querySelector(`[data-testid="${t}"]`) !== null,
    testid,
  )
}

/**
 * 元素是否可见
 *
 * 判定 = 存在 + 非 `display:none` / `visibility:hidden` + 有布局盒（`getClientRects()`
 * 非空）。只看「存在」会把过渡退场中的旧面板算成可见，分区切换类断言必须用可见性。
 */
export function visible(testid: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`)
    if (!el) return false
    const style = window.getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    return el.getClientRects().length > 0
  }, testid)
}

/** 等待元素存在且解除禁用 */
export async function waitForEnabled(testid: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.waitUntil(async () => (await exists(testid)) && !(await isDisabled(testid)), {
    timeout,
    interval: 120,
    timeoutMsg: `等待元素可用超时：[data-testid="${testid}"]`,
  })
}

/** 等待元素存在且进入禁用态 */
export async function waitForDisabled(testid: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.waitUntil(async () => (await exists(testid)) && (await isDisabled(testid)), {
    timeout,
    interval: 120,
    timeoutMsg: `等待元素禁用超时：[data-testid="${testid}"]`,
  })
}

/** 等待表单控件值等于给定值（v-model 异步更新） */
export async function waitForValue(
  testid: string,
  expected: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(async () => (await value(testid)) === expected, {
    timeout,
    interval: 120,
    timeoutMsg: `等待输入值超时：[data-testid="${testid}"] 期望「${expected}」`,
  })
}

/** 元素文本（trim 后；不存在返回 null） */
export function text(testid: string): Promise<string | null> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`)
    return el ? (el.textContent || '').trim() : null
  }, testid)
}

/** 同 testid 的全部元素文本（列表） */
export function texts(testid: string): Promise<string[]> {
  return browser.execute((t: string) => {
    const els = Array.from(document.querySelectorAll(`[data-testid="${t}"]`))
    return els.map((el) => (el.textContent || '').trim())
  }, testid)
}

/** 元素属性值（不存在返回 null） */
export function attr(testid: string, name: string): Promise<string | null> {
  return browser.execute(
    (t: string, n: string) => {
      const el = document.querySelector(`[data-testid="${t}"]`)
      return el ? el.getAttribute(n) : null
    },
    testid,
    name,
  )
}

/** 表单控件当前值（读 DOM property；`attr` 读不到 v-model 的 value）
 *
 * 与 `typeInto` 同一兼容口径：testid 可能落在原生 input 上，也可能落在自绘控件
 * （NumberField / TextInput）的**字段容器**上——后者向内找真正的输入元素。
 * 否则 `value()` 对容器 testid 永远返回 null（2026-11-05 E2E 实测：SDK
 * NumberField 的 testid 落在根 div 上，服务页端口断言因此失败）。
 */
export function value(testid: string): Promise<string | null> {
  return browser.execute((t: string) => {
    const root = document.querySelector(`[data-testid="${t}"]`) as
      (HTMLElement & { value?: string }) | null
    if (!root) return null
    const el = (root.matches('input, textarea') ? root : root.querySelector('input, textarea')) as
      (HTMLElement & { value?: string }) | null
    return el && typeof el.value === 'string' ? el.value : null
  }, testid)
}

/** 写表单值并派发 input 事件（模拟用户输入，供 v-model 接收） */
export function setValue(testid: string, next: string): Promise<boolean> {
  return browser.execute(
    (t: string, v: string) => {
      const el = document.querySelector(`[data-testid="${t}"]`) as
        (HTMLElement & { value?: string }) | null
      if (!el) return false
      el.value = v
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    },
    testid,
    next,
  )
}

/** 同 testid 的元素个数 */
export function count(testid: string): Promise<number> {
  return browser.execute(
    (t: string) => document.querySelectorAll(`[data-testid="${t}"]`).length,
    testid,
  )
}

/**
 * 元素是否处于禁用态（读 DOM 属性 `disabled`，不是属性存在性）
 *
 * 「按钮存在但禁用」与「按钮不存在」是两种不同的产品状态（授权门控 / 未安装无该动作），
 * 断言时必须分开，故单列一个原语。
 */
export function isDisabled(testid: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`) as
      (HTMLElement & { disabled?: boolean }) | null
    return el ? el.disabled === true : false
  }, testid)
}

/**
 * 点击元素（真实 click 事件，冒泡）
 *
 * 走 `HTMLElement.click()` 而非合成 MouseEvent：与用户真点同路径，且 `disabled` 按钮
 * 天然点不动（合成事件会绕过 disabled，测不出「按钮禁用」这类真实约束）。
 *
 * @returns 是否找到并点击了元素
 */
export function click(testid: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`) as HTMLElement | null
    if (!el) return false
    el.click()
    return true
  }, testid)
}

/** 按「选择器 + 精确文本」点击（宿主壳元素没有 testid 时的兜底定位） */
export function clickByText(selector: string, needle: string): Promise<boolean> {
  return browser.execute(
    (sel: string, txt: string) => {
      const els = Array.from(document.querySelectorAll(sel))
      const hit = els.find((el) => (el.textContent || '').trim() === txt) as HTMLElement | undefined
      if (!hit) return false
      hit.click()
      return true
    },
    selector,
    needle,
  )
}

/**
 * 向输入框写入文本（先清空，再赋值 + 派发 input 事件）
 *
 * 没有走键盘事件：桌面 WebDriver 的 `elementSendKeys` 要先按 testid 找元素再转发，
 * 而本套件所有原语都走 `browser.execute`（见文件头「为什么用 browser.execute」）。
 * 赋值 + `input` 事件是 Vue `v-model` 的实际监听路径，行为等价；代价是不覆盖
 * 「真实键盘管线」（IME / 组合输入）——那类问题归终端域的单测与真机验证。
 *
 * 兼容两种 testid 落点：直接落在 `<input>` 上（原生输入），或落在**字段容器**上
 * （TextInput / Select 这类自绘控件把 testid 放在 .form-group 上）——后者向内找
 * 真正的输入元素，否则赋值会落到 div 上、v-model 收不到。
 *
 * @returns 是否找到输入元素
 */
export function typeInto(testid: string, value: string): Promise<boolean> {
  return browser.execute(
    (t: string, v: string) => {
      const root = document.querySelector(`[data-testid="${t}"]`)
      if (!root) return false
      const el = (
        root.matches('input, textarea') ? root : root.querySelector('input, textarea')
      ) as (HTMLElement & { value?: string }) | null
      if (!el) return false
      el.focus()
      el.value = v
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    },
    testid,
    value,
  )
}

/** 点击 `[data-testid][data-*="value"]` 的单个元素（列表项按业务键定位） */
export function clickByData(testid: string, name: string, expected: string): Promise<boolean> {
  return browser.execute(
    (t: string, n: string, v: string) => {
      const el = document.querySelector(
        `[data-testid="${t}"][${n}="${CSS.escape(v)}"]`,
      ) as HTMLElement | null
      if (!el) return false
      el.click()
      return true
    },
    testid,
    name,
    expected,
  )
}

/** 等待元素出现且可见 */
export async function waitFor(testid: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.waitUntil(() => visible(testid), {
    timeout,
    interval: 120,
    timeoutMsg: `等待元素出现且可见超时：[data-testid="${testid}"]`,
  })
}

/** 等待元素消失或不可见 */
export async function waitGone(testid: string, timeout = DEFAULT_TIMEOUT): Promise<void> {
  await browser.waitUntil(async () => !(await visible(testid)), {
    timeout,
    interval: 120,
    timeoutMsg: `等待元素消失超时：[data-testid="${testid}"]`,
  })
}

/** 等待同 testid 的元素个数达到至少 n（列表新增类判据：库里有历史行时不能只看「存在」） */
export async function waitForCount(
  testid: string,
  atLeast: number,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(async () => (await count(testid)) >= atLeast, {
    timeout,
    interval: 120,
    timeoutMsg: `等待元素数量 ≥ ${atLeast} 超时：[data-testid="${testid}"]`,
  })
}

/**
 * 等待同 testid 里文本包含 needle 的元素出现且可见
 *
 * 列表数据是异步取的：`waitFor('projects-view')` 只证明壳在，卡片可能还在加载。
 * 按「目标条目本身」等待，避免在加载帧上点到空；也避免把「还在加载」误判成
 * 「没有该项目」而重复创建。
 */
export async function waitForContaining(
  testid: string,
  needle: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(
    async () =>
      await browser.execute(
        (t: string, n: string) => {
          const els = Array.from(document.querySelectorAll(`[data-testid="${t}"]`)) as HTMLElement[]
          return els.some((el) => {
            if (!(el.textContent || '').includes(n)) return false
            const style = window.getComputedStyle(el)
            if (style.display === 'none' || style.visibility === 'hidden') return false
            return el.getClientRects().length > 0
          })
        },
        testid,
        needle,
      ),
    {
      timeout,
      interval: 150,
      timeoutMsg: `等待列表项包含「${needle}」超时：[data-testid="${testid}"]`,
    },
  )
}

/** 等待元素文本包含子串 */
export async function waitForText(
  testid: string,
  needle: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(
    async () => {
      const t = await text(testid)
      return t !== null && t.includes(needle)
    },
    {
      timeout,
      interval: 150,
      timeoutMsg: `等待文本包含「${needle}」超时：[data-testid="${testid}"]`,
    },
  )
}

/** 等待元素文本等于给定值 */
export async function waitForTextEquals(
  testid: string,
  expected: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(async () => (await text(testid)) === expected, {
    timeout,
    interval: 120,
    timeoutMsg: `等待文本超时：[data-testid="${testid}"] 期望「${expected}」`,
  })
}

/** 等待元素属性等于给定值（状态位断言用，不等固定 sleep） */
export async function waitForAttr(
  testid: string,
  name: string,
  expected: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(async () => (await attr(testid, name)) === expected, {
    timeout,
    interval: 120,
    timeoutMsg: `等待属性超时：[data-testid="${testid}"][${name}] 期望「${expected}」`,
  })
}

/** 等待元素属性消失（如 details 收起后 `open` 不再存在） */
export async function waitForAttrGone(
  testid: string,
  name: string,
  timeout = DEFAULT_TIMEOUT,
): Promise<void> {
  await browser.waitUntil(async () => (await attr(testid, name)) === null, {
    timeout,
    interval: 120,
    timeoutMsg: `等待属性消失超时：[data-testid="${testid}"][${name}]`,
  })
}

/** 页面正文文本（断言用兜底：某段文案出现了没） */
export function bodyText(): Promise<string> {
  return browser.execute(() => (document.body ? document.body.innerText : ''))
}

/**
 * 宿主 fs 授权弹窗的「允许本次」按钮
 *
 * 宿主弹窗（平台仓 `FsAuthDialog.vue`）只给「以后都拒绝」挂了 testid，允许按钮
 * 是页脚最后一个按钮；按这个结构定位，不依赖宿主文案语言。
 */
export async function allowFsAuthIfPresent(): Promise<boolean> {
  return browser.execute(() => {
    const denyAlways = document.querySelector('[data-testid="fs-auth-deny-always"]')
    const footer = denyAlways?.parentElement
    const buttons = footer ? Array.from(footer.querySelectorAll('button')) : []
    const allow = buttons[buttons.length - 1] as HTMLButtonElement | undefined
    if (!allow) return false
    allow.click()
    return true
  })
}

/**
 * 宿主网络出站授权弹窗的「拒绝」按钮（本轮放行，不落记录）
 *
 * 宿主弹窗（平台仓 `NetworkAuthDialog.vue`）没有 `data-testid`，且三条决定带本地化
 * 文案。定位靠**结构 + 语言无关的 origin 文本**（弹窗主体展示归一化 origin，必含
 * `://`），再点页脚中间那个按钮（固定顺序：以后都拒绝 / 拒绝 / 允许）。
 *
 * @returns 是否真的点到了（没有弹窗返回 false，调用方据此走无授权分支）
 */
export async function denyNetworkAuthIfPresent(): Promise<boolean> {
  return browser.execute(() => {
    const dialogs = Array.from(document.querySelectorAll('div[class*="z-[9999]"]'))
    const hit = dialogs.find((el) => (el.textContent || '').includes('://'))
    if (!hit) return false
    const buttons = Array.from(hit.querySelectorAll('button'))
    const deny = buttons[1] as HTMLButtonElement | undefined
    if (!deny) return false
    deny.click()
    return true
  })
}

/** 等网络授权弹窗出现并拒绝（最多等 timeout；超时返回 false，不 sleep 赌时序） */
export async function denyNetworkAuthPrompt(timeout = 5_000): Promise<boolean> {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await denyNetworkAuthIfPresent()) return true
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
  return false
}

/** 同 testid 全部元素某属性的值（列表；不存在元素返回 null） */
export function attrs(testid: string, name: string): Promise<(string | null)[]> {
  return browser.execute(
    (t: string, n: string) =>
      Array.from(document.querySelectorAll(`[data-testid="${t}"]`)).map((el) => el.getAttribute(n)),
    testid,
    name,
  )
}

/** 点第 index 个同 testid 元素（列表切换类断言） */
export function clickNth(testid: string, index: number): Promise<boolean> {
  return browser.execute(
    (t: string, i: number) => {
      const el = document.querySelectorAll(`[data-testid="${t}"]`)[i] as HTMLElement | undefined
      if (!el) return false
      el.click()
      return true
    },
    testid,
    index,
  )
}

/** 点同 testid 里文本包含 needle 的元素（卡片按路径/名称定位） */
export function clickContaining(testid: string, needle: string): Promise<boolean> {
  return browser.execute(
    (t: string, n: string) => {
      const els = Array.from(document.querySelectorAll(`[data-testid="${t}"]`)) as HTMLElement[]
      const hit = els.find((el) => (el.textContent || '').includes(n))
      if (!hit) return false
      hit.click()
      return true
    },
    testid,
    needle,
  )
}

/**
 * 在文本包含 needle 的容器内点击指定 testid 的后代
 *
 * 用于「项目卡里的次级按钮」这类场景：卡片有多个同 testid 实例，必须先按路径
 * 找到目标卡片，再点卡片内的动作按钮。
 */
export function clickWithin(
  containerTestid: string,
  needle: string,
  targetTestid: string,
): Promise<boolean> {
  return browser.execute(
    (c: string, n: string, t: string) => {
      const containers = Array.from(
        document.querySelectorAll(`[data-testid="${c}"]`),
      ) as HTMLElement[]
      const container = containers.find((el) => (el.textContent || '').includes(n))
      const target = container?.querySelector(`[data-testid="${t}"]`) as HTMLElement | null
      if (!target) return false
      target.click()
      return true
    },
    containerTestid,
    needle,
    targetTestid,
  )
}

/**
 * 在元素上派发右键菜单事件
 *
 * WebDriver 的 `element.click({ button: 'right' })` 在 WebKitWebDriver 下不稳定，
 * 这里直接派发 `contextmenu`（应用只监听这个事件），坐标取元素左上角附近。
 */
export function rightClick(testid: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`) as HTMLElement | null
    if (!el) return false
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + Math.min(24, Math.max(1, rect.width / 2)),
        clientY: rect.top + Math.min(16, Math.max(1, rect.height / 2)),
      }),
    )
    return true
  }, testid)
}

/** 右键同 testid 里某属性等于 value 的元素（列表按业务键定位） */
export function rightClickByData(testid: string, name: string, expected: string): Promise<boolean> {
  return browser.execute(
    (t: string, n: string, v: string) => {
      const el = document.querySelector(
        `[data-testid="${t}"][${n}="${CSS.escape(v)}"]`,
      ) as HTMLElement | null
      if (!el) return false
      const rect = el.getBoundingClientRect()
      el.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: rect.left + Math.min(24, Math.max(1, rect.width / 2)),
          clientY: rect.top + Math.min(16, Math.max(1, rect.height / 2)),
        }),
      )
      return true
    },
    testid,
    name,
    expected,
  )
}

/** 右键某个分屏侧的第一个标签（标签菜单作用于触发侧） */
export function rightClickInPane(pane: string): Promise<boolean> {
  return browser.execute((p: string) => {
    const el = document.querySelector(
      `[data-testid="file-split-pane"][data-pane="${p}"] [data-testid="file-tab"]`,
    ) as HTMLElement | null
    if (!el) return false
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + Math.min(24, Math.max(1, rect.width / 2)),
        clientY: rect.top + Math.min(16, Math.max(1, rect.height / 2)),
      }),
    )
    return true
  }, pane)
}

/** 聚焦元素后按 Shift+F10 打开右键菜单（键盘可达路径） */
export function contextMenuKey(testid: string): Promise<boolean> {
  return browser.execute((t: string) => {
    const el = document.querySelector(`[data-testid="${t}"]`) as HTMLElement | null
    if (!el) return false
    el.focus()
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F10',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    return true
  }, testid)
}

/**
 * 终端真实字节（经 app 暴露的只读 xterm buffer 句柄；WebGL 画布读不到 DOM 文本）
 *
 * 句柄由 `TerminalPreview.vue` 在建立终端时挂到 `window.__bedcodeTerminalText`，
 * 卸载时移除；无句柄（终端未挂载）返回空串。
 */
export function terminalBufferText(): Promise<string> {
  return browser.execute(() => {
    const fn = (window as unknown as { __bedcodeTerminalText?: () => string }).__bedcodeTerminalText
    return fn ? fn() : ''
  })
}

/** 等终端 buffer 出现真实输出（PTY 有字节） */
export async function waitForTerminalOutput(timeout = 15_000): Promise<string> {
  let last = ''
  await browser.waitUntil(
    async () => {
      last = await terminalBufferText()
      return last.trim().length > 0
    },
    { timeout, interval: 200, timeoutMsg: '终端 buffer 超时仍无输出（PTY 无字节）' },
  )
  return last
}

/**
 * 处理建项目 / run.start 触发的宿主 fs 授权弹窗
 *
 * 建项目会一次性申请运行面路径；首次在项目目录部署 agent 原生扩展要读插件
 * 资源模板（`fs_read`），宿主按未授权路径弹窗并最多等 30s；真实用户会点「允许」，
 * E2E 也走 UI，不预置授权记录。没有弹窗（已授权路径）时最多等 2.5s 就返回 0，
 * 不拖慢常规用例。
 */
export async function allowFsAuthPrompts(idle = 800, timeout = 8000): Promise<number> {
  const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const firstSeenDeadline = Date.now() + 2500
  while (Date.now() < firstSeenDeadline) {
    if (await allowFsAuthIfPresent()) break
    await delay(120)
  }
  const first = Date.now() < firstSeenDeadline
  if (!first) return 0

  let granted = 1
  let lastSeen = Date.now()
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    await delay(120)
    if (await allowFsAuthIfPresent()) {
      granted += 1
      lastSeen = Date.now()
    } else if (Date.now() - lastSeen >= idle) {
      break
    }
  }
  return granted
}
