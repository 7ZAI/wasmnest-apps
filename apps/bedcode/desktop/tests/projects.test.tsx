import { expect, open, test } from "nsh/test";
import { hostCalls, invokes, makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

async function openAt(backend: FakeBackend, route: string) {
  const app = await open("../App.tsx", {
    host: { params: openParams("linux", { initialRoute: route }), handlers: backend.handlers },
    width: 1280,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("项目列表：卡片展示与打开工作台", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects");
  await app.waitFor("id:project-card-p1");
  const text = app.texts().join(" ");
  expect(text).toContain("Demo 项目");
  expect(text).toContain("/home/user/demo");
  expect(text).toContain("linux");

  await app.press("id:project-open-p1");
  await app.waitFor("id:bedcode-workbench");
  expect(app.texts().join(" ")).toContain("Pi 运行");
});

test("新建项目：目录选择与 project.create 参数", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects");
  await app.waitFor("id:projects-create");
  await app.press("id:projects-create");
  await app.waitFor("id:project-form");
  await app.type("id:project-form-dir", "/home/user/new-project");
  await app.press("id:project-form-submit");
  const calls = invokes(app, "project.create");
  expect(calls.length).toBe(1);
  expect(calls[0].workingDir).toBe("/home/user/new-project");
  expect(calls[0].environment).toBe("linux");
});

test("工作台：文件树展开、Markdown 预览与代码查看", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.waitFor("id:file-node-README.md");
  await app.press("id:file-node-README.md");
  await app.waitFor("id:markdown-preview");
  expect(app.texts().join(" ")).toContain("hello");

  await app.press("id:file-node-src");
  await app.waitFor("id:file-node-src/main.ts");
  await app.press("id:file-node-src/main.ts");
  await app.waitFor("id:code-viewer");
  const reads = invokes(app, "project.file-content");
  expect(reads[reads.length - 1]).toEqual({
    projectId: "p1",
    filePath: "src/main.ts",
  });
});

test("工作台：Git 页签展示提交", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.press("id:workbench-tab-git");
  await app.waitFor("id:git-log");
  expect(app.texts().join(" ")).toContain("初始化项目");
  expect(app.texts().join(" ")).toContain("dev");
});

test("工作台：启动与停止运行", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.waitFor("id:run-start");
  await app.press("id:run-start");
  const starts = invokes(app, "run.start");
  expect(starts.length).toBe(1);
  expect(starts[0].projectId).toBe("p1");
  expect(starts[0].agentId).toBe("");

  await app.waitFor("id:run-stop-run-1");
  await app.press("id:run-stop-run-1");
  expect(invokes(app, "session.close")[0]).toEqual({ sessionId: "run-1" });
});
test("工作台：文件 Diff 展示", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.waitFor("id:file-node-README.md");
  await app.press("id:file-node-README.md");
  await app.waitFor("id:file-toggle-diff");
  await app.press("id:file-toggle-diff");
  await app.waitFor("id:file-diff");
  await app.waitUntil(() => app.texts().join(" ").includes("export const y = 2;"));
  expect(invokes(app, "project.file-diff")[0]).toEqual({
    projectId: "p1",
    filePath: "README.md",
  });
});
test("工作台：多标签打开、切换与关闭", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:file-node-README.md");
  await app.press("id:file-node-README.md");
  await app.waitFor("id:file-tab-README.md");
  await app.press("id:file-node-src");
  await app.waitFor("id:file-node-src/main.ts");
  await app.press("id:file-node-src/main.ts");
  await app.waitFor("id:file-tab-src/main.ts");
  expect(app.shows("id:file-tab-README.md")).toBe(true);
  await app.press("id:file-tab-README.md");
  await app.waitFor("id:markdown-preview");
  await app.press("id:file-tab-close-src/main.ts");
  await app.waitUntil(() => !app.shows("id:file-tab-src/main.ts"));
});

test("工作台：文件内查找与跳行", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:file-node-src");
  await app.press("id:file-node-src");
  await app.waitFor("id:file-node-src/main.ts");
  await app.press("id:file-node-src/main.ts");
  await app.waitFor("id:code-viewer");
  await app.press("id:file-find-toggle");
  await app.waitFor("id:file-find");
  await app.type("id:file-find-input", "export");
  await app.waitUntil(() => app.texts().join(" ").includes("1/1"));
  await app.type("id:file-find-goto", "1");
  await app.press("id:file-find-goto-submit");
  expect(app.shows("id:file-find")).toBe(true);
});

test("工作台：代码大纲加载并展示符号", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:file-node-src");
  await app.press("id:file-node-src");
  await app.waitFor("id:file-node-src/main.ts");
  await app.press("id:file-node-src/main.ts");
  await app.waitFor("id:code-viewer");
  await app.press("id:file-outline-toggle");
  await app.waitFor("id:file-outline-symbol-0");
  expect(app.texts().join(" ")).toContain("main");
  expect(invokes(app, "code.outline")[0]).toEqual({ projectId: "p1", filePath: "src/main.ts" });
});

test("工作台：跳定义展示候选并调用命令", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:file-node-src");
  await app.press("id:file-node-src");
  await app.waitFor("id:file-node-src/main.ts");
  await app.press("id:file-node-src/main.ts");
  await app.waitFor("id:code-viewer");
  await app.press("id:file-definition-toggle");
  await app.waitFor("id:file-definition-candidate-0");
  expect(invokes(app, "code.definition")[0].filePath).toBe("src/main.ts");
});

test("工作台：Git 提交图展示分支与提交行", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.press("id:workbench-tab-git");
  await app.waitFor("id:git-commit-row");
  expect(app.texts().join(" ")).toContain("dev");
  expect(app.texts().join(" ")).toContain("初始化项目");
});

test("工作台：代码查看设置持久化", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:file-node-README.md");
  await app.press("id:files-settings-toggle");
  await app.waitFor("id:code-settings");
  await app.press("id:code-settings-linenumbers");
  await app.waitUntil(() =>
    hostCalls(app, "app.storage.set").some(
      (call) => call.key === "project.codeSettings" && call.value?.lineNumbers === false,
    ),
  );
});

test("工作台：结构化运行诊断面板", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.waitFor("id:run-diagnostics-run-2");
  await app.press("id:run-diagnostics-run-2");
  await app.waitFor("id:structured-run-panel");
  await app.waitUntil(() => app.texts().join(" ").includes("acp handshake ok"));
  expect(invokes(app, "run.diagnostics")[0]).toEqual({ runId: "run-2" });
});

test("项目列表：排序与筛选控件可用", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects");
  await app.waitFor("id:project-card-p1");
  expect(app.shows("id:projects-sort")).toBe(true);
  expect(app.shows("id:projects-filter")).toBe(true);
});
