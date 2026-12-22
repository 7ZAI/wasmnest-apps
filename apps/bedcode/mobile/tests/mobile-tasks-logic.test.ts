import { expect, test } from "nsh/test";
import { formatLocalTrigger, parseLocalTrigger } from "../../shared/mobile/tasks/logic";

test("定时触发时间解析：合法本地时间转 UTC ISO", () => {
  const space = parseLocalTrigger("2026-12-21 09:00");
  expect(space).not.toBeNull();
  expect(String(space).includes("T")).toBe(true);
  expect(String(space).endsWith("Z")).toBe(true);
  // 同一时刻空格与 T 分隔等价
  expect(parseLocalTrigger("2026-12-21T09:00")).toBe(space);
  // 往返：ISO 再按本地时区展示应回到原输入
  expect(formatLocalTrigger(String(space))).toBe("2026-12-21 09:00");
});

test("定时触发时间解析：格式与字段越界一律拒绝", () => {
  for (const bad of [
    "",
    "2026-12-21",
    "2026-12-21 09",
    "2026-12-21 09:00:00",
    "2026-13-21 09:00",
    "2026-12-32 09:00",
    "2026-12-21 24:00",
    "2026-12-21 09:60",
    "not-a-time",
  ]) {
    expect(parseLocalTrigger(bad)).toBeNull();
  }
});

test("本地时区展示：非法 ISO 原样返回", () => {
  expect(formatLocalTrigger("garbage")).toBe("garbage");
});