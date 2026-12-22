import { expect, open, test } from "nsh/test";
import {
  invokes,
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openAt(backend: FakeBackend, route: string) {
  const app = await open("../App.tsx", {
    host: { params: openParams("android", { initialRoute: route }), handlers: backend.handlers },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("移动项目列表：只读展示且无写面入口", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects");
  await app.waitFor("id:project-card-p1");
  expect(app.texts().join(" ")).toContain("Demo 项目");
  expect(app.shows("id:projects-create")).toBe(false);
  expect(app.shows("id:project-rename-p1")).toBe(false);
  expect(app.shows("id:project-remove-p1")).toBe(false);
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});

test("移动项目工作台：运行列表与启动 / 停止走移动命令", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:bedcode-workbench");
  await app.waitFor("id:run-card-run-1");

  await app.press("id:run-start");
  await app.waitUntil(() => invokes(app, "bedcode.start-run").length === 1);
  expect(invokes(app, "bedcode.start-run")[0].projectId).toBe("p1");

  await app.press("id:run-stop-run-1");
  await app.waitUntil(() => invokes(app, "bedcode.stop-session").length === 1);
  expect(invokes(app, "bedcode.stop-session")[0]).toEqual({ sessionId: "run-1" });
  expect(invokedCommands(app).every((name) => name.startsWith("bedcode."))).toBe(true);
});
test("移动项目列表：排序 / 筛选控件在移动隐藏", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects");
  await app.waitFor("id:project-card-p1");
  expect(app.shows("id:projects-sort")).toBe(false);
  expect(app.shows("id:projects-filter")).toBe(false);
});

test("移动项目工作台：运行卡片可见，文件 / Git 区不渲染", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/projects/p1");
  await app.waitFor("id:run-card-run-1");
  expect(app.shows("id:file-tree")).toBe(false);
  expect(app.shows("id:workbench-main-tabs")).toBe(false);
});
