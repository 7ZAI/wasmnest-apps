import { describe, expect, test } from "nsh/test";
import { normalizeLocale, translate } from "../../shared/i18n/index";
import { isAppPalette, isMobilePlatform } from "../../shared/types";
import { parseRoute } from "../../shared/store";

describe("路由解析", () => {
  test("静态路由与默认落地页", () => {
    expect(parseRoute("/agents").name).toBe("agents");
    expect(parseRoute("/projects").name).toBe("projects");
    expect(parseRoute("/settings").name).toBe("settings");
    expect(parseRoute("/").path).toBe("/agents");
    expect(parseRoute("/sessions").name).toBe("agents");
  });

  test("动态段：项目 / 编排 / 终端窗口", () => {
    expect(parseRoute("/projects/p-1")).toEqual({
      name: "project-workbench",
      path: "/projects/p-1",
      params: { id: "p-1" },
    });
    expect(parseRoute("/orchestrations/o%201").params.id).toBe("o 1");
    expect(parseRoute("/terminal-window/s-9").name).toBe("terminal-window");
  });

  test("查询串剥离与未知路径 fail-visible", () => {
    expect(parseRoute("/history?device=a").path).toBe("/history");
    expect(parseRoute("/nope").name).toBe("not-found");
  });
});

describe("i18n", () => {
  test("locale 归一与插值", () => {
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale(undefined)).toBe("zh-CN");
    expect(translate("zh-CN", "transfer.unknown.key")).toBe("transfer.unknown.key");
    expect(translate("zh-CN", "app.migrationPendingHint")).toContain("切片");
  });
});

describe("平台与色板判定", () => {
  test("移动平台列表", () => {
    expect(isMobilePlatform("android")).toBe(true);
    expect(isMobilePlatform("harmonyos")).toBe(true);
    expect(isMobilePlatform("linux")).toBe(false);
    expect(isMobilePlatform("windows")).toBe(false);
  });

  test("色板枚举", () => {
    expect(isAppPalette("warm")).toBe(true);
    expect(isAppPalette("violet")).toBe(true);
    expect(isAppPalette("blue")).toBe(false);
    expect(isAppPalette(null)).toBe(false);
  });
});