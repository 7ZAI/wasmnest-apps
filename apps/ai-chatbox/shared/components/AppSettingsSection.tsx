/**
 * 应用级设置分区：代码渲染 / 思考 / 限流重试与版本更新检查。
 * 所有变更即改即存（整表回写宿主 storage key `config`）。
 */
import { appInfo, Text, View } from "nsh";
import {
  CODE_FONT_SIZE_MAX,
  CODE_FONT_SIZE_MIN,
  CODE_LINE_HEIGHT_MAX,
  CODE_LINE_HEIGHT_MIN,
  DEFAULT_PLUGIN_CONFIG,
  RATE_LIMIT_MAX_RETRIES_MAX,
  RATE_LIMIT_MAX_RETRIES_MIN,
  type PluginConfig,
} from "../types";
import { formatSeconds } from "../format";
import type { AiChatStore } from "../store";
import {
  Button,
  Hint,
  NumberField,
  SectionHeader,
  Segmented,
  SliderField,
  Tag,
} from "../ui";

export function AppSettingsSection(props: { store: AiChatStore }) {
  const store = props.store;
  const config = () => store.pluginConfig();
  const update = (patch: Partial<PluginConfig>) => {
    void store.savePluginConfig({ ...config(), ...patch });
  };

  const thinkingModeItems = () => [
    {
      value: "default",
      label: store.t("thinkingDefault"),
      testID: "thinking-mode-default",
    },
    {
      value: "enabled",
      label: store.t("thinkingEnabled"),
      testID: "thinking-mode-enabled",
    },
    {
      value: "disabled",
      label: store.t("thinkingDisabled"),
      testID: "thinking-mode-disabled",
    },
  ];
  const effortItems = () => [
    { value: "low", label: store.t("effortLow"), testID: "reasoning-effort-low" },
    { value: "high", label: store.t("effortHigh"), testID: "reasoning-effort-high" },
    { value: "max", label: store.t("effortMax"), testID: "reasoning-effort-max" },
  ];
  const showReasoningItems = () => [
    { value: "on", label: store.t("show"), testID: "show-reasoning-on" },
    { value: "off", label: store.t("hide"), testID: "show-reasoning-off" },
  ];

  const currentVersion = () => appInfo().version ?? "";

  return (
    <View class="gap-4">
      <View class="gap-2">
        <SectionHeader title={store.t("codeRendering")} />
        <View class="rounded-(--radius) border border-border bg-card">
          <View class="flex-row items-center justify-between gap-4 border-b border-border px-3.5 py-2.5">
            <Text class="text-sm text-foreground">{store.t("codeFontSize")}</Text>
            <View class="flex-row items-center gap-2">
              <NumberField
                testID="code-font-size"
                value={config().codeFontSize}
                min={CODE_FONT_SIZE_MIN}
                max={CODE_FONT_SIZE_MAX}
                step={1}
                touch={store.isMobile}
                accessibilityLabel={store.t("codeFontSize")}
                onChange={(value) => update({ codeFontSize: value })}
              />
              <Text class="text-xs text-muted-foreground">px</Text>
            </View>
          </View>

          <View class="gap-1 border-b border-border px-3.5 py-2.5">
            <SliderField
              testID="code-line-height"
              label={store.t("codeLineHeight")}
              value={config().codeLineHeight}
              min={CODE_LINE_HEIGHT_MIN}
              max={CODE_LINE_HEIGHT_MAX}
              step={0.1}
              touch={store.isMobile}
              formatValue={(value) => value.toFixed(1)}
              onChange={(value) => update({ codeLineHeight: value })}
            />
          </View>

          <View class="flex-row items-center justify-between gap-4 px-3.5 py-2.5">
            <Text class="text-sm text-foreground">{store.t("codeTheme")}</Text>
            <Hint testID="code-palette-hint" class="flex-1 text-right">
              {store.t("codePaletteHint")}
            </Hint>
          </View>
        </View>
      </View>

      <View class="gap-2">
        <SectionHeader title={store.t("thinking")} />
        <View class="rounded-(--radius) border border-border bg-card">
          <View class="flex-row items-center justify-between gap-4 border-b border-border px-3.5 py-2.5">
            <Text class="text-sm text-foreground">{store.t("thinkingMode")}</Text>
            <Segmented
              value={config().thinkingMode}
              items={thinkingModeItems()}
              accessibilityLabel={store.t("thinkingMode")}
              touch={store.isMobile}
              onChange={(value) =>
                update({ thinkingMode: value as PluginConfig["thinkingMode"] })
              }
            />
          </View>
          <If when={config().thinkingMode === "enabled"}>
            <View
              testID="reasoning-effort-row"
              class="flex-row items-center justify-between gap-4 border-b border-border px-3.5 py-2.5"
            >
              <Text class="text-sm text-foreground">{store.t("reasoningEffort")}</Text>
              <Segmented
                value={config().reasoningEffort}
                items={effortItems()}
                accessibilityLabel={store.t("reasoningEffort")}
                touch={store.isMobile}
                onChange={(value) =>
                  update({ reasoningEffort: value as PluginConfig["reasoningEffort"] })
                }
              />
            </View>
          </If>
          <View class="flex-row items-center justify-between gap-4 px-3.5 py-2.5">
            <Text class="text-sm text-foreground">{store.t("showReasoning")}</Text>
            <Segmented
              value={config().showReasoning ? "on" : "off"}
              items={showReasoningItems()}
              accessibilityLabel={store.t("showReasoning")}
              touch={store.isMobile}
              onChange={(value) => update({ showReasoning: value === "on" })}
            />
          </View>
        </View>
      </View>

      <View class="gap-2">
        <SectionHeader title={store.t("rateLimitGroup")} />
        <View class="rounded-(--radius) border border-border bg-card">
          <View class="flex-row items-center justify-between gap-4 border-b border-border px-3.5 py-2.5">
            <Text class="text-sm text-foreground">{store.t("rateLimitMaxRetries")}</Text>
            <View class="flex-row items-center gap-2">
              <NumberField
                testID="rate-limit-max-retries"
                value={config().rateLimitMaxRetries}
                min={RATE_LIMIT_MAX_RETRIES_MIN}
                max={RATE_LIMIT_MAX_RETRIES_MAX}
                step={1}
                touch={store.isMobile}
                accessibilityLabel={store.t("rateLimitMaxRetries")}
                onChange={(value) => update({ rateLimitMaxRetries: value })}
              />
              <If when={config().rateLimitMaxRetries === 0}>
                <Tag tone="muted" testID="rate-limit-off">
                  {store.t("rateLimitOff")}
                </Tag>
              </If>
            </View>
          </View>
          <View class="border-b border-border px-3.5 py-2.5">
            <SliderField
              testID="rate-limit-initial-delay"
              label={store.t("rateLimitInitialDelay")}
              value={config().rateLimitInitialDelayMs}
              min={500}
              max={10000}
              step={500}
              touch={store.isMobile}
              formatValue={formatSeconds}
              onChange={(value) => update({ rateLimitInitialDelayMs: value })}
            />
          </View>
          <View class="px-3.5 py-2.5">
            <SliderField
              testID="rate-limit-max-delay"
              label={store.t("rateLimitMaxDelay")}
              value={config().rateLimitMaxDelayMs}
              min={5000}
              max={60000}
              step={5000}
              touch={store.isMobile}
              formatValue={formatSeconds}
              onChange={(value) => update({ rateLimitMaxDelayMs: value })}
            />
          </View>
        </View>
      </View>

      <If when={!store.isMobile}>
        <View class="gap-2" testID="update-section">
          <SectionHeader title={store.t("pluginSettings")} />
          <View class="gap-2 rounded-(--radius) border border-border bg-card px-3.5 py-3">
            <View class="flex-row items-center justify-between gap-3">
              <Hint>
                {store.t("versionLabel", { version: currentVersion() || "—" })}
              </Hint>
              <Button
                size="sm"
                variant="secondary"
                testID="check-update"
                busy={store.updateStatus() === "checking"}
                disabled={store.updateStatus() === "checking"}
                onPress={() => void store.checkUpdate()}
              >
                {store.updateStatus() === "checking"
                  ? store.t("checkingUpdate")
                  : store.t("checkUpdate")}
              </Button>
            </View>
            <If when={store.updateStatus() === "ok"}>
              <Hint tone="default" testID="update-status">
                {store.t("upToDate")}
              </Hint>
            </If>
            <If when={store.updateStatus() === "available"}>
              <Hint tone="default" testID="update-status">
                {store.t("updateAvailable", { version: store.updateVersion() ?? "" })}
              </Hint>
            </If>
            <If when={store.updateStatus() === "error"}>
              <Hint tone="danger" testID="update-status">
                {store.t("updateCheckFailed")}
              </Hint>
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}
