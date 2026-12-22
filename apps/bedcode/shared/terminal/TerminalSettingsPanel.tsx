/**
 * 终端设置面板：只呈现 NSH `Terminal` 真正支持的设置项。
 *
 * 主题与背景图是平台能力差异，不可切换，故以禁用态 + 说明呈现；
 * 字体 / 字号 / 行距 / 光标是真实生效的设置（行距 = 字号 × 倍率）。
 */
import { Text, View } from "nsh";
import type { Translate } from "../i18n";
import { FieldLabel, Hint, Modal, SelectField } from "../ui";
import {
  TERMINAL_FONT_FAMILIES,
  TERMINAL_FONT_SIZES,
  TERMINAL_LINE_HEIGHT_RATIOS,
  computeLineHeight,
  type TerminalSettingsValues,
} from "./settings";

export function TerminalSettingsPanel(props: {
  t: Translate;
  isMobile: boolean;
  settings: TerminalSettingsValues;
  onChange: (patch: Partial<TerminalSettingsValues>) => void;
  onClose: () => void;
}) {
  const settings = () => props.settings;

  return (
    <Modal
      title={props.t("session.terminal.settings")}
      onClose={props.onClose}
      testID="terminal-settings-panel"
    >
      <View class="gap-4">
        <View class="gap-1">
          <FieldLabel>{props.t("session.terminal.theme")}</FieldLabel>
          <View class="min-h-9 flex-row items-center justify-between rounded-(--radius) border border-border bg-muted px-3 py-2 opacity-70">
            <Text class="text-sm text-muted-foreground">
              {props.t("session.terminal.themeFixed")}
            </Text>
          </View>
          <Hint testID="terminal-theme-unavailable">{props.t("session.terminal.themeUnavailable")}</Hint>
        </View>

        <SelectField
          label={props.t("session.terminal.fontFamily")}
          value={settings().fontFamily}
          options={TERMINAL_FONT_FAMILIES.map((option) => ({
            value: option.value,
            label: option.value === "" ? props.t("session.terminal.fontDefault") : option.label,
          }))}
          onChange={(value) => props.onChange({ fontFamily: value })}
          size={props.isMobile ? "md" : "sm"}
          testID="terminal-font-family-select"
        />

        <SelectField
          label={props.t("session.terminal.fontSize")}
          value={String(settings().fontSize)}
          options={TERMINAL_FONT_SIZES.map((size) => ({ value: String(size), label: `${size}px` }))}
          onChange={(value) => props.onChange({ fontSize: Number(value) })}
          size={props.isMobile ? "md" : "sm"}
          testID="terminal-font-size-select"
        />

        <SelectField
          label={props.t("session.terminal.lineHeight")}
          value={String(settings().lineHeightRatio)}
          options={TERMINAL_LINE_HEIGHT_RATIOS.map((ratio) => ({
            value: String(ratio),
            label: `${ratio.toFixed(1)}× · ${computeLineHeight(settings().fontSize, ratio)}px`,
          }))}
          onChange={(value) => props.onChange({ lineHeightRatio: Number(value) })}
          size={props.isMobile ? "md" : "sm"}
          testID="terminal-line-height-select"
        />

        <SelectField
          label={props.t("session.terminal.cursor")}
          value={settings().cursorShape}
          options={[
            { value: "block", label: props.t("session.terminal.cursorBlock") },
            { value: "bar", label: props.t("session.terminal.cursorBar") },
          ]}
          onChange={(value) =>
            props.onChange({ cursorShape: value === "bar" ? "bar" : "block" })
          }
          size={props.isMobile ? "md" : "sm"}
          testID="terminal-cursor-select"
        />

        <View class="gap-1">
          <FieldLabel>{props.t("session.terminal.bgImage")}</FieldLabel>
          <View class="min-h-9 flex-row items-center justify-between rounded-(--radius) border border-border bg-muted px-3 py-2 opacity-70">
            <Text class="text-sm text-muted-foreground">
              {props.t("session.terminal.bgImageUnavailableShort")}
            </Text>
          </View>
          <Hint testID="terminal-bg-unavailable">{props.t("session.terminal.bgImageUnavailable")}</Hint>
        </View>
      </View>
    </Modal>
  );
}