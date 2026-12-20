import { describe, expect, test } from "nsh/test";
import zhCN from "../../../../shared/i18n/zh-CN";
import en from "../../../../shared/i18n/en";
import { createTranslator, normalizeLocale, translate } from "../../../../shared/i18n";

describe("shared/i18n 合并后完整性", () => {
  test("zh-CN 与 en 的 key 集合完全一致", () => {
    const zhKeys = Object.keys(zhCN).sort();
    const enKeys = Object.keys(en).sort();
    expect(enKeys).toEqual(zhKeys);
  });

  test("文案值非空（双语）", () => {
    for (const dict of [zhCN, en] as Array<Record<string, string>>) {
      for (const [key, value] of Object.entries(dict)) {
        expect(typeof value).toBe("string");
        expect(`${key}:${value.trim().length > 0}`).toBe(`${key}:true`);
      }
    }
  });

  test("NSH 迁移新增 key 双语齐全", () => {
    const keys = [
      "assistant.settings.dataManagement",
      "assistant.settings.export",
      "assistant.settings.exportHint",
      "assistant.settings.exportPanelUnavailable",
      "assistant.settings.importPasteLabel",
      "assistant.settings.importPastePlaceholder",
      "assistant.settings.importParse",
      "assistant.settings.importPasteInvalid",
      "assistant.settings.importScanUnavailable",
      "assistant.memory.loading",
    ];
    for (const key of keys) {
      expect(key in zhCN).toBe(true);
      expect(key in en).toBe(true);
    }
  });

  test("locale 归一化与插值", () => {
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(normalizeLocale(null)).toBe("zh-CN");
    expect(translate("zh-CN", "assistant.settings.exportSaved", { path: "/tmp/a.json" })).toContain(
      "/tmp/a.json",
    );
    const t = createTranslator(() => "en");
    expect(t("assistant.chat.send")).toBe(en["assistant.chat.send"]);
    expect(t("missing.key")).toBe("missing.key");
  });
});
