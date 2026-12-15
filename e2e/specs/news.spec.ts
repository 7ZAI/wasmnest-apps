/**
 * News 桌面端 E2E —— 真实宿主里挂载真实 wasm app 后，脚本驱动界面做功能测试
 *
 * 跑法（应用仓根；`--isolate` 让源 / 抓取记录不写进真实用户数据目录）：
 *   WASMNEST_PLATFORM_ROOT=<含 /news 路由的平台树> \
 *     node scripts/e2e.mjs --app news --isolate --host-mode cargo
 * （packed 模式也可，但宿主产物需含 news 路由：`--host <宿主目录>`）
 *
 * 判据纪律（docs/E2E.md §6）：
 * - 不依赖机器状态：本机有没有历史条目、网络通不通都不该让用例变红。卡片流只断言
 *   「显性状态」（有列表 / 有空态），详情类用例按两分支写全。
 * - 文案断言跨语言：需要文案时取 i18n 取值域，不锁中文。
 * - 等状态不 sleep：一律等 `data-*` / `aria-*` 翻转。
 *
 * 真实网络抓取（刷新全部拿真实条目、跨源合并、授权源、AI 摘要）不在本套件内：
 * 它们依赖外网与凭据，按 `docs/verification/news.md` 的人工步骤验证。套件内的
 * 网络面只覆盖「失败可见性」——首屏补抓与手动重试引起的宿主授权询问一律拒绝，
 * 请求立即失败而不依赖外网（也顺带验证 net.denied / net.failed 的上屏路径）。
 */
import {
  attr,
  click,
  denyNetworkAuthIfPresent,
  denyNetworkAuthPrompt,
  exists,
  isDisabled,
  typeInto,
  value,
  visible,
  waitFor,
  waitForAttr,
  waitForEnabled,
  waitForHostReady,
  waitForText,
  waitGone,
} from '../harness/driver'
import { expectEqual } from '../harness/expect'
import { goHome } from '../harness/shell'
import {
  APP_NAME,
  APP_NAME_ALIASES,
  addCircle,
  addRssSource,
  circleChip,
  closeSettings,
  drainNetworkPrompts,
  ensureFeedView,
  firstItemTestId,
  hasText,
  hotProviderChip,
  isViewSelected,
  itemCount,
  labelSet,
  openNews,
  openReaderSettings,
  openReaderSettingsFromFailure,
  openSelect,
  openSettings,
  openSettingsTab,
  openTrending,
  pickSelectOption,
  quotaInputValue,
  quotaNewText,
  quotaSettingsInputCount,
  readerEnabledState,
  readerSettingsWarningVisible,
  selectCircleChip,
  setQuotaInput,
  setReaderEnabled,
  SETTINGS_TABS,
  settingsPane,
  settingsTab,
  sourceError,
  sourceNames,
  switchView,
  VIEW_KEYS,
  viewTab,
  waitForFeedState,
  waitForItems,
  waitForSourceEnabled,
} from '../pages/news'

/** 每次运行用不同地址：非隔离模式下重复添加也不会被「URL 已存在」挡住 */
const RUN = Date.now()

/** 首屏归一：壳只 detach 不销毁实例，上一用例停在设置页 / 详情 / 非今日视图都会带回来 */
async function resetToFeed(): Promise<void> {
  // 上一用例若在授权窗前失败，弹窗是 Teleport 到 body 的独立层，会跨路由残留：先清掉
  await denyNetworkAuthIfPresent()
  await ensureFeedView()
  if (await exists('news-banner')) {
    await click('news-banner-dismiss')
    await waitGone('news-banner')
  }
}

/**
 * 等阅读失败态：有授权询问就拒绝，没有则等失败记录或请求返回
 *
 * 失败记录会保留 10 分钟，后续用例可能直接命中失败态而不弹窗；这里两种都收。
 */
async function settleReaderFailure(): Promise<void> {
  await browser.waitUntil(
    async () => {
      if (await denyNetworkAuthIfPresent()) return false
      return exists('news-reader-error')
    },
    { timeout: 60_000, interval: 200, timeoutMsg: '阅读失败态未出现' },
  )
}

/** 浏览器内派发 Esc（与真实键盘同一事件面，不依赖 WebDriver 键盘布局）。 */
async function pressEscape(): Promise<void> {
  await browser.execute(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
}

/** 点平台壳的导航返回按钮（中文 / 英文两种 aria-label，禁用态不点）。 */
function clickPlatformBack(): Promise<boolean> {
  return browser.execute(() => {
    const labels = ['返回', 'Back']
    const buttons = Array.from(document.querySelectorAll('button[aria-label]'))
    for (const label of labels) {
      const hit = buttons.find(
        (el) => el.getAttribute('aria-label') === label && !(el as HTMLButtonElement).disabled,
      ) as HTMLButtonElement | undefined
      if (hit) {
        hit.click()
        return true
      }
    }
    return false
  })
}

function activeTestId(): Promise<string | null> {
  return browser.execute(() => document.activeElement?.getAttribute('data-testid') ?? null)
}

function activeNewsItemId(): Promise<string | null> {
  return browser.execute(() => document.activeElement?.getAttribute('data-news-item') ?? null)
}

describe('News（桌面端 · 宿主内挂载）', () => {
  beforeEach(async () => {
    await waitForHostReady()
    await openNews()
    await resetToFeed()
  })

  it('主屏可进入：三分段与工具栏就位，默认落在今日', async () => {
    expectEqual(await visible('news-view'), true, '应用根可见')
    expectEqual(await visible('news-feed'), true, '卡片流可见')
    for (const key of VIEW_KEYS) {
      expectEqual(await exists(viewTab(key)), true, `分段 ${key} 在场`)
    }
    expectEqual(await isViewSelected('today'), true, '默认选中今日')
    expectEqual(await exists('news-refresh'), true, '刷新入口在场')
    expectEqual(await exists('news-mark-all-read'), false, '全部已读入口已移除')
    expectEqual(await exists('news-open-settings'), true, '设置入口在场')
    expectEqual(await exists('news-error'), false, '首屏没有错误 banner')
  })

  it('热榜：平台芯片在场；取数被拒时显性失败，不退化成空榜', async () => {
    await openTrending()
    // 首屏补抓在隔离新库里串行跑完全部内置源（网络授权被拒也要逐个走宿主 IPC），
    // 热榜清单命令会排在它后面；这里按真实队列时长等待，不把等待慢判成功能坏。
    await waitFor(hotProviderChip('zhihu'), 60_000)
    for (const id of [
      'weibo',
      'douyin',
      'xiaohongshu',
      'zhihu',
      'bilibili',
      'baidu',
      'toutiao',
      'v2ex',
      'juejin',
      'thepaper',
      'sspai',
      'x',
      'instagram',
      'youtube',
    ]) {
      expectEqual(await exists(hotProviderChip(id)), true, `热榜芯片 ${id} 在场`)
    }

    // 取数可能触发宿主授权询问：一律拒绝；最终必须收敛到列表 / 空态 / 失败之一。
    await browser.waitUntil(
      async () => {
        if (await denyNetworkAuthIfPresent()) return false
        return (
          (await exists('news-hot-list')) ||
          (await exists('news-hot-empty')) ||
          (await exists('news-hot-error'))
        )
      },
      { timeout: 60_000, interval: 200, timeoutMsg: '热榜未收敛到可判定状态' },
    )
    if (await exists('news-hot-error')) {
      expectEqual(await exists('news-hot-retry'), true, '失败态给出重试入口')
    }

    // 登录态平台在未配置凭据时必须显性提示，不发请求、不显示空榜。
    await click(hotProviderChip('weibo'))
    await waitFor('news-hot-error')
    await waitForAttr('news-hot-error', 'data-news-hot-auth-required', 'true')
    expectEqual(await exists('news-hot-open-settings'), true, '登录态平台给出去设置入口')
  })

  it('配额条：今日视图可见 X/Y，收藏视图不渲染', async () => {
    await waitFor('news-quota-bar')
    expectEqual(await visible('news-quota-bar'), true, '今日视图配额条可见')
    const quota = await quotaNewText()
    expectEqual(/\d+\/\d+/.test(quota), true, `今日新增应形如 X/Y（实际 ${quota}）`)

    await switchView('saved')
    expectEqual(await exists('news-quota-bar'), false, '收藏视图不渲染配额条')
    await switchView('today')
    expectEqual(await visible('news-quota-bar'), true, '回到今日后配额条恢复')
  })

  it('设置 → 数据：配额可编辑并保存', async () => {
    await openSettings()
    await openSettingsTab('data')
    await waitFor('news-quota-settings')
    expectEqual(await visible('news-quota-settings'), true, '配额区可见')
    expectEqual(await quotaSettingsInputCount(), 4, '配额区提供四个数字输入')
    expectEqual(await quotaInputValue('ingestDailyLimit'), '200', '默认每日入库上限为 200')

    await setQuotaInput('ingestDailyLimit', '300')
    await waitForEnabled('news-quota-save')
    await click('news-quota-save')
    // 首次进入隔离环境的后台补抓可能仍在占用插件线程，保存排队等它结束。
    await waitFor('news-toast', 60_000)
    expectEqual(await quotaInputValue('ingestDailyLimit'), '300', '保存后回填新值')

    await click('news-quota-reset')
    await waitForEnabled('news-quota-save')
    await click('news-quota-save')
    await waitFor('news-toast', 60_000)
    await closeSettings()
  })

  it('设置 → 关于：应用信息与版本徽章可见', async () => {
    await openSettings()
    await openSettingsTab('about')
    await waitFor('news-settings-pane-about')
    expectEqual(await visible('news-about-version'), true, '关于页显示版本徽章')
    expectEqual(await hasText('news-settings-pane-about'), true, '关于页文案非空')
    await closeSettings()
  })

  it('分段切换：aria-selected 翻转，今日页呈现圈子筛选 chips', async () => {
    // 圈子筛选是今日页内的 chip 组，不占用独立分段，也不改变今日的选中态。
    await waitFor('news-chip-all')
    expectEqual(await visible('news-chip-all'), true, '今日页圈子筛选 chip 在场')
    expectEqual(await isViewSelected('today'), true, '圈子筛选不切走今日')

    await switchView('saved')
    expectEqual(await isViewSelected('saved'), true, '收藏被选中')
    expectEqual(await isViewSelected('today'), false, '今日解除选中')
    // 收藏空态与列表都是显性状态，不允许「无解释空白」
    const state = await waitForFeedState()
    expectEqual(state === 'cards' || state === 'empty', true, `收藏视图有显性状态（实际 ${state}）`)

    await switchView('today')
    expectEqual(await isViewSelected('today'), true, '回到今日')
  })

  it('卡片流状态明确：空态入口直达设置；有条目时列表可见', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '空态可见')
      await click('news-empty-add')
      await waitFor('news-page-settings')
      expectEqual(await visible('news-settings'), true, '空态入口打开设置页')
      await closeSettings()
    } else {
      expectEqual(await visible('news-cards'), true, '条目列表可见')
      expectEqual(await visible('news-empty'), false, '有条目时不显示空态')
    }
  })

  it('设置页：整页展示六个页签，可返回卡片流', async () => {
    await openSettings()
    expectEqual(await exists('news-view-today'), false, '设置页不保留主视图标签')
    expectEqual(await visible('news-settings'), true, '设置根可见')
    for (const key of SETTINGS_TABS) {
      expectEqual(await exists(settingsTab(key)), true, `页签 ${key} 在场`)
      await openSettingsTab(key)
      expectEqual(await visible(settingsPane(key)), true, `面板 ${key} 可见`)
    }
    await closeSettings()
    expectEqual(await visible('news-feed'), true, '返回设置后回到卡片流')
    expectEqual(await exists('news-view-today'), true, '主视图标签恢复')
  })

  it('源管理：新增 RSS 源 → 停用 → 启用 → 改权重；重复 URL 被表单拦下', async () => {
    await openSettings()
    await openSettingsTab('sources')

    const name = `E2E Feed ${RUN}`
    const url = `https://example.com/e2e-${RUN}.xml`
    const id = await addRssSource(name, url)
    expectEqual(await visible(`news-source-${id}`), true, '新源出现在列表')
    expectEqual(await attr(`news-source-${id}`, 'data-news-enabled'), 'true', '新源默认启用')

    await click(`news-source-toggle-${id}`)
    await waitForSourceEnabled(id, false)
    expectEqual(await attr(`news-source-${id}`, 'data-news-enabled'), 'false', '停用后状态位翻转')

    await click(`news-source-toggle-${id}`)
    await waitForSourceEnabled(id, true)
    expectEqual(await attr(`news-source-${id}`, 'data-news-enabled'), 'true', '再次启用后恢复')

    // 编辑权重：弹窗回填后保存，列表行显示新权重（数值跨语言，断言可读）
    await click(`news-source-edit-${id}`)
    await waitFor('news-source-dialog')
    await waitFor('news-source-form')
    await typeInto('news-source-weight', '1.7')
    await click('news-source-save')
    await waitGone('news-source-form')
    await waitGone('news-source-dialog')
    await waitForText(`news-source-${id}`, '1.7')

    // 重复 URL：真正填同一个地址 + 不同名称提交，本地校验拦下且不落库
    await click('news-add-source')
    await waitFor('news-source-dialog')
    await waitFor('news-source-form')
    await typeInto('news-source-name', `${name} dup`)
    await openSelect('news-source-kind')
    await pickSelectOption(labelSet('news.settings.sources.kind.rss'))
    await typeInto('news-source-url', url)
    await click('news-source-save')
    await waitFor('news-source-form-error')
    expectEqual(await hasText('news-source-form-error'), true, '重复 URL 有可读报错')
    await click('news-source-cancel')
    await waitGone('news-source-form')
    await waitGone('news-source-dialog')
    const names = await sourceNames()
    expectEqual(
      names.filter((row) => row.includes(name)).length,
      1,
      '重复提交后列表里仍只有一条该源',
    )
    expectEqual(await visible(sourceError(id)), false, '重复提交没有改动已有源')
  })

  it('实验性源：选 x-graphql 出现凭据入口；保存凭据后列表显示掩码', async () => {
    await openSettings()
    await openSettingsTab('sources')

    await click('news-add-source')
    await waitFor('news-source-dialog')
    await waitFor('news-source-form')
    expectEqual(await exists('news-source-credential'), false, 'rss 源不需要凭据下拉')
    // 宿主共享 Select：选中实验性种类会触发 needsCredential
    await openSelect('news-source-kind')
    await pickSelectOption(labelSet('news.settings.sources.kind.x-graphql'))
    await waitFor('news-source-credential')
    await click('news-source-cancel')
    await waitGone('news-source-form')
    await waitGone('news-source-dialog')

    const label = `E2E Credential ${RUN}`
    await click('news-add-credential')
    await waitFor('news-credential-form')
    await browser.execute((text: string) => {
      const root = document.querySelector('[data-testid="news-credential-form"]')
      const labelInput = root?.querySelector(
        '[data-testid="news-credential-label"]',
      ) as HTMLInputElement | null
      const cookieInput = root?.querySelector(
        '[data-testid="news-credential-cookie"]',
      ) as HTMLInputElement | null
      if (!labelInput || !cookieInput) return
      labelInput.value = text
      labelInput.dispatchEvent(new Event('input', { bubbles: true }))
      cookieInput.value = 'e2e-cookie-not-a-real-secret'
      cookieInput.dispatchEvent(new Event('input', { bubbles: true }))
    }, label)
    await click('news-credential-save')
    await waitGone('news-credential-form')
    await waitFor('news-credential-list')
    expectEqual(
      await browser.execute(() => {
        const list = document.querySelector('[data-testid="news-credential-list"]')
        return (list?.textContent || '').includes('···')
      }),
      true,
      '凭据列表只显示掩码（含省略号），不回显明文',
    )
  })

  it('失败可见性：不可达源刷新失败 → 错误分类上屏，抓取记录落一行', async function () {
    this.timeout(120_000)
    await openSettings()
    await openSettingsTab('sources')

    const name = `E2E Broken ${RUN}`
    const id = await addRssSource(name, `https://news-e2e.invalid/feed-${RUN}.xml`)

    await click(`news-source-retry-${id}`)
    // 首次访问新 origin 会弹宿主网络授权窗；拒绝后宿主回 net.denied，界面照样要标红。
    // 没有弹窗（已授权 / 无头策略）时请求会自己失败，两条路径都必须落到错误分类上。
    await denyNetworkAuthPrompt(8_000)

    await waitFor(sourceError(id), 60_000)
    expectEqual(await hasText(sourceError(id)), true, '错误分类有可读文案')
    expectEqual(
      ['true', 'false'].includes((await attr(`news-source-${id}`, 'data-news-failing')) ?? ''),
      true,
      '失败状态位存在（一次失败不标红，状态位必须是显性值）',
    )

    await openSettingsTab('log')
    await waitFor('news-log-table')
    // 只断言「有行」不够：首屏补抓的失败也会落行。这里点名本次构造的源，
    // 证明失败记录确实对应这次重试（失败也记账，不静默）。
    expectEqual(
      await browser.execute((needle: string) => {
        const table = document.querySelector('[data-testid="news-log-table"]')
        return (table?.textContent || '').includes(needle)
      }, name),
      true,
      '抓取记录里有该源的失败行',
    )
  })

  it('AI 摘要默认关闭：开关未勾选、入口禁用、提示先开启', async () => {
    await openSettings()
    await openSettingsTab('ai')
    expectEqual(await attr('news-ai-enabled', 'checked'), null, 'AI 开关默认未勾选')
    expectEqual(await visible('news-ai-disabled'), true, '未开启提示可见')
    expectEqual(await isDisabled('news-ai-summarize'), true, '摘要入口禁用')
  })

  it('数据页：自启只读展示；导出 JSON 成功且不含凭据字段', async () => {
    await openSettings()
    await openSettingsTab('data')

    await waitFor('news-autostart')
    expectEqual(await hasText('news-autostart'), true, '自启状态有只读文案')

    await waitForEnabled('news-export')
    await click('news-export')
    await waitFor('news-export-json')
    const json = (await value('news-export-json')) ?? ''
    expectEqual(json.length > 0, true, '导出文本非空')
    const parsed = JSON.parse(json) as Record<string, unknown>
    expectEqual(
      Object.prototype.hasOwnProperty.call(parsed, 'credentials'),
      false,
      '导出不含凭据表',
    )
    expectEqual(json.includes('secret'), false, '导出不含 secret 字段')
  })

  it('news-reader-01 默认开启：RSS 条目自动读正文，非 RSS 保留阅读入口', async function () {
    this.timeout(120_000)
    await openReaderSettings()
    expectEqual(await visible('news-reader-settings'), true, '数据页有阅读区')
    expectEqual(await readerEnabledState(), true, '隔离环境下阅读默认开启')
    expectEqual(await readerSettingsWarningVisible(), false, '设置读取成功时无失败提示')
    expectEqual(await hasText('news-reader-usage'), true, '用量是显性状态')
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（入口链路未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    await click(itemTestId as string)
    await waitFor('news-detail')
    if (await exists('news-reader')) {
      expectEqual(await exists('news-reader-open'), false, 'RSS 条目自动进入正文')
    } else {
      expectEqual(await exists('news-reader-open'), true, '非 RSS 条目显示阅读入口')
    }
    await click('news-detail-back')
    await waitGone('news-detail')
  })

  it('news-reader-02 显式关闭：入口消失，v1 操作保留，结束归位开启', async function () {
    this.timeout(120_000)
    await openReaderSettings()
    await setReaderEnabled(false)
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（关闭态入口未验）')
    } else {
      await waitForItems(1)
      const itemTestId = await firstItemTestId()
      await click(itemTestId as string)
      await waitFor('news-detail')
      expectEqual(await exists('news-reader-open'), false, '关闭后详情无阅读入口')
      expectEqual(await exists('news-copy'), true, '复制链接保留')
      expectEqual(await exists('news-favorite'), true, '收藏保留')
      expectEqual(await exists('news-toggle-read'), true, '已读保留')
      await click('news-detail-back')
      await waitGone('news-detail')
    }

    await openReaderSettings()
    await setReaderEnabled(true)
    await closeSettings()
  })

  it('news-reader-03 重新开启：RSS 自动进入正文，非 RSS 点击入口进入', async function () {
    this.timeout(120_000)
    await openReaderSettings()
    await setReaderEnabled(true)
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（阅读态未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    await click(itemTestId as string)
    await waitFor('news-detail')
    if (!(await exists('news-reader'))) {
      expectEqual(await exists('news-reader-open'), true, '重新开启后入口出现')
      await click('news-reader-open')
    }
    await waitFor('news-reader')
    await settleReaderFailure()
    await click('news-reader-back')
    await waitGone('news-reader')
    await click('news-detail-back')
    await waitGone('news-detail')
  })

  it('news-reader-04 拒绝授权：失败分类、重试、复制与去设置可见', async function () {
    this.timeout(150_000)
    await openReaderSettings()
    await setReaderEnabled(true)
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（授权失败态未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    await click(itemTestId as string)
    await waitFor('news-detail')
    if (!(await exists('news-reader'))) await click('news-reader-open')
    await settleReaderFailure()
    // 失败记录会保留 10 分钟；重试强制绕过缓存，重新构造一次授权拒绝
    await click('news-reader-retry')
    await settleReaderFailure()
    expectEqual(await hasText('news-reader-error'), true, '失败态有分类文案')
    expectEqual(await exists('news-reader-retry'), true, '失败态有重试')
    expectEqual(await exists('news-reader-copy'), true, '失败态有复制链接')
    expectEqual(await exists('news-reader-open-settings'), true, '授权类失败有去设置')

    await openReaderSettingsFromFailure()
    expectEqual(await visible('news-page-settings'), true, '去设置打开同一壳层设置页')
    await closeSettings()
  })

  it('news-reader-05 返回摘要：阅读态退场，详情与选中条目不变', async function () {
    this.timeout(120_000)
    await openReaderSettings()
    await setReaderEnabled(true)
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（返回摘要未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    await click(itemTestId as string)
    await waitFor('news-detail')
    if (!(await exists('news-reader'))) await click('news-reader-open')
    await waitFor('news-reader')
    await settleReaderFailure()
    await click('news-reader-back')
    await waitGone('news-reader')
    expectEqual(await visible('news-detail'), true, '返回后详情二级页仍在')
    expectEqual(await visible('news-copy'), true, '返回后摘要态操作可用')
    await click('news-detail-back')
    await waitGone('news-detail')
  })

  it('news-reader-06 清除阅读缓存：空缓存也有显性反馈且用量仍显示', async function () {
    this.timeout(120_000)
    await openReaderSettings()
    expectEqual(await hasText('news-reader-usage'), true, '用量是显性状态')
    await click('news-reader-clear-cache')
    await waitFor('news-reader-clear-confirm')
    await click('news-reader-clear-confirm-yes')
    await waitFor('news-toast')
    expectEqual(await hasText('news-toast'), true, '清除缓存有结果提示')
    expectEqual(await hasText('news-reader-usage'), true, '清理后用量仍显示')
    await waitGone('news-toast', 8_000)
    await closeSettings()
  })

  it('news-reader-07 原文快照：切换原文有显性结果，可切回文字', async function () {
    this.timeout(180_000)
    await openReaderSettings()
    await setReaderEnabled(true)
    await closeSettings()

    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出显式空态（原文快照未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    await click(itemTestId as string)
    await waitFor('news-detail')
    if (!(await exists('news-reader'))) await click('news-reader-open')
    await waitFor('news-reader')

    await click('news-reader-mode-original')
    await waitFor('news-reader-snapshot')
    await drainNetworkPrompts(6, 800)
    await browser.waitUntil(
      async () =>
        (await exists('news-reader-snapshot-image')) ||
        (await exists('news-reader-snapshot-error')),
      {
        timeout: 120_000,
        interval: 200,
        timeoutMsg: '原文快照未进入显性就绪 / 失败态',
      },
    )
    const ready = await exists('news-reader-snapshot-image')
    const failed = await exists('news-reader-snapshot-error')
    expectEqual(ready || failed, true, '原文快照有显性结果')
    if (failed) {
      expectEqual(await exists('news-reader-snapshot-retry'), true, '失败态有重试')
    }

    await click('news-reader-mode-text')
    await waitFor('news-reader')
    expectEqual(await visible('news-reader'), true, '可切回文字阅读')
    await click('news-reader-back')
    await waitGone('news-reader')
    await click('news-detail-back')
    await waitGone('news-detail')
  })

  it('圈子：新建后出现在列表，今日页出现同名筛选 chip 且可选中', async () => {
    await openSettings()
    await openSettingsTab('circles')
    const name = `E2E Circle ${RUN}`
    const id = await addCircle(name, 1.5)
    expectEqual(await visible(`news-circle-row-${id}`), true, '圈子行可见')

    // 编辑：弹窗回填后保存，列表行权重变化
    await click(`news-circle-edit-${id}`)
    await waitFor('news-circle-dialog')
    await typeInto('news-circle-weight', '1.8')
    await click('news-circle-save')
    await waitGone('news-circle-form')
    await waitGone('news-circle-dialog')
    await waitForText(`news-circle-row-${id}`, '1.8')

    await closeSettings()
    await switchView('today')
    await waitFor(circleChip(id))
    await selectCircleChip(id)
    expectEqual(await attr(circleChip(id), 'aria-selected'), 'true', '圈子 chip 选中态翻转')
    const state = await waitForFeedState()
    expectEqual(
      state === 'cards' || state === 'empty',
      true,
      `圈子过滤后有显性状态（实际 ${state}）`,
    )
  })

  it('条目详情（两分支）：有条目时已读 / 收藏 / 复制 / 助手入口都给显性反馈', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      // 空库（--isolate 或首次运行且未抓取）：详情交互无入口，断言空态自身可解释，
      // 详情链路按 docs/verification/news.md 的人工步骤验证。
      expectEqual(await visible('news-empty'), true, '无条目时给出空态与添加源入口')
      expectEqual(await visible('news-empty-add'), true, '空态带「去添加源」入口')
      return
    }

    await waitForItems(1)
    const itemTestId = await firstItemTestId()
    expectEqual(typeof itemTestId, 'string', '找到首个条目卡片')
    await click(itemTestId as string)
    await waitFor('news-detail')

    await waitForAttr('news-toggle-read', 'aria-pressed', 'true', 10_000)
    expectEqual(await attr('news-toggle-read', 'aria-pressed'), 'true', '打开条目即已读')

    const before = await attr('news-favorite', 'aria-pressed')
    await click('news-favorite')
    await waitForAttr('news-favorite', 'aria-pressed', before === 'true' ? 'false' : 'true')
    expectEqual(
      await attr('news-favorite', 'aria-pressed'),
      before === 'true' ? 'false' : 'true',
      '收藏状态位翻转',
    )

    await click('news-copy')
    // 成功走 toast，失败给可选中文本浮层——两条都是显性反馈，不能静默
    await browser.waitUntil(
      async () => (await visible('news-toast')) || (await visible('news-copy-fallback')),
      { timeout: 10_000, interval: 120, timeoutMsg: '复制后既没有 toast 也没有回退浮层' },
    )
    if (await visible('news-copy-fallback')) {
      await click('news-copy-fallback-close')
      await waitGone('news-copy-fallback')
    }
    // 复制提示会自己消失；等它退场，助手入口的提示才是本条动作的反馈
    await waitGone('news-toast', 8_000)

    await click('news-assistant-fetch')
    await waitFor('news-toast')
    expectEqual(await hasText('news-toast'), true, '助手代抓给出显性不可用提示')

    await click('news-detail-back')
    await waitGone('news-detail')
    expectEqual(await visible('news-feed'), true, '关闭详情后回到卡片流')
  })

  it('A-01/02/03/05 详情二级页：覆盖层、列表 inert、返回保持集合与视图', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（二级页链路未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = (await firstItemTestId()) as string
    const beforeCount = await itemCount()

    await click(itemTestId)
    await waitFor('news-detail')
    expectEqual(await visible('news-detail-heading'), true, '详情标题在场')
    expectEqual(await visible('news-detail-back'), true, '一级返回在场')
    expectEqual(await exists('news-scrim'), false, '遮罩已退役')
    expectEqual(await exists('news-hot-drawer'), false, '抽屉已退役')
    expectEqual(
      await browser.execute(
        () => document.querySelector('[data-testid="news-feed"]')?.hasAttribute('inert') ?? false,
      ),
      true,
      '详情打开时列表 inert（不穿透）',
    )

    await click('news-detail-back')
    await waitGone('news-detail')
    expectEqual(await visible('news-feed'), true, '返回列表可见')
    expectEqual(await itemCount(), beforeCount, '返回后条目集合不变')
    expectEqual(await isViewSelected('today'), true, '返回后仍是今日视图')
  })

  it('A-04 返回恢复滚动位置（不足 20 条时记录跳过）', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（滚动恢复未验）')
      return
    }
    const total = await itemCount()
    if (total < 20) {
      expectEqual(total >= 0, true, `条目仅 ${total} 条，滚动恢复未验`)
      return
    }
    const target = await browser.execute(() => {
      const cards = document.querySelectorAll('[data-testid^="news-item-"]')
      ;(cards[19] as HTMLElement | undefined)?.scrollIntoView({ block: 'center' })
      return cards[19]?.getAttribute('data-testid') ?? null
    })
    await click(target as string)
    await waitFor('news-detail')
    await click('news-detail-back')
    await waitGone('news-detail')

    const inView = await browser.execute(() => {
      const cards = document.querySelectorAll('[data-testid^="news-item-"]')
      const card = cards[19] as HTMLElement | undefined
      if (!card) return false
      const rect = card.getBoundingClientRect()
      return rect.top < window.innerHeight && rect.bottom > 0
    })
    expectEqual(inView, true, '返回后第 20 条仍在视口')
  })

  it('A-06 Esc 分层：阅读态回摘要，再回列表', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（Esc 分层未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = (await firstItemTestId()) as string
    await click(itemTestId)
    await waitFor('news-detail')
    if (!(await exists('news-reader')) && (await exists('news-reader-open'))) {
      await click('news-reader-open')
      await waitFor('news-reader')
    }
    const inReader = await exists('news-reader')

    await pressEscape()
    if (inReader) {
      await waitGone('news-reader')
      expectEqual(await visible('news-detail'), true, '第一次 Esc 回摘要')
    }
    await pressEscape()
    await waitGone('news-detail')
    expectEqual(await visible('news-feed'), true, '再次 Esc 回列表')
  })

  it('A-06b 平台返回键与应用内分层同源', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（平台返回未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = (await firstItemTestId()) as string
    await click(itemTestId)
    await waitFor('news-detail')
    if (!(await exists('news-reader')) && (await exists('news-reader-open'))) {
      await click('news-reader-open')
      await waitFor('news-reader')
    }
    if (await exists('news-reader')) {
      expectEqual(await clickPlatformBack(), true, '平台返回按钮可点')
      await waitGone('news-reader')
      expectEqual(await visible('news-detail'), true, '第一次平台返回回到摘要')
    }
    expectEqual(await clickPlatformBack(), true, '平台返回按钮可点')
    await waitGone('news-detail')

    // 列表根页再返回一次：应用已无内层可退，交平台回主屏。
    await clickPlatformBack()
    await browser.waitUntil(async () => !(await visible('news-view')), {
      timeout: 15_000,
      interval: 150,
      timeoutMsg: '列表根页再返回时平台未退回主屏',
    })
    await openNews()
  })

  it('A-07 焦点链路：进入聚焦标题，返回聚焦触发卡片', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（焦点链路未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = (await firstItemTestId()) as string
    const itemId = itemTestId.replace('news-item-', '')

    await click(itemTestId)
    await waitFor('news-detail')
    await browser.waitUntil(async () => (await activeTestId()) === 'news-detail-heading', {
      timeout: 10_000,
      interval: 120,
      timeoutMsg: '进入详情后焦点不在标题',
    })

    await click('news-detail-back')
    await waitGone('news-detail')
    await browser.waitUntil(async () => (await activeNewsItemId()) === itemId, {
      timeout: 10_000,
      interval: 120,
      timeoutMsg: '返回列表后焦点不在触发卡片',
    })
  })

  it('A-08 热榜二级页：同形态，返回保持渠道与列表', async () => {
    await openTrending()
    await browser.waitUntil(
      async () => {
        if (await denyNetworkAuthIfPresent()) return false
        return (
          (await exists('news-hot-list')) ||
          (await exists('news-hot-empty')) ||
          (await exists('news-hot-error'))
        )
      },
      { timeout: 60_000, interval: 200, timeoutMsg: '热榜未收敛到可判定状态' },
    )
    if (!(await exists('news-hot-list'))) {
      expectEqual(
        (await exists('news-hot-empty')) || (await exists('news-hot-error')),
        true,
        '热榜有显性状态（详情链路未验）',
      )
      return
    }
    const providerBefore = await browser.execute(() => {
      const el = document.querySelector('[data-news-hot-provider][aria-pressed="true"]')
      return el?.getAttribute('data-news-hot-provider') ?? null
    })
    const row = await browser.execute(() => {
      const el = document.querySelector('[data-testid^="news-hot-row-"]')
      return el?.getAttribute('data-testid') ?? null
    })

    await click(row as string)
    await waitFor('news-hot-detail')
    expectEqual(await visible('news-hot-detail-back'), true, '热榜一级返回在场')
    expectEqual(await exists('news-hot-scrim'), false, '热榜遮罩已退役')
    expectEqual(await exists('news-hot-drawer'), false, '热榜抽屉已退役')

    await click('news-hot-detail-back')
    await waitGone('news-hot-detail')
    expectEqual(await visible('news-hot-list'), true, '返回热榜列表')
    const providerAfter = await browser.execute(() => {
      const el = document.querySelector('[data-news-hot-provider][aria-pressed="true"]')
      return el?.getAttribute('data-news-hot-provider') ?? null
    })
    expectEqual(providerAfter, providerBefore, '返回后平台渠道不变')
  })

  it('A-09/A-10 摘要与 RSS 自动读：两条既有行为都保留', async () => {
    const state = await waitForFeedState()
    if (state === 'empty') {
      expectEqual(await visible('news-empty'), true, '无条目时给出空态（阅读入口未验）')
      return
    }
    await waitForItems(1)
    const itemTestId = (await firstItemTestId()) as string
    await click(itemTestId)
    await waitFor('news-detail')
    if (await exists('news-reader')) {
      expectEqual(await exists('news-reader-open'), false, 'RSS 条目自动进入正文')
    } else {
      expectEqual(await exists('news-reader-open'), true, '非 RSS 条目停在摘要并保留阅读入口')
      expectEqual(await exists('news-reader-error'), false, '摘要态没有阅读失败记录')
    }
    await click('news-detail-back')
    await waitGone('news-detail')
  })

  it('主屏应用卡指向本应用：应用名与 plugin.json 一致', async () => {
    await goHome()
    const cards = await browser.execute(() => {
      const grid = document.querySelector('[role="list"]')
      if (!grid) return []
      return Array.from(grid.querySelectorAll('[role="listitem"]')).map((el) => {
        const label = el.getAttribute('aria-label') || ''
        return (el.querySelector('.nm')?.textContent || label.split('，')[0] || '').trim()
      })
    })
    expectEqual(
      (cards as string[]).some((name) => (APP_NAME_ALIASES as readonly string[]).includes(name)),
      true,
      `主屏有应用卡「${APP_NAME}」`,
    )
    await openNews()
    await waitFor('news-view')
  })
})
