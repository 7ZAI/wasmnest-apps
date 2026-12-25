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
    expect(PALETTE_META.forest.swatches).toEqual({
      page: "#f6f5ef",
      card: "#fdfcf7",
      primary: "#3e6b4f",
    });
    const forest = paletteTheme("forest");
    expect(forest?.cssVars.light?.background).toBe("#f6f5ef");
    expect(forest?.cssVars.light?.primary).toBe("#3e6b4f");
    expect(forest?.cssVars.dark?.background).toBe("#101713");
    expect(forest?.cssVars.dark?.primary).toBe("#86c49b");
  });
});
// 移动命令面契约：适配层映射的移动命令必须全部在 mobile/plugin.json 声明，
// 防止「页面调用了一个 manifest 未声明的命令」在真机才暴露。
import mobileManifest from "../plugin.json";
import { MOBILE_COMMANDS } from "../../shared/platform/commands";

describe("移动命令面契约", () => {
  test("适配层使用的移动命令都在 manifest 声明", () => {
    const declared = new Set(
      ((mobileManifest as any).contributes?.commands ?? []).map((item: any) => item.id),
    );
    for (const command of MOBILE_COMMANDS) {
      expect(declared.has(command)).toBe(true);
    }
  });
});
