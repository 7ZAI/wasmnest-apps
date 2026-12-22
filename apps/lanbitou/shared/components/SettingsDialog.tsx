import { signal, Scroll, Text, View } from "nsh";
import type { LanbitouStore } from "../store";
import {
  DIVIDER_INTERVALS,
  MAX_AUTO_SAVE_DEBOUNCE,
  MAX_FONT_SIZE,
  MIN_AUTO_SAVE_DEBOUNCE,
  MIN_FONT_SIZE,
  type AutoSaveMode,
  type DividerPosition,
  type FontFamily,
  type Locale,
  type NoteSettings,
  type ThemeMode,
  type TimeDividerSettings,
} from "../types";
import { Button, Checkbox, Dialog, NumberField, SelectField, SliderField, TextField } from "../ui";
import { CloseGlyph } from "../ui/glyph";

function cloneSettings(settings: NoteSettings): NoteSettings {
  return { ...settings, timeDivider: { ...settings.timeDivider } };
}

export function SettingsDialog(props: { store: LanbitouStore }) {
  const store = props.store;
  const draft = signal<NoteSettings>(cloneSettings(store.settings()));

  function patch(partial: Partial<NoteSettings>): void {
    draft.set({ ...draft(), ...partial });
  }

  function patchDivider(partial: Partial<TimeDividerSettings>): void {
    const current = draft();
    draft.set({ ...current, timeDivider: { ...current.timeDivider, ...partial } });
  }

  const autoSaveOptions = () => [
    { value: "realtime", label: store.t("autoSaveRealtime") },
    { value: "onBlur", label: store.t("autoSaveOnBlur") },
    { value: "manual", label: store.t("autoSaveManual") },
  ];
  const fontOptions = () => [
    { value: "monospace", label: store.t("fontMonospace") },
    { value: "sans-serif", label: store.t("fontSansSerif") },
    { value: "serif", label: store.t("fontSerif") },
  ];
  const themeOptions = () => [
    { value: "system", label: store.t("themeSystem") },
    { value: "light", label: store.t("themeLight") },
    { value: "dark", label: store.t("themeDark") },
  ];
  const languageOptions = () => [
    { value: "zh-CN", label: "简体中文" },
    { value: "en", label: "English" },
  ];
  const positionOptions = () => [
    { value: "top", label: store.t("positionTop") },
    { value: "bottom", label: store.t("positionBottom") },
    { value: "cursor", label: store.t("positionCursor") },
  ];
  const intervalOptions = () =>
    DIVIDER_INTERVALS.map((value) => ({
      value: String(value),
      label: value === 0 ? store.t("intervalOff") : store.t("intervalMinutes", { count: value }),
    }));

  return (
    <Dialog
      open={true}
      onOpenChange={(event) => {
        if (!event.open) store.closeSettings();
      }}
      accessibilityLabel={store.t("settings")}
      testID="settings-dialog"
      backdropTestID="settings-dialog-backdrop"
      backdropClass="bg-foreground/30"
      class="m-auto max-h-[80vh] w-full max-w-md gap-0 rounded-(--radius-card) border border-border bg-card shadow-lg"
    >
      <View class="gap-0">
        <View class="flex-row items-center justify-between border-b border-border p-4">
          <Text role="header" class="text-sm font-semibold text-foreground">
            {store.t("settings")}
          </Text>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 w-7 p-0"
            tooltip={store.t("close")}
            testID="settings-close"
            accessibilityLabel={store.t("close")}
            onPress={() => store.closeSettings()}
          >
            <CloseGlyph />
          </Button>
        </View>

        <Scroll style={{ maxHeight: 420 }}>
          <View class="gap-5 p-4">
            <View class="gap-3">
              <Text class="text-xs font-medium text-muted-foreground">
                {store.t("settingsSectionEditor")}
              </Text>

              <SelectField
                label={store.t("autoSaveMode")}
                value={draft().autoSaveMode}
                options={autoSaveOptions()}
                onChange={(value) => patch({ autoSaveMode: value as AutoSaveMode })}
                testID="setting-auto-save-mode"
              />

              <If when={draft().autoSaveMode === "realtime"}>
                <View class="gap-1">
                  <Text class="text-xs text-foreground">{store.t("autoSaveDebounce")}</Text>
                  <NumberField
                    value={draft().autoSaveDebounce}
                    min={MIN_AUTO_SAVE_DEBOUNCE}
                    max={MAX_AUTO_SAVE_DEBOUNCE}
                    step={100}
                    accessibilityLabel={store.t("autoSaveDebounce")}
                    onChange={(value) => patch({ autoSaveDebounce: value })}
                    testID="setting-auto-save-debounce"
                  />
                </View>
              </If>

              <View class="gap-1">
                <Text class="text-xs text-foreground">
                  {`${store.t("fontSize")} · ${draft().fontSize}px`}
                </Text>
                <SliderField
                  value={draft().fontSize}
                  min={MIN_FONT_SIZE}
                  max={MAX_FONT_SIZE}
                  step={1}
                  accessibilityLabel={store.t("fontSize")}
                  onChange={(value) => patch({ fontSize: value })}
                  testID="setting-font-size"
                />
              </View>

              <SelectField
                label={store.t("fontFamily")}
                value={draft().fontFamily}
                options={fontOptions()}
                onChange={(value) => patch({ fontFamily: value as FontFamily })}
                testID="setting-font-family"
              />

              <SelectField
                label={store.t("theme")}
                value={draft().theme}
                options={themeOptions()}
                onChange={(value) => patch({ theme: value as ThemeMode })}
                testID="setting-theme"
              />

              <SelectField
                label={store.t("language")}
                value={draft().language}
                options={languageOptions()}
                onChange={(value) => {
                  patch({ language: value as Locale });
                  store.applyLocale(value as Locale);
                }}
                testID="setting-language"
              />
            </View>

            <View class="gap-3 border-t border-border pt-4">
              <Text class="text-xs font-medium text-muted-foreground">
                {store.t("timeDividerSettings")}
              </Text>

              <Checkbox
                checked={draft().timeDivider.enabled}
                accessibilityLabel={store.t("timeDividerEnabled")}
                onChange={(checked: boolean) => patchDivider({ enabled: checked })}
                testID="setting-divider-enabled"
              >
                {store.t("timeDividerEnabled")}
              </Checkbox>

              <TextField
                label={store.t("timeDividerFormat")}
                hint={store.t("timeDividerFormatHint")}
                value={draft().timeDivider.format}
                onChange={(value) => patchDivider({ format: value })}
                testID="setting-divider-format"
              />

              <SelectField
                label={store.t("timeDividerPosition")}
                value={draft().timeDivider.position}
                options={positionOptions()}
                onChange={(value) => patchDivider({ position: value as DividerPosition })}
                testID="setting-divider-position"
              />

              <SelectField
                label={store.t("timeDividerInterval")}
                value={String(draft().timeDivider.triggerInterval)}
                options={intervalOptions()}
                onChange={(value) => patchDivider({ triggerInterval: Number(value) })}
                testID="setting-divider-interval"
              />
            </View>
          </View>
        </Scroll>

        <View class="flex-row justify-end gap-2 border-t border-border p-4">
          <Button
            size="sm"
            variant="secondary"
            class="h-8"
            testID="settings-cancel"
            onPress={() => store.closeSettings()}
          >
            {store.t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            class="h-8"
            testID="settings-save"
            onPress={() => void store.saveNextSettings(draft())}
          >
            {store.t("save")}
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
