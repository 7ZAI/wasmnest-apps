import { expect, open, test } from "nsh/test";
import { makeBackend, openParams, type FakeBackend } from "../../shared/__tests__/fakeHost";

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

test("移动端不提供 Agent Hub：深链进入显示显性说明", async () => {
  const backend = makeBackend();
  const app = await openAt(backend, "/agents");
  await app.waitFor("id:bedcode-mobile-unavailable");
  expect(app.texts().join(" ")).toContain("仅桌面端");
});
