import { describe, expect, test } from "nsh/test";
import { errorKindText, errorText, parseError } from "../../../shared/errors";
import {
  clampWeight,
  clockLabel,
  durationLabel,
  maskLabel,
  relativeLabel,
  stampLabel,
  weightLabel,
} from "../../../shared/format";
import en from "../../../shared/i18n/en";
import { normalizeLocale, translate } from "../../../shared/i18n/index";
import zhCN from "../../../shared/i18n/zh-CN";
import { createLifecycleGuard, isDeactivatedRejection } from "../../../shared/lifecycle";
import { easeInOutCubic, scrollDuration } from "../../../shared/scroll";
import { createSwipeTracker } from "../../../shared/swipe";
import {
  DEFAULT_QUOTA_SETTINGS,
  QUOTA_FIELD_RANGES,
  REFRESH_INTERVAL_OPTIONS,
  UNGROUPED_CIRCLE_ID,
} from "../../../shared/types";
import {
  bytesLabel,
  normalizeUrlForCompare,
  quotaFromSettings,
  validateCircleForm,
  validateCredentialForm,
  validateQuotaForm,
  validateSourceForm,
} from "../../../shared/validation";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("news pure logic", () => {
  test("format helpers produce relative labels and stable clocks", () => {
    const now = 1_000_000_000_000;
    expect(relativeLabel(now - 30 * 1000, now)).toEqual({ key: "news.relative.justNow" });
    expect(relativeLabel(now - 5 * MINUTE, now)).toEqual({
      key: "news.relative.minutes",
      count: 5,
    });
    expect(relativeLabel(now - 3 * HOUR, now)).toEqual({ key: "news.relative.hours", count: 3 });
    expect(relativeLabel(now - 2 * DAY, now)).toEqual({ key: "news.relative.days", count: 2 });
    expect(relativeLabel(now + 10 * MINUTE, now)).toEqual({ key: "news.relative.justNow" });
    expect(clockLabel(0)).toBe("");
    expect(clockLabel(Number.NaN)).toBe("");
    expect(stampLabel(0)).toBe("");
    expect(clockLabel(new Date(2026, 10, 4, 9, 5).getTime())).toBe("09:05");
    expect(stampLabel(new Date(2026, 10, 4, 9, 5).getTime())).toBe("11-04 09:05");
    expect(durationLabel(0)).toBe("0ms");
    expect(durationLabel(340)).toBe("340ms");
    expect(durationLabel(1200)).toBe("1.2s");
    expect(maskLabel("", 0)).toBe("");
    expect(maskLabel("abcd", 32)).toBe("···abcd (32)");
    expect(maskLabel("", 8)).toBe("···· (8)");
    expect(clampWeight(Number.NaN)).toBe(1);
    expect(clampWeight(0.1)).toBe(0.5);
    expect(clampWeight(9)).toBe(2);
    expect(clampWeight(1.234)).toBe(1.234);
    expect(weightLabel(1.2999999)).toBe("1.3");
    expect(weightLabel(9)).toBe("2.0");
  });

  test("error parser classifies backend codes and host envelopes", () => {
    expect(parseError("net.denied: denied")).toEqual({ code: "net.denied", detail: "denied" });
    expect(parseError(new Error("parse.no_feed: not xml"))).toEqual({
      code: "parse.no_feed",
      detail: "not xml",
    });
    expect(parseError("something else: nope")).toEqual({
      code: "unknown",
      detail: "something else: nope",
    });
    const envelope = JSON.stringify({
      code: "ERR_CONFLICT",
      request_id: "r1",
      params: { upstream_code: "ai.disabled", detail: "AI is off" },
    });
    expect(parseError(envelope)).toEqual({ code: "ai.disabled", detail: "AI is off" });
    const hostOnly = JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r2" });
    expect(parseError(hostOnly).code).toBe("unknown");
    expect(parseError(hostOnly).detail).toContain("ERR_PERMISSION_DENIED");

    const t = (key: string, params?: Record<string, unknown>) => translate("zh-CN", key, params);
    expect(errorText(t, "net.denied: denied")).toBe("未授权访问该域名（denied）");
    expect(errorText(t, "something")).toBe("未知错误（something）");
    expect(errorKindText(t, "auth.required")).toBe("需要先配置该平台的登录凭据");
    expect(errorKindText(t, "mystery")).toBe("未知错误");
    expect(errorKindText(t, undefined)).toBe("");
  });

  test("source form validation mirrors backend rules", () => {
    const base = { name: "源", kind: "rss", url: "https://example.com/feed" };
    expect(validateSourceForm({ ...base, name: "  " }, [])).toBe(
      "news.settings.sourceForm.nameRequired",
    );
    expect(validateSourceForm({ ...base, url: "" }, [])).toBe(
      "news.settings.sourceForm.urlRequired",
    );
    expect(validateSourceForm({ ...base, url: "ftp://example.com" }, [])).toBe(
      "news.settings.sourceForm.invalidUrl",
    );
    expect(validateSourceForm(base, [])).toBeNull();
    expect(validateSourceForm(base, ["https://example.com/feed/"])).toBe(
      "news.settings.sourceForm.duplicateUrl",
    );
    // 编辑自身不算重复
    expect(validateSourceForm(base, ["https://example.com/feed/"], "https://example.com/feed")).toBeNull();
    expect(
      validateSourceForm({ ...base, kind: "x-graphql", authId: null }, []),
    ).toBe("news.settings.sourceForm.authRequired");
    expect(
      validateSourceForm({ ...base, kind: "x-graphql", authId: "cred-1" }, []),
    ).toBeNull();
    expect(normalizeUrlForCompare(" https://example.com/feed/// ")).toBe(
      "https://example.com/feed",
    );
  });

  test("circle and credential forms validate required and duplicate fields", () => {
    expect(validateCircleForm("  ", [])).toBe("news.settings.circles.nameRequired");
    expect(validateCircleForm("科技", ["科技"], undefined)).toBe("news.settings.circles.duplicate");
    expect(validateCircleForm("科技", ["科技"], "科技")).toBeNull();
    expect(validateCircleForm("Tech", ["tech"], undefined)).toBe("news.settings.circles.duplicate");
    expect(validateCircleForm("国际", ["科技"], undefined)).toBeNull();

    expect(
      validateCredentialForm({ kind: "x-graphql", label: "", cookie: "c", bearer: "" }),
    ).toBe("news.settings.sourceForm.nameRequired");
    expect(
      validateCredentialForm({ kind: "x-graphql", label: "x", cookie: "", bearer: "" }),
    ).toBe("news.settings.credentials.secretRequired");
    expect(
      validateCredentialForm({ kind: "weibo", label: "wb", cookie: "", bearer: "token" }),
    ).toBe("news.settings.credentials.cookieRequired");
    expect(
      validateCredentialForm({ kind: "weibo", label: "wb", cookie: "sid", bearer: "" }),
    ).toBeNull();
    expect(
      validateCredentialForm({ kind: "x-graphql", label: "x", cookie: "", bearer: "token" }),
    ).toBeNull();
  });

  test("quota validation enforces per-field integer ranges and defaults", () => {
    expect(validateQuotaForm({ ...DEFAULT_QUOTA_SETTINGS })).toBeNull();
    expect(
      validateQuotaForm({ ...DEFAULT_QUOTA_SETTINGS, ingestDailyLimit: 9 }),
    ).toEqual({
      field: "ingestDailyLimit",
      labelKey: "news.settings.quota.ingestDaily",
      min: QUOTA_FIELD_RANGES.ingestDailyLimit.min,
      max: QUOTA_FIELD_RANGES.ingestDailyLimit.max,
    });
    expect(
      validateQuotaForm({ ...DEFAULT_QUOTA_SETTINGS, perSourceLimit: 101 })?.field,
    ).toBe("perSourceLimit");
    expect(
      validateQuotaForm({ ...DEFAULT_QUOTA_SETTINGS, todayTotalLimit: null })?.field,
    ).toBe("todayTotalLimit");
    expect(
      validateQuotaForm({ ...DEFAULT_QUOTA_SETTINGS, perCircleLimit: 10.5 })?.field,
    ).toBe("perCircleLimit");
    expect(quotaFromSettings(null)).toEqual(DEFAULT_QUOTA_SETTINGS);
    expect(quotaFromSettings({ quota: { todayTotalLimit: 50 } })).toEqual({
      ...DEFAULT_QUOTA_SETTINGS,
      todayTotalLimit: 50,
    });
    expect(bytesLabel(0)).toBe("0 B");
    expect(bytesLabel(900)).toBe("900 B");
    expect(bytesLabel(2048)).toBe("2.0 KiB");
    expect(bytesLabel(3 * 1024 * 1024)).toBe("3.0 MiB");
  });

  test("lifecycle guard deactivates once and recognizes deactivated rejections", () => {
    const guard = createLifecycleGuard();
    expect(guard.isActive()).toBe(true);
    expect(guard.assertActive()).toBe(true);
    guard.deactivate("unmount");
    expect(guard.isActive()).toBe(false);
    expect(guard.assertActive()).toBe(false);
    guard.deactivate("command-rejected");
    expect(guard.isActive()).toBe(false);
    expect(createLifecycleGuard().isActive()).toBe(true);

    expect(isDeactivatedRejection({ code: "host.internal", request_id: "r1" })).toBe(true);
    expect(isDeactivatedRejection(new Error("Plugin combo is not running"))).toBe(true);
    expect(isDeactivatedRejection("channel token refused")).toBe(true);
    expect(
      isDeactivatedRejection({ code: "host.internal", request_id: "r1", params: { plugin: "x" } }),
    ).toBe(false);
    expect(isDeactivatedRejection({ code: "net.failed", request_id: "r2" })).toBe(false);
    expect(isDeactivatedRejection(new Error("net.failed: connection reset"))).toBe(false);
  });

  test("mobile scroll easing and swipe tracker follow documented thresholds", () => {
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(1)).toBe(1);
    expect(scrollDuration(0)).toBe(320);
    expect(scrollDuration(100000)).toBe(560);
    expect(scrollDuration(1000) > 320).toBe(true);
    expect(scrollDuration(1000) < 560).toBe(true);

    const tracker = createSwipeTracker();
    tracker.start(100, 100);
    expect(tracker.move(103, 102)).toBe("none");
    expect(tracker.move(80, 102)).toBe("horizontal");
    expect(tracker.end(20, 102)).toBe("left");
    expect(tracker.axis).toBe("none");
    tracker.start(100, 100);
    expect(tracker.move(105, 160)).toBe("vertical");
    expect(tracker.end(300, 160)).toBeNull();
    tracker.start(100, 100);
    tracker.move(180, 104);
    expect(tracker.end(180, 104)).toBe("right");
    tracker.start(100, 100);
    tracker.move(140, 100);
    expect(tracker.end(140, 100)).toBeNull();
    tracker.reset();
    expect(tracker.axis).toBe("none");
  });

  test("constants and i18n catalogues stay consistent", () => {
    expect(UNGROUPED_CIRCLE_ID).toBe("__ungrouped__");
    expect(DEFAULT_QUOTA_SETTINGS).toEqual({
      ingestDailyLimit: 200,
      todayTotalLimit: 100,
      perCircleLimit: 40,
      perSourceLimit: 15,
    });
    expect(REFRESH_INTERVAL_OPTIONS).toEqual([15, 30, 60, 120, 360]);

    const zhRecord = zhCN as unknown as Record<string, string>;
    const enRecord = en as unknown as Record<string, string>;
    expect(Object.keys(enRecord).sort()).toEqual(Object.keys(zhRecord).sort());
    const placeholders = (value: string) => (value.match(/\{[a-zA-Z]+\}/g) ?? []).sort();
    for (const key of Object.keys(zhRecord)) {
      expect(typeof zhRecord[key]).toBe("string");
      expect(zhRecord[key].trim().length > 0).toBe(true);
      expect(enRecord[key].trim().length > 0).toBe(true);
      expect(placeholders(enRecord[key])).toEqual(placeholders(zhRecord[key]));
    }
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale(undefined)).toBe("zh-CN");
    expect(translate("zh-CN", "news.feed.count", { count: 3 })).toBe("3 条");
    expect(translate("en", "news.feed.count", { count: 3 })).toBe("3 items");
    expect(translate("zh-CN", "missing.key.here")).toBe("missing.key.here");
    expect(zhRecord["news.reader.snapshot.unavailable"]).toContain("原文快照");
  });
});
