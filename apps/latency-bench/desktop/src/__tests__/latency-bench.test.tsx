import { expect, open, test } from "nsh/test";
import {
  CARD_GRID_MEDIUM_MIN,
  CARD_GRID_WIDE_MIN,
  cardColumns,
} from "../../../shared/ui/card";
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
  expect(app.accessibility("id:bench-mode-full")?.pressed).toBe("true");
  expect(app.accessibility("id:bench-mode-ack")?.pressed).toBe("false");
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

test("cardColumns maps width to wide / medium / single columns", () => {
  expect(cardColumns(CARD_GRID_WIDE_MIN)).toBe(3);
  expect(cardColumns(CARD_GRID_WIDE_MIN - 1)).toBe(2);
  expect(cardColumns(CARD_GRID_MEDIUM_MIN)).toBe(2);
  expect(cardColumns(CARD_GRID_MEDIUM_MIN - 1)).toBe(1);
  expect(cardColumns(CARD_GRID_WIDE_MIN, { wide: 4, medium: 2 })).toBe(4);
  expect(cardColumns(CARD_GRID_MEDIUM_MIN, { wide: 4, medium: 2 })).toBe(2);
  expect(cardColumns(390, { wide: 4, medium: 2 })).toBe(1);
});

test("size tiers adapt 4 / 2 / 1 columns to the card grid width", async () => {
  const host = makeHost();
  const app = await open("../../App.tsx", {
    host: { params, handlers: host.handlers },
    width: 1440,
    height: 900,
    platform: "linux",
  });
  await app.waitFor("id:bench-sizes");

  const fourColumns = () => {
    const a = app.layout("id:bench-run-0");
    const b = app.layout("id:bench-run-1kb");
    const c = app.layout("id:bench-run-16kb");
    const d = app.layout("id:bench-run-128kb");
    const e = app.layout("id:bench-run-1mb");
    return (
      !!a &&
      !!b &&
      !!c &&
      !!d &&
      !!e &&
      Math.abs(a.y - b.y) < 1 &&
      Math.abs(a.y - c.y) < 1 &&
      Math.abs(a.y - d.y) < 1 &&
      e.y > a.y + 1
    );
  };
  await app.waitUntil(fourColumns);
  const firstRow = ["0", "1kb", "16kb", "128kb"].map(
    (id) => app.layout(`id:bench-run-${id}`)!,
  );
  for (let i = 1; i < firstRow.length; i += 1) {
    expect(firstRow[i].x).toBeGreaterThan(firstRow[i - 1].x);
  }
  expect(firstRow[3].x + firstRow[3].width).toBeLessThanOrEqual(1440);
  expect(firstRow[0].clipped).toBe(false);

  await app.setViewport(1000, 800);
  await app.waitUntil(() => {
    const a = app.layout("id:bench-run-0");
    const b = app.layout("id:bench-run-1kb");
    const c = app.layout("id:bench-run-16kb");
    return !!a && !!b && !!c && Math.abs(a.y - b.y) < 1 && c.y > a.y + 1;
  });
  const mediumRow = app.layout("id:bench-run-1kb")!;
  expect(mediumRow.x).toBeGreaterThan(app.layout("id:bench-run-0")!.x);
  expect(app.layout("id:bench-run-16kb")!.y).toBeGreaterThan(
    app.layout("id:bench-run-0")!.y,
  );

  await app.setViewport(390, 844);
  await app.waitUntil(() => {
    const a = app.layout("id:bench-run-0");
    const b = app.layout("id:bench-run-1kb");
    const c = app.layout("id:bench-run-16kb");
    return !!a && !!b && !!c && b.y > a.y + 1 && c.y > b.y + 1;
  });
  const lastTile = app.layout("id:bench-run-8mb")!;
  expect(lastTile.x + lastTile.width).toBeLessThanOrEqual(390);
  expect(lastTile.clipped).toBe(false);
});

test("result rows wrap inside a 390pt window without clipping", async () => {
  const host = makeHost();
  const app = await open("../../App.tsx", {
    host: { params, handlers: host.handlers },
    width: 390,
    height: 844,
    platform: "linux",
  });
  await app.waitFor("id:bench-run-0");
  await app.press("id:bench-run-0");
  await app.waitFor("id:bench-result-1");
  await app.waitUntil(() => app.texts().some((text: string) => text.includes("全环")));
  const root = app.layout("id:latency-bench-root")!;
  const row = app.layout("id:bench-result-1")!;
  expect(root.x).toBe(0);
  expect(root.width).toBe(390);
  expect(row.clipped).toBe(false);
  expect(row.x + row.width).toBeLessThanOrEqual(390);
  expect(row.height).toBeGreaterThan(24);
  expect(app.texts()).toContain("#1 · 0 B (noop) · noop");
  expect(app.texts()).toContain("len — B · hash —");
});
