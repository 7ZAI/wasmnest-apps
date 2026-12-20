import { expect, open, test } from "nsh/test";

const params = {
  appId: "com.wasmnest.news",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "linux",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: [],
};

function hostError(code: string, paramsObj?: Record<string, unknown>) {
  return Object.assign(
    new Error(JSON.stringify({ code, request_id: "r-test", params: paramsObj })),
    { code: "ERR_NSH_HOST_ERROR" },
  );
}

function newsError(code: string, detail: string) {
  return Object.assign(
    new Error(JSON.stringify({ code: "ERR_CONFLICT", request_id: "r-news", params: { upstream_code: code, detail } })),
    { code: "ERR_NSH_HOST_ERROR" },
  );
}

function note(id: string, overrides: Record<string, any> = {}) {
  const now = Date.now();
  return {
    id,
    title: `title-${id}`,
    url: `https://example.com/${id}`,
    summary: `summary-${id}`,
    publishedAt: now - 30 * 60_000,
    firstSeenAt: now - 40 * 60_000,
    sourceId: "s1",
    sourceName: "源一",
    circleId: "tech",
    circleName: "科技",
    read: false,
    favorite: false,
    originCount: 1,
    score: 10,
    ...overrides,
  };
}

function makeBackend() {
  const now = Date.now();
  const state = {
    items: [
      note("i1", { title: "AI 新模型发布", summary: "模型摘要正文", originCount: 2 }),
      note("i2", { title: "国际局势观察", circleId: "intl", circleName: "国际", sourceId: "s2", sourceName: "源二" }),
      note("i3", { title: "未分组示例", circleId: undefined, circleName: "未分组", favorite: true }),
    ],
    circles: [
      { id: "tech", name: "科技", weight: 1, sortOrder: 0, createdAt: 1, sourceCount: 1 },
      { id: "intl", name: "国际", weight: 1, sortOrder: 1, createdAt: 1, sourceCount: 1 },
    ],
    sources: [
      {
        id: "s1",
        name: "源一",
        kind: "rss",
        url: "https://example.com/feed.xml",
        circleId: "tech",
        weight: 1,
        enabled: true,
        experimental: false,
        hasCredential: false,
        state: { lastOkAt: now - 3600_000, failCount: 0 },
      },
    ] as Array<Record<string, any>>,
    credentials: [] as Array<Record<string, any>>,
    settings: {
      aiEnabled: false,
      aiBaseUrl: "",
      aiModel: "",
      aiApiKeyTail: "",
      aiApiKeyLen: 0,
      readerEnabled: true,
      refreshIntervalMinutes: 15,
      quota: { ingestDailyLimit: 200, todayTotalLimit: 100, perCircleLimit: 40, perSourceLimit: 15 },
    } as Record<string, any>,
    quotaStatus: { newToday: 3, ingestLimit: 200, droppedToday: 1, windowHours: 24 },
    quotaReport: {
      limits: { total: 100, perCircle: 40, perSource: 15 },
      candidates: 4,
      shown: 3,
      hiddenTotal: 1,
      hiddenBySource: 0,
      hiddenByCircle: 0,
      hiddenByGlobal: 1,
      candidatesCapped: false,
    },
    hotProviders: [
      { id: "zhihu", requiresAuth: false, available: true },
      { id: "weibo", requiresAuth: true, available: false },
    ],
    hotBoards: {
      zhihu: {
        provider: "zhihu",
        state: "ready",
        entries: [
          { rank: 1, title: "热榜头条", url: "https://example.com/hot1", metric: "100 万" },
          { rank: 2, title: "热榜第二条", url: "https://example.com/hot2" },
        ],
        fetchedAt: now,
        stale: false,
      },
      weibo: { provider: "weibo", state: "ready", entries: [], fetchedAt: now, stale: true },
    } as Record<string, any>,
    log: [
      { id: 1, sourceId: "s1", sourceName: "源一", startedAt: now - 600_000, durationMs: 1200, ok: true, itemCount: 2 },
      { id: 2, sourceId: "s1", sourceName: "源一", startedAt: now - 300_000, durationMs: 340, ok: false, errorKind: "net.failed" },
    ],
    readerStats: { cachedCount: 2, cachedBytes: 2048, archivedCount: 1, archivedBytes: 600 },
    refreshOutcome: {
      results: [
        {
          sourceId: "s1",
          sourceName: "源一",
          ok: false,
          newItems: 0,
          parsedItems: 0,
          errorKind: "net.failed",
          durationMs: 10,
        },
      ],
      failed: 1,
      newItems: 2,
      skipped: 0,
      deferred: 0,
    },
    failing: {} as Record<string, string>,
    failClipboardHost: false,
    failOpenExternal: false,
    clipboard: "",
    opened: [] as string[],
    nextId: 1,
  };

  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "host.clipboard_write": (data: any) => {
      if (state.failClipboardHost) throw hostError("ERR_PERMISSION_DENIED", { name: "host.clipboard_write" });
      state.clipboard = String(data?.text ?? "");
      return { ok: true };
    },
    "host.open_external_url": (data: any) => {
      if (state.failOpenExternal) throw hostError("ERR_PERMISSION_DENIED", { name: "host.open_external_url" });
      state.opened.push(String(data?.url ?? ""));
      return { ok: true };
    },
    "host.save_file": (data: any) => ({ saved: true, path: `/tmp/${data?.defaultName ?? "export.json"}` }),
    "host.plugin_list_loaded": () => [
      {
        id: "com.wasmnest.news",
        name: "News",
        version: "0.0.1",
        description: "",
        icon: null,
        state: "active",
        service: false,
        background_transport: false,
        has_ui: true,
        ui_contract: "nsh-ui/1",
        permissions: [],
        contributes: {},
        autostart: true,
      },
    ],
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      if (state.failing[command]) {
        const code = state.failing[command];
        throw newsError(code, "injected failure");
      }
      const findItem = (id: string) => state.items.find((item) => item.id === id);
      switch (command) {
        case "news.list-feed": {
          let list = state.items;
          if (args.view === "saved") list = list.filter((item) => item.favorite);
          if (args.circleId === "__ungrouped__") list = list.filter((item) => !item.circleId);
          else if (args.circleId) list = list.filter((item) => item.circleId === args.circleId);
          return { items: list, windowHours: 24, generatedAt: now, quota: state.quotaReport };
        }
        case "news.list-circles":
          return { circles: state.circles };
        case "news.list-sources":
          return { sources: state.sources };
        case "news.get-settings":
          return state.settings;
        case "news.set-settings": {
          const patch = { ...args };
          if (typeof patch.aiApiKey === "string") {
            state.settings.aiApiKeyTail = patch.aiApiKey.slice(-4);
            state.settings.aiApiKeyLen = patch.aiApiKey.length;
            delete patch.aiApiKey;
          }
          Object.assign(state.settings, patch);
          return state.settings;
        }
        case "news.quota-status":
          return state.quotaStatus;
        case "news.list-hot-providers":
          return { providers: state.hotProviders };
        case "news.get-hot-board":
          return state.hotBoards[args.provider] ?? state.hotBoards.zhihu;
        case "news.get-item": {
          const item = findItem(args.itemId);
          if (!item) throw newsError("source.unavailable", "missing item");
          return {
            item,
            origins: [
              { sourceId: item.sourceId, sourceName: item.sourceName, rawUrl: item.url, publishedAt: item.publishedAt },
            ],
            sourceKind: "hn",
          };
        }
        case "news.mark-read": {
          const item = findItem(args.itemId);
          if (item) item.read = !!args.read;
          return { ok: true };
        }
        case "news.set-favorite": {
          const item = findItem(args.itemId);
          if (item) item.favorite = !!args.favorite;
          return { ok: true };
        }
        case "news.refresh-all":
          return state.refreshOutcome;
        case "news.refresh-stale":
          return { results: [], failed: 0, newItems: 0, skipped: 0 };
        case "news.refresh-source":
          return { sourceId: args.sourceId, sourceName: "源一", ok: true, newItems: 1, parsedItems: 1, durationMs: 12 };
        case "news.add-source": {
          const id = `s${state.sources.length + state.nextId++}`;
          state.sources.push({
            id,
            name: args.name,
            kind: args.kind,
            url: args.url,
            circleId: args.circleId,
            weight: args.weight,
            enabled: true,
            authId: args.authId,
            experimental: ["x-graphql", "ig-graphql"].includes(args.kind),
            hasCredential: !!args.authId,
            state: { failCount: 0 },
          });
          return { id };
        }
        case "news.update-source": {
          const source = state.sources.find((item) => item.id === args.id);
          if (!source) throw newsError("source.unavailable", "missing source");
          Object.assign(source, {
            name: args.name,
            url: args.url,
            circleId: args.circleId ?? undefined,
            weight: args.weight,
            enabled: args.enabled,
            authId: args.authId ?? undefined,
          });
          return { ok: true };
        }
        case "news.delete-source":
          state.sources = state.sources.filter((item) => item.id !== args.id);
          return { ok: true };
        case "news.add-circle": {
          const id = `c${state.nextId++}`;
          state.circles.push({
            id,
            name: args.name,
            weight: args.weight,
            sortOrder: state.circles.length,
            createdAt: now,
            sourceCount: 0,
          });
          return { id };
        }
        case "news.update-circle": {
          const circle = state.circles.find((item) => item.id === args.id);
          if (circle) {
            circle.name = args.name;
            circle.weight = args.weight;
          }
          return { ok: true };
        }
        case "news.delete-circle":
          state.circles = state.circles.filter((item) => item.id !== args.id);
          return { ok: true };
        case "news.list-credentials":
          return { credentials: state.credentials };
        case "news.save-credential": {
          const id = args.id ?? `cred-${state.nextId++}`;
          const existing = state.credentials.find((item) => item.id === id);
          const next = {
            id,
            kind: args.kind,
            label: args.label,
            tail: "tail",
            len: 16,
            createdAt: now,
            updatedAt: now,
          };
          if (existing) Object.assign(existing, next);
          else state.credentials.push(next);
          return { id };
        }
        case "news.delete-credential":
          state.credentials = state.credentials.filter((item) => item.id !== args.id);
          return { ok: true };
        case "news.list-fetch-log":
          return { entries: state.log };
        case "news.reader-stats":
          return state.readerStats;
        case "news.read-item":
          return {
            itemId: args.itemId,
            state: "ready",
            blocks: [
              { kind: "heading", level: 1, text: "阅读标题" },
              { kind: "paragraph", text: "正文第一段内容" },
              { kind: "code", text: "const a = 1" },
            ],
            textLength: 20,
            truncated: false,
            stale: false,
            archived: false,
            fetchedAt: now,
            lastAttemptAt: now,
          };
        case "news.archive-item-content":
          return {
            itemId: args.itemId,
            state: "ready",
            blocks: [{ kind: "paragraph", text: "正文第一段内容" }],
            textLength: 8,
            truncated: false,
            stale: false,
            archived: true,
            fetchedAt: now,
            lastAttemptAt: now,
          };
        case "news.clear-reader-cache":
          return { removed: 2, bytes: 1024 };
        case "news.export-json":
          return { json: '{"version":1,"sources":[]}' };
        case "news.copy-link":
          state.clipboard = String(args.url ?? "");
          return { ok: true };
        case "news.ai-summarize":
          return {
            results: (args.itemIds ?? []).map((id: string) => ({ itemId: id, ok: true })),
            okCount: (args.itemIds ?? []).length,
            failedCount: 0,
          };
        default:
          throw newsError("invalid.argument", `unexpected ${command}`);
      }
    },
  };

  return { state, handlers };
}

async function openNews(backend: ReturnType<typeof makeBackend>, platform: "linux" | "android" = "linux") {
  const app = await open("../../App.tsx", {
    host: { params: { ...params, platform }, handlers: backend.handlers },
    width: 1200,
    height: 800,
    platform,
  });
  await app.waitFor("id:news-feed");
  return app;
}

function invokes(app: any, command: string) {
  return app
    .host
    .calls()
    .filter((call: any) => call.name === "app.invoke" && call.data?.command === command)
    .map((call: any) => call.data?.args);
}

test("loads the first screen with feed cards, quota, circles and route self-report", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);

  await app.waitUntil(() => app.texts().includes("AI 新模型发布"));
  expect(invokes(app, "news.list-feed").length).toBe(1);
  expect(invokes(app, "news.list-feed")[0]).toMatchObject({ view: "today", circleId: null });
  expect(invokes(app, "news.list-circles").length >= 1).toBe(true);
  expect(invokes(app, "news.list-sources").length >= 1).toBe(true);
  expect(invokes(app, "news.get-settings").length).toBe(1);
  expect(invokes(app, "news.quota-status").length >= 1).toBe(true);
  expect(app.texts().some((text: string) => text.includes("今日新增 3/200"))).toBe(true);
  expect(app.texts()).toContain("还有 1 条");
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/today")).toBe(true);

  expect(app.shows("id:news-chip-all")).toBe(true);
  expect(app.shows("id:news-chip-tech")).toBe(true);
  expect(app.shows("id:news-chip-ungrouped")).toBe(true);

  await app.press("id:news-chip-tech");
  await app.waitUntil(() => invokes(app, "news.list-feed").length === 2);
  expect(invokes(app, "news.list-feed")[1]).toMatchObject({ view: "today", circleId: "tech" });
  await app.waitUntil(() => app.shows("id:news-item-i1") && !app.shows("id:news-item-i2"));

  await app.press("id:news-view-saved");
  await app.waitUntil(() => invokes(app, "news.list-feed").length === 3);
  expect(invokes(app, "news.list-feed")[2]).toMatchObject({ view: "saved", circleId: null });
  await app.waitUntil(() => app.shows("id:news-item-i3") && !app.shows("id:news-item-i1"));
});

test("opens item detail, marks read, toggles favorite and exposes copy fallback", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.waitUntil(() => app.texts().includes("AI 新模型发布"));

  await app.press("id:news-item-i1");
  await app.waitFor("id:news-detail");
  await app.waitUntil(() =>
    invokes(app, "news.mark-read").some((args: any) => args?.itemId === "i1" && args?.read === true),
  );
  await app.waitUntil(() => invokes(app, "news.get-item").length === 1);
  expect(app.texts().some((text: string) => text.includes("源一"))).toBe(true);
  expect(app.texts().some((text: string) => text.includes("2 个来源") || text.includes("来源（1）"))).toBe(true);

  await app.press("id:news-favorite");
  await app.waitUntil(() =>
    invokes(app, "news.set-favorite").some((args: any) => args?.itemId === "i1" && args?.favorite === true),
  );
  await app.waitFor("text:取消收藏");

  backend.state.failing["news.copy-link"] = "port.unsupported";
  backend.state.failClipboardHost = true;
  await app.press("id:news-copy");
  await app.waitFor("id:news-copy-fallback");
  await app.waitUntil(() =>
    app
      .host
      .calls()
      .some((call: any) => call.name === "host.clipboard_write" && call.data?.text === "https://example.com/i1"),
  );
  expect(app.texts().some((text: string) => text.includes("无法自动复制"))).toBe(true);

  await app.press("id:news-copy-fallback-close");
  await app.waitUntil(() => !app.shows("id:news-copy-fallback"));

  await app.press("id:news-toggle-read");
  await app.waitUntil(() =>
    invokes(app, "news.mark-read").some((args: any) => args?.itemId === "i1" && args?.read === false),
  );

  await app.press("id:news-detail-back");
  await app.waitUntil(() => !app.shows("id:news-detail"));
  expect(app.shows("id:news-feed")).toBe(true);
});

test("copy and external-open fall back to the host bridge and surface failures", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.waitUntil(() => app.texts().includes("AI 新模型发布"));
  await app.press("id:news-item-i1");
  await app.waitFor("id:news-detail");

  backend.state.failing["news.copy-link"] = "port.unsupported";
  await app.press("id:news-copy");
  await app.waitUntil(() => backend.state.clipboard === "https://example.com/i1");
  await app.waitFor("text:链接已复制");

  backend.state.failOpenExternal = true;
  await app.press("id:news-open-browser");
  await app.waitFor("text:无法打开系统浏览器，请复制链接手动打开");

  backend.state.failOpenExternal = false;
  await app.press("id:news-open-browser");
  await app.waitUntil(() => backend.state.opened.includes("https://example.com/i1"));
  await app.waitFor("text:已在系统浏览器中打开");
});

test("refresh shows banner/deferred, dismisses, and plugin:news:refreshed reloads the feed", async () => {
  const backend = makeBackend();
  backend.state.refreshOutcome.deferred = 2;
  const app = await openNews(backend);
  await app.waitUntil(() => app.texts().includes("AI 新模型发布"));

  await app.press("id:news-refresh");
  await app.waitUntil(() => invokes(app, "news.refresh-all").length === 1);
  await app.waitFor("id:news-banner");
  await app.waitFor("id:news-deferred");
  expect(app.texts().some((text: string) => text.includes("1 个源抓取失败"))).toBe(true);
  expect(app.texts().some((text: string) => text.includes("还有 2 个源稍后继续"))).toBe(true);

  await app.press("id:news-banner-dismiss");
  await app.waitUntil(() => !app.shows("id:news-banner"));

  const before = invokes(app, "news.list-feed").length;
  backend.state.items.push(note("i9", { title: "事件带来的新条目" }));
  await app.host.send("plugin:news:refreshed", { newItems: 1 });
  await app.waitUntil(() => invokes(app, "news.list-feed").length > before);
  await app.waitUntil(() => app.texts().includes("事件带来的新条目"));
});

test("hot board switches providers, shows stale/error states and opens settings", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.press("id:news-view-hot");
  await app.waitFor("id:news-hot");
  await app.waitUntil(() => app.texts().includes("热榜头条"));
  expect(invokes(app, "news.get-hot-board").some((args: any) => args?.provider === "zhihu")).toBe(true);
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/hot")).toBe(true);

  await app.press("id:news-hot-row-1");
  await app.waitFor("id:news-hot-detail");
  expect(app.texts()).toContain("第 1 位");
  expect(app.texts()).toContain("热榜条目");
  await app.press("id:news-hot-detail-back");
  await app.waitUntil(() => !app.shows("id:news-hot-detail"));

  await app.press("id:news-hot-provider-weibo");
  await app.waitUntil(() => invokes(app, "news.get-hot-board").some((args: any) => args?.provider === "weibo"));
  await app.waitFor("id:news-hot-stale");
  await app.waitFor("id:news-hot-empty");
});

test("settings sources: validation, add, edit, toggle, delete confirm and backend error toast", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.press("id:news-open-settings");
  await app.waitFor("id:news-settings");
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings")).toBe(true);
  await app.waitFor("id:news-source-s1");

  await app.press("id:news-add-source");
  await app.waitFor("id:news-source-form");
  await app.type("id:news-source-name", "技术周刊");
  await app.type("id:news-source-url", "ftp://bad");
  await app.press("id:news-source-save");
  await app.waitFor("text:地址必须是 http(s) 开头的完整链接");

  await app.press("id:news-source-kind-trigger");
  await app.waitFor("text:X（实验性）");
  await app.press("text:X（实验性）");
  await app.clear("id:news-source-url");
  await app.type("id:news-source-url", "https://example.com/feed");
  await app.press("id:news-source-save");
  await app.waitFor("text:实验性源需要先添加并选择凭据");

  await app.press("id:news-source-kind-trigger");
  await app.waitFor("text:RSS / Atom");
  await app.press("text:RSS / Atom");
  await app.press("id:news-source-save");
  await app.waitUntil(() => invokes(app, "news.add-source").length === 1);
  const added = invokes(app, "news.add-source")[0];
  expect(added).toMatchObject({ name: "技术周刊", kind: "rss", url: "https://example.com/feed", weight: 1 });
  await app.waitUntil(() => !app.shows("id:news-source-form"));
  await app.waitUntil(() => app.texts().includes("技术周刊"));

  await app.press("id:news-add-source");
  await app.waitFor("id:news-source-form");
  await app.type("id:news-source-name", "重复源");
  await app.type("id:news-source-url", "https://example.com/feed/");
  await app.press("id:news-source-save");
  await app.waitFor("text:这个地址已经添加过了");
  await app.press("id:news-source-cancel");
  await app.waitUntil(() => !app.shows("id:news-source-form"));

  const newId = "s2";
  await app.press(`id:news-source-edit-${newId}`);
  await app.waitFor("id:news-source-form");
  await app.clear("id:news-source-name");
  await app.type("id:news-source-name", "技术周刊改");
  await app.press("id:news-source-save");
  await app.waitUntil(() => invokes(app, "news.update-source").length === 1);
  expect(invokes(app, "news.update-source")[0]).toMatchObject({ id: newId, name: "技术周刊改" });
  await app.waitUntil(() => !app.shows("id:news-source-form"));

  await app.press(`id:news-source-toggle-${newId}`);
  await app.waitUntil(() =>
    invokes(app, "news.update-source").some((args: any) => args?.id === newId && args?.enabled === false),
  );

  await app.press(`id:news-source-delete-${newId}`);
  await app.waitFor("id:news-source-delete-confirm");
  await app.press("id:news-source-delete-confirm-cancel");
  await app.waitUntil(() => !app.shows("id:news-source-delete-confirm"));
  expect(invokes(app, "news.delete-source").length).toBe(0);
  await app.press(`id:news-source-delete-${newId}`);
  await app.press("id:news-source-delete-confirm-ok");
  await app.waitUntil(() => invokes(app, "news.delete-source").length === 1);
  await app.waitUntil(() => !app.shows("id:news-source-s2"));

  backend.state.failing["news.update-source"] = "invalid.argument";
  await app.press(`id:news-source-toggle-${newId}`.replace(newId, "s1"));
  await app.waitFor("text:参数不合法（injected failure）");
});

test("settings circles, credentials, AI, quota/reader/export and backend validation", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.press("id:news-open-settings");
  await app.waitFor("id:news-settings");

  // 圈子
  await app.press("id:news-settings-tab-circles");
  await app.waitFor("id:news-settings-pane-circles");
  await app.press("id:news-add-circle");
  await app.waitFor("id:news-circle-form");
  await app.type("id:news-circle-name", "科技");
  await app.press("id:news-circle-save");
  await app.waitFor("text:已有同名圈子");
  await app.clear("id:news-circle-name");
  await app.type("id:news-circle-name", "新圈子");
  await app.press("id:news-circle-save");
  await app.waitUntil(() => invokes(app, "news.add-circle").length === 1);
  expect(invokes(app, "news.add-circle")[0]).toMatchObject({ name: "新圈子", weight: 1 });
  await app.waitUntil(() => !app.shows("id:news-circle-form"));
  await app.waitUntil(() => app.texts().includes("新圈子"));

  // 凭据（源页签）
  await app.press("id:news-settings-tab-sources");
  await app.press("id:news-add-credential");
  await app.waitFor("id:news-credential-form");
  await app.press("id:news-credential-kind-trigger");
  await app.waitFor("text:微博");
  await app.press("text:微博");
  await app.type("id:news-credential-label", "微博登录");
  await app.press("id:news-credential-save");
  await app.waitFor("text:请至少填 Cookie 或 Bearer token");
  await app.type("id:news-credential-bearer", "token-only");
  await app.press("id:news-credential-save");
  await app.waitFor("text:该平台需要 Cookie；Bearer 不能代替登录态");
  await app.type("id:news-credential-cookie", "sid=abc");
  await app.press("id:news-credential-save");
  await app.waitUntil(() => invokes(app, "news.save-credential").length === 1);
  expect(invokes(app, "news.save-credential")[0].secret).toMatchObject({ cookie: "sid=abc", bearer: "token-only" });
  await app.waitUntil(() => !app.shows("id:news-credential-form"));
  const credentialId = backend.state.credentials[0].id;
  await app.waitFor(`id:news-credential-${credentialId}`);

  // AI 摘要
  await app.press("id:news-settings-tab-ai");
  await app.waitFor("id:news-settings-pane-ai");
  await app.press("id:news-ai-enabled");
  await app.type("id:news-ai-base-url", "https://api.example.com/v1");
  await app.type("id:news-ai-model", "gpt-test");
  await app.type("id:news-ai-key", "sk-secret");
  await app.press("id:news-ai-save");
  await app.waitUntil(() => invokes(app, "news.set-settings").some((args: any) => args?.aiEnabled === true));
  const aiSave = invokes(app, "news.set-settings").find((args: any) => args?.aiEnabled === true);
  expect(aiSave).toMatchObject({
    aiBaseUrl: "https://api.example.com/v1",
    aiModel: "gpt-test",
    aiApiKey: "sk-secret",
  });
  await app.waitFor("text:已保存");
  await app.press("id:news-ai-summarize");
  await app.waitUntil(() => invokes(app, "news.ai-summarize").length === 1);
  await app.waitFor("id:news-ai-result");

  // 数据页签：刷新间隔、阅读清理、导出
  await app.press("id:news-settings-tab-data");
  await app.waitFor("id:news-settings-pane-data");
  await app.press("id:news-refresh-interval-60");
  await app.waitUntil(() =>
    invokes(app, "news.set-settings").some((args: any) => args?.refreshIntervalMinutes === 60),
  );

  await app.press("id:news-reader-clear-cache");
  await app.waitFor("id:news-reader-clear-confirm");
  await app.press("id:news-reader-clear-confirm-ok");
  await app.waitUntil(() =>
    invokes(app, "news.clear-reader-cache").some((args: any) => args?.mode === "unarchived"),
  );

  await app.press("id:news-export");
  await app.waitUntil(() => invokes(app, "news.export-json").length === 1);
  await app.waitFor("id:news-export-json");
  await app.press("id:news-export-copy");
  await app.waitUntil(() => backend.state.clipboard.includes('"version":1'));
  await app.press("id:news-export-download");
  await app.waitUntil(() =>
    app.host.calls().some((call: any) => call.name === "host.save_file" && String(call.data?.content).includes('"version":1')),
  );

  await app.press("id:news-settings-tab-log");
  await app.waitFor("id:news-log-row-1");
  expect(app.texts().some((text: string) => text.includes("1.2s"))).toBe(true);

  await app.press("id:news-settings-tab-about");
  await app.waitFor("id:news-about-version");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("0.0.1")));
});

test("reader flow loads blocks, archives, and snapshot entry is explicitly disabled", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.waitUntil(() => app.texts().includes("AI 新模型发布"));
  await app.press("id:news-item-i1");
  await app.waitFor("id:news-detail");

  await app.press("id:news-reader-open");
  await app.waitFor("id:news-reader");
  await app.waitUntil(() => invokes(app, "news.read-item").length === 1);
  await app.waitUntil(() => app.texts().includes("阅读标题") && app.texts().includes("正文第一段内容"));
  expect(app.enabled("id:news-reader-mode-original")).toBe(false);
  expect(app.texts().some((text: string) => text.includes("原文快照暂不可用"))).toBe(true);
  expect(invokes(app, "news.capture-page").length).toBe(0);

  await app.press("id:news-reader-archive");
  await app.waitUntil(() => invokes(app, "news.archive-item-content").length === 1);
  await app.waitUntil(() => invokes(app, "news.archive-item-content")[0]?.itemId === "i1");
  await app.waitFor("text:正文已保存到本机");

  await app.press("id:news-reader-back");
  await app.waitUntil(() => !app.shows("id:news-reader"));
  expect(app.shows("id:news-detail-summary")).toBe(true);
});

test("hot board: failed state shows error kind, auth hint and settings entry", async () => {
  const backend = makeBackend();
  const now = Date.now();
  backend.state.hotBoards.weibo = {
    provider: "weibo",
    state: "failed",
    entries: [],
    fetchedAt: now,
    stale: false,
    errorKind: "auth.required",
    errorDetail: "cookie expired",
  };
  const app = await openNews(backend);
  await app.press("id:news-view-hot");
  await app.waitFor("id:news-hot");
  await app.press("id:news-hot-provider-weibo");
  await app.waitFor("id:news-hot-error");
  expect(app.texts().join(" ")).toContain("需要先配置该平台的登录凭据");
  expect(app.texts().join(" ")).toContain("cookie expired");
  expect(app.texts().join(" ")).toContain("添加该平台的浏览器 Cookie");
  expect(app.shows("id:news-hot-empty")).toBe(false);
  expect(app.shows("id:news-hot-open-settings-auth")).toBe(true);
});

test("detail: feed stays mounted behind the detail overlay and returns to it", async () => {
  const backend = makeBackend();
  const app = await openNews(backend);
  await app.waitUntil(() => app.shows("id:news-item-i1"));
  await app.press("id:news-item-i1");
  await app.waitFor("id:news-detail");
  expect(app.shows("id:news-feed")).toBe(true);
  expect(app.shows("id:news-detail-overlay")).toBe(true);
  await app.press("id:news-detail-back");
  await app.waitUntil(() => !app.shows("id:news-detail"));
  expect(app.shows("id:news-feed")).toBe(true);
  expect(app.shows("id:news-item-i1")).toBe(true);
});

test("mobile: horizontal swipe switches today / hot / saved", async () => {
  const backend = makeBackend();
  const app = await openNews(backend, "android");
  await app.waitFor("id:news-feed");
  await app.drag("id:news-view", { x: -120, y: 0 });
  await app.waitFor("id:news-hot");
  await app.drag("id:news-view", { x: 120, y: 0 });
  await app.waitFor("id:news-feed");
});
