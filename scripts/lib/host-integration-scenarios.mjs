/**
 * NSH 真实宿主集成测试的逐应用场景表。
 *
 * 每个 desktop 工程（apps + servers）一条：
 * - `open`：如何从宿主界面打开该应用
 *   - `home-search`：主屏 type-to-search 输入 query + Enter（匹配插件 id 或显示名）
 *   - `services-card`：主屏 `services` 进入服务管理页，按固定 1280×800 布局点
 *     「服务详情」按钮（滚动后才出现的服务先滚轮）
 * - `expect`：宿主日志里必须出现的该应用功能证据（正则）；常见项
 *   `Plugin activated successfully plugin_id=<id>` 与 `loaded AppView surface ...`
 *   由 runner 统一断言，这里只列应用自己的激活 / 初始化痕迹。
 * - `interaction`（可选）：打开并渲染后，在应用界面坐标点击一次，断言内容区
 *   像素发生变化（证明真实 bundle → host.call → wasm 命令 → 界面更新回流）。
 * - `maxRenderWaitMs`：等待首屏渲染的上限（网络 / 路径授权在宿主侧是异步
 *   决策，慢的 app 放宽；失败由渲染像素阈值判，不靠固定 sleep）。
 * - `openWaitMs`（可选）：等待 AppView 装载的上限（默认用 `--timeout`）；
 *   首次激活要编译大 wasm 的 app（bedcode 8.8MB）单独放宽。
 *
 * 服务卡片的坐标来自 1280×800 固定窗口：服务管理页按名称排序（Nest AI 助手 /
 * 图像识别 / 监控 / 认证中心 / 语音输入 / 远程服务），卡片高 134px，首屏四张，
 * 后两张滚轮 8 格后完整可见。宿主壳布局变更时同步更新这里。
 */
export const HOST_SCENARIOS = [
  {
    slug: 'ai-chatbox',
    id: 'com.wasmnest.ai-chatbox',
    surface: 'main',
    open: { type: 'home-search', query: 'ai-chatbox' },
    expect: [/\[plugin:com\.wasmnest\.ai-chatbox\] Plugin activated \(wasm, host-fs access\)/],
    maxRenderWaitMs: 45_000,
    note: '多供应商对话；真实宿主打开进入主对话面',
  },
  {
    slug: 'bedcode',
    id: 'com.wasmnest.bedcode',
    surface: 'main',
    open: { type: 'home-search', query: 'bedcode' },
    expect: [
      /\[plugin:com\.wasmnest\.bedcode\] WasmNest plugin activated \(auth center role moved to com\.wasmnest\.auth-center\)/,
    ],
    openWaitMs: 140_000,
    maxRenderWaitMs: 30_000,
    note: '终端会话中心（含内嵌 outline/usage worker 产物校验）',
  },
  {
    slug: 'file-transfer',
    id: 'com.wasmnest.file-transfer',
    surface: 'main',
    open: { type: 'home-search', query: 'file-transfer' },
    expect: [
      /\[plugin:com\.wasmnest\.file-transfer\] File Transfer plugin activating \(self-hosted, single-artifact; platform = Desktop\)/,
      /\[plugin:com\.wasmnest\.file-transfer\] mdns self-browse started/,
    ],
    maxRenderWaitMs: 30_000,
    note: '内网发现 / 文件传输；真实宿主下 mdns 自浏览启动',
  },
  {
    slug: 'lanbitou',
    id: 'com.wasmnest.lanbitou',
    surface: 'main',
    open: { type: 'home-search', query: 'lanbitou' },
    expect: [
      /\[plugin:com\.wasmnest\.lanbitou\] lanbitou scratch ready/,
      /\[plugin:com\.wasmnest\.lanbitou\] Lanbitou plugin activated \(wasm, host-fs access\)/,
    ],
    maxRenderWaitMs: 45_000,
    note: 'Markdown 记事本；真实宿主下初始化私有数据目录并激活',
  },
  {
    slug: 'latency-bench',
    id: 'com.wasmnest.latency-bench',
    surface: 'main',
    open: { type: 'home-search', query: 'latency-bench' },
    expect: [
      /\[plugin:com\.wasmnest\.latency-bench\] Latency bench activated \(noop\/echo, no host capabilities\)/,
    ],
    interaction: {
      click: [180, 213],
      settleMs: 1200,
      minChangedPixels: 600,
      note: '点击「0 B (noop)」→ app.invoke bench.noop → 结果行回填（界面像素变化）',
    },
    maxRenderWaitMs: 20_000,
    note: '延迟基准样例；含真实命令往返的界面交互断言',
  },
  {
    slug: 'news',
    id: 'com.wasmnest.news',
    surface: 'main',
    open: { type: 'home-search', query: 'news' },
    expect: [
      /\[plugin:com\.wasmnest\.news\] News plugin activating \(single artifact; platform = desktop\)/,
      /\[plugin:com\.wasmnest\.news\] news: schema ready/,
    ],
    maxRenderWaitMs: 60_000,
    note: '新闻聚合；真实宿主下建表 + 首屏刷新（网络授权走宿主权限链）',
  },

  // ==================== servers（服务型 wasm）====================
  {
    slug: 'assistant',
    id: 'com.wasmnest.assistant',
    surface: 'service',
    open: { type: 'services-card', scrollClicks: 0, click: [237, 264] },
    expect: [
      /\[plugin:com\.wasmnest\.assistant\] Nest assistant activated \(data foundation ready\)/,
    ],
    maxRenderWaitMs: 15_000,
    note: 'Nest AI 助手服务面',
  },
  {
    slug: 'vision',
    id: 'com.wasmnest.vision',
    surface: 'service',
    open: { type: 'services-card', scrollClicks: 0, click: [237, 398] },
    expect: [/\[plugin:com\.wasmnest\.vision\] vision activated: mode=/],
    maxRenderWaitMs: 15_000,
    note: '图像识别服务面',
  },
  {
    slug: 'monitor',
    id: 'com.wasmnest.monitor',
    surface: 'service',
    open: { type: 'services-card', scrollClicks: 0, click: [237, 532] },
    expect: [/\[plugin:com\.wasmnest\.monitor\] Plugin activated \(runtime metrics, read-only\)/],
    maxRenderWaitMs: 15_000,
    note: '运行监控服务面',
  },
  {
    slug: 'auth-center',
    id: 'com.wasmnest.auth-center',
    surface: 'service',
    open: { type: 'services-card', scrollClicks: 0, click: [237, 668] },
    expect: [
      /\[plugin:com\.wasmnest\.auth-center\] auth records store ready \(private tables auth_pairings \/ auth_connection_history\)/,
      /\[plugin:com\.wasmnest\.auth-center\] auth center registered:/,
    ],
    maxRenderWaitMs: 15_000,
    note: '认证中心服务面',
  },
  {
    slug: 'speech',
    id: 'com.wasmnest.speech',
    surface: 'service',
    open: {
      type: 'services-card',
      scrollClicks: 8,
      scrollAt: [640, 500],
      click: [237, 588],
    },
    expect: [/\[plugin:com\.wasmnest\.speech\] speech activated: remote_enabled=/],
    maxRenderWaitMs: 15_000,
    note: '语音输入服务面',
  },
  {
    slug: 'net-config',
    id: 'com.wasmnest.net-config',
    surface: 'service',
    open: {
      type: 'services-card',
      scrollClicks: 8,
      scrollAt: [640, 500],
      click: [237, 724],
    },
    expect: [/\[plugin:com\.wasmnest\.net-config\] net-config activated \(relay keys:/],
    maxRenderWaitMs: 15_000,
    note: '远程服务（内网穿透配置）服务面',
  },
]

export const SCENARIO_BY_SLUG = new Map(HOST_SCENARIOS.map((scenario) => [scenario.slug, scenario]))
export const SCENARIO_BY_ID = new Map(HOST_SCENARIOS.map((scenario) => [scenario.id, scenario]))
