import { expect, open, test } from "nsh/test";
import {
  invokes,
  invokedCommands,
  makeBackend,
  openParams,
  type FakeBackend,
} from "../../shared/__tests__/fakeHost";

async function openMobile(backend: FakeBackend) {
  const app = await open("../App.tsx", {
    host: { params: openParams("android", { initialRoute: "/pairing" }), handlers: backend.handlers },
    width: 420,
    height: 900,
    platform: "android",
  });
  await app.waitFor("id:bedcode-root");
  return app;
}

test("移动端端到端：配对 → 项目 → 启动运行 → 终端订阅 → 任务列表", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);

  // 1. 配对
  await app.waitFor("id:mobile-connection");
  await app.type("id:mobile-pairing-code-input", "482913");
  await app.press("id:mobile-pairing-code-verify");
  await app.waitUntil(() => invokes(app, "bedcode.verify-pairing-code").length === 1);

  // 2. 项目列表
  await app.press("id:mobile-nav-projects");
  await app.waitFor("id:project-card-p1");
  await app.waitUntil(() => invokes(app, "bedcode.list-projects").length > 0);

  // 3. 启动运行
  await app.press("id:project-open-p1");
  await app.waitFor("id:bedcode-workbench");
  await app.press("id:run-start");
  await app.waitUntil(() => invokes(app, "bedcode.start-run").length === 1);

  // 4. 终端订阅（移动端输出走订阅链路）
  await app.waitFor("id:run-open-run-1");
  await app.press("id:run-open-run-1");
  await app.waitFor("id:bedcode-terminal");
  await app.waitUntil(() => invokes(app, "bedcode.list-sessions").length > 0);
  await app.waitUntil(() => invokes(app, "bedcode.subscribe").length > 0);

  // 5. 任务列表（等启动 toast 退场，避免遮住底部导航）
  await app.waitUntil(() => !app.shows("id:app-toast"), { timeout: 5000 });
  await app.press("id:mobile-nav-tasks");
  await app.waitFor("id:bedcode-tasks");
  await app.waitUntil(() => invokes(app, "bedcode.task-queue-list").length > 0);

  const commands = invokedCommands(app);
  for (const expected of [
    "bedcode.verify-pairing-code",
    "bedcode.list-projects",
    "bedcode.start-run",
    "bedcode.list-sessions",
    "bedcode.subscribe",
    "bedcode.task-queue-list",
  ]) {
    expect(commands).toContain(expected);
  }
  expect(commands.every((name) => name.startsWith("bedcode."))).toBe(true);
});
