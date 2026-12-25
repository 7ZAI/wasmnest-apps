import { describe, expect, test } from "nsh/test";
import { normalizeLocale, translate } from "../../shared/i18n/index";
import { isAppPalette, isMobilePlatform } from "../../shared/types";
import { parseRoute } from "../../shared/store";
import { PALETTE_META, paletteTheme } from "../../shared/theme/palettes";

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
    expect(parseRoute("/agents/skills")).toEqual({
      name: "agents",
      path: "/agents/skills",
      params: {},
    });
    expect(parseRoute("/agents/skills/preview/demo-skill")).toEqual({
      name: "skill-preview",
      path: "/agents/skills/preview/demo-skill",
      params: { id: "demo-skill" },
    });
    expect(parseRoute("/agents/skills/edit/my%20skill")).toEqual({
      name: "skill-editor",
      path: "/agents/skills/edit/my%20skill",
      params: { id: "my skill" },
    });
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

  test("色板主题：warm 还原内置主题，其余色板给出明暗两套完整 token", () => {
    expect(paletteTheme("warm")).toBeNull();
    expect(PALETTE_META.ocean.swatches).toEqual({
      page: "#f2f7f9",
      card: "#fafcfd",
      primary: "#0e7490",
    });
    const ocean = paletteTheme("ocean");
    expect(ocean?.cssVars.light?.background).toBe("#f2f7f9");
    expect(ocean?.cssVars.light?.primary).toBe("#0e7490");
    expect(ocean?.cssVars.light?.card).toBe("#fafcfd");
    expect(ocean?.cssVars.light?.["font-sans"]).toContain("Noto Sans");
    expect(ocean?.cssVars.light?.radius).toBe("10px");
    expect(ocean?.cssVars.dark?.background).toBe("#0b1620");
    expect(ocean?.cssVars.dark?.primary).toBe("#5fd0e8");
    expect(ocean?.cssVars.dark?.card).toBe("#152430");
  });
});