import { expect, open, test } from "nsh/test";
const params = {
  appId: "com.wasmnest.latency-bench",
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

interface EchoCall {
  mode: string;
  payload: string;
}

function makeHost(overrides: Record<string, unknown> = {}) {
  const echoCalls: EchoCall[] = [];
  let noopCalls = 0;
  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": () => ({ ok: true }),
    "app.invoke": (data: any) => {
      if (data?.command === "bench.noop") {
        noopCalls += 1;
        return { ok: true };
      }
      if (data?.command === "bench.echo") {
        const args = (data.args ?? {}) as EchoCall;
        echoCalls.push({ mode: args.mode, payload: args.payload });
        return { mode: args.mode, len: args.payload.length, hash: 6832 };
      }
      throw Object.assign(new Error(JSON.stringify({ code: "ERR_UNKNOWN_COMMAND", request_id: "r0" })), {
        code: "ERR_NSH_HOST_ERROR",
      });
    },
    ...overrides,
  };
  return { handlers, echoCalls, noopCount: () => noopCalls };
}

test("renders the initial state and reports the root route", async () => {
  const host = makeHost();
  const app = await open("../../App.tsx", { host: { params, handlers: host.handlers }, width: 900, height: 700, platform: "linux" });
  await app.waitFor("id:latency-bench-root");
  expect(app.texts()).toContain("Latency Bench");
  expect(app.texts()).toContain("尚未运行：点任意体积档开始");
  expect(app.host.calls().length).toBe(0);
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/")).toBe(true);
});

test("0 B runs bench.noop and records a readable success row", async () => {
  const host = makeHost();
  const app = await open("../../App.tsx", { host: { params, handlers: host.handlers }, width: 900, height: 700, platform: "linux" });
  await app.waitFor("id:bench-run-0");

  await app.press("id:bench-run-0");
  await app.waitFor("id:bench-result-1");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("全环")));
  expect(host.noopCount()).toBe(1);
  expect(app.host.calls()).toContainEqual({
    name: "app.invoke",
    data: { command: "bench.noop", args: null },
  });
  expect(app.texts()).toContain("#1 · 0 B (noop) · noop");
  expect(app.texts().some((text: string) => text.startsWith("命令 "))).toBe(true);
  expect(app.texts()).toContain("len — B · hash —");
});

test("ack and full echo modes reach bench.echo with the selected payload size", async () => {
  const host = makeHost();
  const app = await open("../../App.tsx", { host: { params, handlers: host.handlers }, width: 900, height: 700, platform: "linux" });
  await app.waitFor("id:bench-mode-full");

  await app.press("id:bench-run-1kb");
  await app.waitFor("id:bench-result-1");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("全环")));
  expect(host.echoCalls.length).toBe(1);
  expect(host.echoCalls[0].mode).toBe("ack");
  expect(host.echoCalls[0].payload.length).toBe(1024);
  expect(app.texts()).toContain("len 1024 B · hash 1ab0");

  await app.press("id:bench-mode-full");
  await app.waitFor("text:full（同体积回显）");
  await app.press("id:bench-run-16kb");
  await app.waitFor("id:bench-result-2");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("16 KB · full")));
  expect(host.echoCalls.length).toBe(2);
  expect(host.echoCalls[1].mode).toBe("full");
  expect(host.echoCalls[1].payload.length).toBe(16 * 1024);
  expect(app.texts()).toContain("#2 · 16 KB · full");
  expect(app.texts()).toContain("len 16384 B · hash 1ab0");
});

test("host rejections stay visible in the result row and the record", async () => {
  const host = makeHost({
    "app.invoke": (data: any) => {
      if (data?.command === "bench.echo") {
        throw Object.assign(
          new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r-9" })),
          { code: "ERR_NSH_HOST_ERROR" },
        );
      }
      return { ok: true };
    },
  });
  const app = await open("../../App.tsx", { host: { params, handlers: host.handlers }, width: 900, height: 700, platform: "linux" });
  await app.waitFor("id:bench-run-1kb");

  await app.press("id:bench-run-1kb");
  await app.waitFor("text:失败：ERR_PERMISSION_DENIED");
  expect(app.texts()).toContain("#1 · 1 KB · ack");
  expect(app.texts().some((text: string) => text.includes("len "))).toBe(false);
});
