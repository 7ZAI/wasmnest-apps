import { expect, open, test } from "nsh/test";

const params = {
  appId: "com.wasmnest.news",
  uiContract: "nsh-ui/1",
  initialRoute: "/",
  locale: "zh-CN",
  theme: { preset: "default", mode: "system", resolved: "light" },
  platform: "android",
  surface: "main",
  contribution: false,
  appsControl: false,
  assets: [],
};

function makeBackend() {
  const now = Date.now();
  const state = {
    items: [
      {
        id: "m1",
        title: "移动端信息流条目",
        url: "https://example.com/m1",
        summary: "移动摘要",
        publishedAt: now - 10 * 60_000,
        firstSeenAt: now - 20 * 60_000,
        sourceId: "s1",
        sourceName: "源一",
        circleId: "tech",
        circleName: "科技",
        read: false,
        favorite: false,
        originCount: 1,
        score: 1,
      },
    ],
    circles: [{ id: "tech", name: "科技", weight: 1, sortOrder: 0, createdAt: 1, sourceCount: 1 }],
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
        state: { failCount: 0 },
      },
    ],
    settings: {
      aiEnabled: false,
      aiBaseUrl: "",
      aiModel: "",
      aiApiKeyTail: "",
      aiApiKeyLen: 0,
      readerEnabled: false,
      refreshIntervalMinutes: 15,
    } as Record<string, any>,
    commands: [] as string[],
    clipboard: "",
    failHostClipboard: false,
  };

  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "host.clipboard_write": (data: any) => {
      if (state.failHostClipboard) {
        throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNAVAILABLE", request_id: "r1" })), {
          code: "ERR_NSH_HOST_ERROR",
        });
      }
      state.clipboard = String(data?.text ?? "");
      return { ok: true };
    },
    "host.open_external_url": () => ({ ok: true }),
    "host.save_file": () => ({ saved: true, path: "/tmp/export.json" }),
    "host.plugin_list_loaded": () => [],
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      state.commands.push(command);
      switch (command) {
        case "news.list-feed":
          return { items: state.items, windowHours: 24, generatedAt: now, quota: null };
        case "news.list-circles":
          return { circles: state.circles };
        case "news.list-sources":
          return { sources: state.sources };
        case "news.get-settings":
          return state.settings;
        case "news.set-settings":
          Object.assign(state.settings, args);
          return state.settings;
        case "news.quota-status":
          return { newToday: 0, ingestLimit: 200, droppedToday: 0, windowHours: 24 };
        case "news.list-credentials":
          return { credentials: [] };
        case "news.list-fetch-log":
          return { entries: [] };
        case "news.refresh-stale":
          return { results: [], failed: 0, newItems: 0, skipped: 0 };
        case "news.get-item":
          return {
            item: state.items[0],
            origins: [{ sourceId: "s1", sourceName: "源一", rawUrl: state.items[0].url }],
            sourceKind: "hn",
          };
        case "news.mark-read":
          state.items[0].read = !!args.read;
          return { ok: true };
        case "news.copy-link":
          throw Object.assign(new Error(JSON.stringify({ code: "ERR_CONFLICT", request_id: "r2", params: { upstream_code: "port.unsupported" } })), {
            code: "ERR_NSH_HOST_ERROR",
          });
        default:
          throw Object.assign(new Error(JSON.stringify({ code: "ERR_INVALID_REQUEST", request_id: "r3" })), {
            code: "ERR_NSH_HOST_ERROR",
          });
      }
    },
  };
  return { state, handlers };
}

async function openMobile(backend: ReturnType<typeof makeBackend>) {
  const app = await open("../../App.tsx", {
    host: { params, handlers: backend.handlers },
    width: 400,
    height: 800,
    platform: "android",
  });
  await app.waitFor("id:news-feed");
  return app;
}

test("mobile feed renders and settings is an in-app secondary page with route reporting", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.waitUntil(() => app.texts().includes("移动端信息流条目"));
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/today")).toBe(true);

  await app.press("id:news-open-settings");
  await app.waitFor("id:news-settings");
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings")).toBe(true);
  await app.waitFor("id:news-source-s1");
  expect(app.texts()).toContain("新闻设置");

  await app.press("id:news-settings-tab-data");
  await app.waitFor("id:news-settings-pane-data");
  // 阅读设置只在桌面提供（移动端不展示、不调用阅读命令）
  expect(app.shows("id:news-reader-enabled")).toBe(false);
  expect(app.shows("id:news-refresh-interval-60")).toBe(true);

  await app.press("id:news-settings-back");
  await app.waitUntil(() => !app.shows("id:news-settings"));
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/today")).toBe(true);

  const readerCommands = [
    "news.read-item",
    "news.archive-item-content",
    "news.reader-stats",
    "news.clear-reader-cache",
    "news.capture-page",
  ];
  expect(backend.state.commands.some((command) => readerCommands.includes(command))).toBe(false);
});

test("mobile back request closes settings first and falls through to the platform at the root", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.waitUntil(() => app.texts().includes("移动端信息流条目"));

  await app.press("id:news-open-settings");
  await app.waitFor("id:news-settings");
  await app.host.send("backRequest", { requestId: 11 });
  await app.waitUntil(() => !app.shows("id:news-settings"));
  await app.waitUntil(() =>
    app
      .host
      .calls()
      .some((call: any) => call.name === "app.backResult" && call.data?.id === 11 && call.data?.consumed === true),
  );

  await app.host.send("backRequest", { requestId: 12 });
  await app.waitUntil(() =>
    app
      .host
      .calls()
      .some((call: any) => call.name === "app.backResult" && call.data?.id === 12 && call.data?.consumed === false),
  );
});

test("mobile copy falls back to host clipboard and shows the selectable link when both fail", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.waitUntil(() => app.texts().includes("移动端信息流条目"));
  await app.press("id:news-item-m1");
  await app.waitFor("id:news-detail");

  await app.press("id:news-copy");
  await app.waitUntil(() => backend.state.clipboard === "https://example.com/m1");
  await app.waitFor("text:链接已复制");

  backend.state.failHostClipboard = true;
  backend.state.clipboard = "";
  await app.press("id:news-copy");
  await app.waitFor("id:news-copy-fallback");
  expect(app.texts().some((text: string) => text.includes("无法自动复制"))).toBe(true);
  expect(app.shows("id:news-copy-fallback-text")).toBe(true);
});
