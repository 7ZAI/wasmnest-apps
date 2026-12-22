import { expect, open, test } from "nsh/test";

const params = {
  appId: "com.wasmnest.lanbitou",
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

interface FakeNote {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
  filePath: string;
}

function hostError(code: string, id = "r1") {
  return Object.assign(new Error(JSON.stringify({ code, request_id: id })), {
    code: "ERR_NSH_HOST_ERROR",
  });
}

function deriveTitle(content: string): string {
  const line = content.split("\n").find((item) => item.trim() !== "") ?? "";
  const title = line.replace(/^#+\s*/, "").trim();
  return title || "Untitled";
}

function makeBackend() {
  const now = Date.now();
  let tick = now + 2000;
  const state = {
    notes: {
      scratch: {
        id: "scratch",
        title: "--- 2026-12-20 周日 10:00 ---",
        content: "# 欢迎使用\n\n临时记事正文",
        createdAt: now - 1_000,
        updatedAt: now - 1_000,
        filePath: "/notes/scratch.md",
      } as FakeNote,
      a: {
        id: "a",
        title: "旧笔记",
        content: "# 旧笔记\n\n笔记甲的正文",
        createdAt: now - 7_200_000,
        updatedAt: now - 1_800_000,
        filePath: "/notes/a.md",
      } as FakeNote,
      b: {
        id: "b",
        title: "另一篇",
        content: "# 另一篇\n\n笔记乙的正文",
        createdAt: now - 9_000_000,
        updatedAt: now - 5_400_000,
        filePath: "/notes/b.md",
      } as FakeNote,
    } as Record<string, FakeNote>,
    archives: [] as Array<{ id: string; title: string; fileName: string; size: number }>,
    archiveContent: {} as Record<string, string>,
    settings: {
      autoSaveMode: "realtime",
      autoSaveDebounce: 500,
      theme: "system",
      fontSize: 14,
      fontFamily: "monospace",
      language: "zh-CN",
      viewMode: "split",
      timeDivider: {
        enabled: true,
        format: "--- {{date}} {{weekday}} {{time}} ---",
        position: "bottom",
        triggerInterval: 5,
      },
    } as Record<string, any>,
    context: {
      lastOpenedNoteId: null,
      cursorPosition: null,
      scrollPosition: null,
      lastEditTimestamp: null,
      deletedDividerNotes: [] as string[],
    } as Record<string, any>,
    clipboard: "剪贴板文本" as string | null,
    failing: {} as Record<string, string>,
    nextId: 1,
  };

  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      if (state.failing[command]) throw hostError(state.failing[command], `fail-${command}`);
      switch (command) {
        case "lanbitou.read-settings":
          return state.settings;
        case "lanbitou.save-settings":
          state.settings = args.settings;
          return state.settings;
        case "lanbitou.read-context":
          return state.context;
        case "lanbitou.save-context":
          state.context = args.context;
          return { ok: true };
        case "lanbitou.list-notes":
          return Object.values(state.notes);
        case "lanbitou.search-notes": {
          const query = String(args.query ?? "");
          return Object.values(state.notes).filter(
            (note) => note.title.includes(query) || note.content.includes(query),
          );
        }
        case "lanbitou.ensure-scratch":
          return state.notes.scratch;
        case "lanbitou.open-note": {
          const note = state.notes[String(args.id)];
          if (!note) throw hostError("ERR_NOT_FOUND");
          return note;
        }
        case "lanbitou.save-note": {
          const note = state.notes[String(args.id)];
          if (!note) throw hostError("ERR_NOT_FOUND");
          note.content = String(args.content ?? "");
          note.title = deriveTitle(note.content);
          note.updatedAt = ++tick;
          return note;
        }
        case "lanbitou.create-note": {
          const id = `note-${state.nextId++}`;
          const note: FakeNote = {
            id,
            title: "Untitled",
            content: "",
            createdAt: ++tick,
            updatedAt: tick,
            filePath: `/notes/${id}.md`,
          };
          state.notes[id] = note;
          return note;
        }
        case "lanbitou.delete-note":
          delete state.notes[String(args.id)];
          return { success: true };
        case "lanbitou.rename-note": {
          const note = state.notes[String(args.id)];
          if (!note) throw hostError("ERR_NOT_FOUND");
          note.title = String(args.title);
          const first = note.content.split("\n")[0] ?? "";
          note.content = first.startsWith("# ")
            ? `# ${note.title}\n${note.content.split("\n").slice(1).join("\n")}`
            : `# ${note.title}\n${note.content}`;
          note.updatedAt = ++tick;
          return note;
        }
        case "lanbitou.list-archives":
          return state.archives;
        case "lanbitou.archive-scratch": {
          const scratch = state.notes.scratch;
          const archive = {
            id: String(args.today),
            title: String(args.today),
            fileName: `${args.today}.md`,
            size: scratch.content.length,
          };
          state.archives = [archive, ...state.archives.filter((a) => a.id !== archive.id)];
          state.archiveContent[archive.id] = scratch.content;
          scratch.content = "";
          scratch.title = "";
          scratch.updatedAt = ++tick;
          return { archive, source: { ...scratch } };
        }
        case "lanbitou.open-archive": {
          const archive = state.archives.find((a) => a.id === args.id);
          if (!archive) throw hostError("ERR_NOT_FOUND");
          return { archive, content: state.archiveContent[archive.id] ?? "" };
        }
        case "lanbitou.clipboard-read":
          return { text: state.clipboard };
        case "lanbitou.clipboard-write":
          state.clipboard = String(args.text ?? "");
          return { written: true };
        default:
          throw hostError("ERR_UNKNOWN_COMMAND");
      }
    },
  };

  return {
    state,
    handlers,
    calls(app: any, command: string) {
      return app
        .host.calls()
        .filter((call: any) => call.name === "app.invoke" && call.data?.command === command)
        .map((call: any) => call.data?.args);
    },
  };
}

async function openApp(backend: ReturnType<typeof makeBackend>, width = 1200, height = 800) {
  const app = await open("../../App.tsx", {
    host: { params, handlers: backend.handlers },
    width,
    height,
    platform: "linux",
  });
  await app.waitFor("id:note-editor");
  return app;
}

test("loads settings, context and notes, then opens the scratch note", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);

  await app.waitUntil(() => app.texts().some((text: string) => text.includes("临时记事正文")));
  await app.waitFor("id:note-editor");
  expect(app.texts()).toContain("笔记");
  expect(app.texts()).toContain("归档");
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/")).toBe(
    true,
  );
  expect(backend.calls(app, "lanbitou.read-settings").length).toBe(1);
  expect(backend.calls(app, "lanbitou.read-context").length).toBe(1);
  expect(backend.calls(app, "lanbitou.list-notes").length).toBe(1);
  expect(backend.calls(app, "lanbitou.ensure-scratch").length).toBe(1);
  expect(backend.calls(app, "lanbitou.open-note")).toEqual([{ id: "scratch" }]);
  expect(app.texts()).toContain("临时记事");
  expect(app.shows("id:note-item-a")).toBe(true);
  expect(app.shows("id:note-item-b")).toBe(true);
});

test("selects another note, creates a new note and filters with search", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);
  await app.waitFor("id:note-editor");

  await app.press("id:note-item-a");
  await app.waitUntil(() =>
    app.texts().some((text: string) => text.includes("笔记甲的正文")),
  );
  expect(backend.calls(app, "lanbitou.open-note").slice(-1)).toEqual([{ id: "a" }]);

  await app.press("id:sidebar-new-note");
  await app.waitUntil(() => backend.calls(app, "lanbitou.create-note").length === 1);
  await app.waitFor("id:note-item-note-1");
  expect(backend.calls(app, "lanbitou.create-note")[0]).toEqual(null);

  await app.type("id:search-input", "旧");
  await app.waitUntil(() =>
    backend.calls(app, "lanbitou.search-notes").some((args: any) => args?.query === "旧"),
  );
  await app.waitUntil(() => !app.shows("id:note-item-note-1") && app.shows("id:note-item-a"));

  await app.press("id:search-clear");
  await app.waitUntil(() => backend.calls(app, "lanbitou.list-notes").length >= 2);
  await app.waitFor("id:note-item-note-1");
});

test("renames a note inline and deletes only after confirmation", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);

  await app.press("id:note-rename-a");
  await app.waitFor("id:note-title-input-a");
  await app.clear("id:note-title-input-a");
  await app.type("id:note-title-input-a", "会议记录");
  await app.submit("id:note-title-input-a");
  await app.waitUntil(() =>
    backend.calls(app, "lanbitou.rename-note").some((args: any) => args?.title === "会议记录"),
  );
  await app.waitUntil(() => app.texts().includes("会议记录"));

  await app.press("id:note-delete-a");
  await app.waitFor("id:delete-confirm-dialog");
  expect(app.texts().join("")).toContain("会议记录");
  await app.press("id:delete-confirm-cancel");
  await app.waitUntil(() => !app.shows("id:delete-confirm-dialog"));
  expect(backend.calls(app, "lanbitou.delete-note").length).toBe(0);

  await app.press("id:note-delete-a");
  await app.waitFor("id:delete-confirm-ok");
  await app.press("id:delete-confirm-ok");
  await app.waitUntil(() => backend.calls(app, "lanbitou.delete-note").length === 1);
  expect(backend.calls(app, "lanbitou.delete-note")[0]).toEqual({ id: "a" });
  await app.waitUntil(() => !app.shows("id:note-item-a"));
  expect(backend.state.notes.a).toBeUndefined();
});

test("saves immediately, inserts a time divider and persists view mode changes", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);
  await app.waitFor("id:note-editor");

  await app.press("id:save-note");
  await app.waitUntil(() => backend.calls(app, "lanbitou.save-note").length === 1);
  const saved = backend.calls(app, "lanbitou.save-note")[0];
  expect(saved.id).toBe("scratch");
  expect(saved.content).toContain("欢迎使用");
  await app.waitFor("text:已保存");

  await app.press("id:insert-time-divider");
  await app.waitUntil(() =>
    backend
      .calls(app, "lanbitou.save-note")
      .some((args: any) => typeof args?.content === "string" && args.content.includes("--- 20")),
  );

  await app.press("id:view-mode-edit");
  await app.waitUntil(() => !app.shows("id:markdown-preview"));
  await app.waitUntil(() =>
    backend
      .calls(app, "lanbitou.save-settings")
      .some((args: any) => args?.settings?.viewMode === "edit"),
  );

  await app.press("id:view-mode-preview");
  await app.waitUntil(() => app.shows("id:markdown-preview") && !app.shows("id:note-editor"));
  await app.waitUntil(() =>
    backend
      .calls(app, "lanbitou.save-settings")
      .some((args: any) => args?.settings?.viewMode === "preview"),
  );

  await app.press("id:view-mode-split");
  await app.waitUntil(() => app.shows("id:note-editor") && app.shows("id:markdown-preview"));
});

test("settings dialog changes auto save mode and language, then saves", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);

  await app.press("id:open-settings");
  await app.waitFor("id:settings-dialog");
  expect(app.shows("id:setting-auto-save-debounce")).toBe(true);

  await app.press("id:setting-auto-save-mode-trigger");
  await app.waitFor("text:失焦时");
  await app.press("text:失焦时");
  await app.waitUntil(() => !app.shows("id:setting-auto-save-debounce"));

  await app.press("id:setting-language-trigger");
  await app.waitFor("text:English");
  await app.press("text:English");
  await app.waitUntil(() => app.texts().includes("New Note"));

  await app.press("id:settings-save");
  await app.waitUntil(() => backend.calls(app, "lanbitou.save-settings").length >= 1);
  const saved = backend.calls(app, "lanbitou.save-settings")[0].settings;
  expect(saved.autoSaveMode).toBe("onBlur");
  expect(saved.language).toBe("en");
  await app.waitUntil(() => !app.shows("id:settings-dialog"));
  expect(app.shows("id:open-settings")).toBe(true);
});

test("clipboard failures and paste paths stay visible", async () => {
  const backend = makeBackend();
  backend.state.failing["lanbitou.clipboard-read"] = "ERR_PERMISSION_DENIED";
  const app = await openApp(backend);
  await app.waitFor("id:note-editor");

  await app.press("id:paste-clipboard");
  await app.waitFor("text:读取剪贴板失败");

  delete backend.state.failing["lanbitou.clipboard-read"];
  backend.state.clipboard = null;
  await app.press("id:paste-clipboard");
  await app.waitFor("text:剪贴板为空或没有文本内容");

  backend.state.clipboard = "插入的文本";
  await app.press("id:paste-clipboard");
  await app.waitUntil(() =>
    backend
      .calls(app, "lanbitou.save-note")
      .some((args: any) => typeof args?.content === "string" && args.content.includes("插入的文本")),
  );
});

test("archives the scratchpad, opens the read-only archive and consumes back requests", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);
  await app.waitFor("id:note-editor");

  await app.press("id:archive-scratch");
  await app.waitFor("id:archive-confirm-dialog");
  await app.press("id:archive-confirm-ok");
  await app.waitUntil(() => backend.calls(app, "lanbitou.archive-scratch").length === 1);
  const archiveArgs = backend.calls(app, "lanbitou.archive-scratch")[0];
  expect(archiveArgs.today).toBe(archiveArgs.fallbackStart);
  expect(/^\d{4}-\d{2}-\d{2}$/.test(String(archiveArgs.today))).toBe(true);
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("已归档")));
  expect(backend.state.notes.scratch.content).toBe("");

  await app.press("id:sidebar-tab-archives");
  await app.waitFor(`id:archive-item-${archiveArgs.today}`);
  await app.press(`id:archive-item-${archiveArgs.today}`);
  await app.waitFor("id:archive-banner");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("欢迎使用")));
  expect(app.shows("id:archive-editor")).toBe(true);

  await app.press("id:archive-close");
  await app.waitUntil(() => !app.shows("id:archive-banner"));

  await app.press("id:open-settings");
  await app.waitFor("id:settings-dialog");
  await app.host.send("backRequest", { requestId: 5 });
  await app.waitUntil(() => !app.shows("id:settings-dialog"));
  await app.waitUntil(() =>
    app
      .host.calls()
      .some((call: any) => call.name === "app.backResult" && call.data?.id === 5 && call.data?.consumed === true),
  );

  await app.host.send("backRequest", { requestId: 6 });
  await app.waitUntil(() =>
    app
      .host.calls()
      .some((call: any) => call.name === "app.backResult" && call.data?.id === 6 && call.data?.consumed === false),
  );
});

test("keyboard: mod+\\ toggles sidebar and mod+f opens/focuses search", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);
  await app.waitFor("id:sidebar");
  await app.keyboard.press("mod+\\");
  await app.waitUntil(() => !app.shows("id:sidebar"));
  await app.keyboard.press("mod+f");
  await app.waitFor("id:sidebar");
  await app.waitFor("id:search-input");
});

test("rename: Escape cancels and blur commits a non-empty title", async () => {
  const backend = makeBackend();
  const app = await openApp(backend);

  await app.press("id:note-rename-a");
  await app.waitFor("id:note-title-input-a");
  await app.clear("id:note-title-input-a");
  await app.type("id:note-title-input-a", "不应保存");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:note-title-input-a"));
  expect(
    backend.calls(app, "lanbitou.rename-note").some((args: any) => args?.title === "不应保存"),
  ).toBe(false);

  await app.press("id:note-rename-a");
  await app.waitFor("id:note-title-input-a");
  await app.clear("id:note-title-input-a");
  await app.type("id:note-title-input-a", "失焦保存");
  await app.press("id:note-item-b");
  await app.waitUntil(() =>
    backend.calls(app, "lanbitou.rename-note").some((args: any) => args?.title === "失焦保存"),
  );
});
test("narrow window auto-collapses the sidebar and the toolbar toggles it back", async () => {
  const backend = makeBackend();
  const app = await openApp(backend, 800, 700);

  expect(app.shows("id:sidebar")).toBe(false);
  expect(app.shows("id:toolbar")).toBe(true);

  await app.press("id:toggle-sidebar");
  await app.waitFor("id:sidebar");

  await app.press("id:toggle-sidebar");
  await app.waitUntil(() => !app.shows("id:sidebar"));
});
