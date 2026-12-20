import { describe, expect, test } from "nsh/test";
import {
  AUTH_CENTER_CONSUMERS,
  consumerPresence,
  consumerStateError,
} from "../../../shared/consumers";
import { MESSAGES, normalizeLocale, translate } from "../../../shared/i18n";

describe("auth-center pure logic", () => {
  test("consumerPresence maps NSH host states and legacy shapes", () => {
    expect(consumerPresence(undefined)).toBe("missing");
    expect(consumerPresence({ id: "a", state: "active" })).toBe("activated");
    expect(consumerPresence({ id: "a", state: "needs_approval" })).toBe("needsApproval");
    expect(consumerPresence({ id: "a", state: "enabled" })).toBe("loaded");
    expect(consumerPresence({ id: "a", state: "disabled" })).toBe("deactivated");
    expect(consumerPresence({ id: "a", state: { state: "degraded", error: "boom" } })).toBe(
      "degraded",
    );
    expect(consumerPresence({ id: "a", state: "weird" })).toBe("unknown");
    expect(consumerStateError({ id: "a", state: { state: "degraded", error: "boom" } })).toBe(
      "boom",
    );
    expect(consumerStateError({ id: "a", state: "active" })).toBeNull();
    expect(AUTH_CENTER_CONSUMERS.map((c) => c.id)).toEqual([
      "com.wasmnest.bedcode",
      "com.wasmnest.file-transfer",
    ]);
  });

  test("i18n catalogues stay in sync and interpolate parameters", () => {
    expect(Object.keys(MESSAGES["zh-CN"]).sort()).toEqual(Object.keys(MESSAGES.en).sort());
    expect(translate("zh-CN", "consumers.count", { count: "2" })).toBe("2 个接入方");
    expect(translate("en", "keys.rotated", { kid: "g2" })).toBe("Rotated to g2");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
  });
});
