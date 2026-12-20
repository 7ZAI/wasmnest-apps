/**
 * 应用设置页（主面内自绘二级面）：设置主页（供应商摘要 + 应用设置）→
 * 模板选择 → 供应商表单。返回逐级消费，路由经 reportRoute 自报。
 */
import { safeArea, Scroll, Text, View } from "nsh";
import { PROVIDER_PRESETS, type ProviderPreset } from "../types";
import type { AiChatStore } from "../store";
import { Button, Hint, Notice, PlusGlyph } from "../ui";
import { AppSettingsSection } from "./AppSettingsSection";
import { ProviderAvatar } from "./ProviderAvatar";
import { ProviderForm } from "./ProviderForm";
import { ProviderSummarySection } from "./ProviderSummarySection";

export function ProviderConfigPage(props: { store: AiChatStore }) {
  const store = props.store;
  const view = () => store.configView();
  const headerTitle = () => {
    if (view() === "settings") return store.t("pluginSettings");
    if (view() === "templates") return store.t("selectTemplate");
    return store.editingMode() === "edit"
      ? store.t("editProvider")
      : store.t("addProvider");
  };
  const backLabel = () =>
    view() === "settings" ? store.t("backToChat") : store.t("back");
  const choosePreset = (preset: ProviderPreset | null) => {
    store.choosePreset(preset);
  };

  return (
    <View testID="chat-config-page" class="flex-1 overflow-hidden bg-background text-foreground">
      <View
        class="flex-row items-center gap-2 border-b border-border bg-card px-3 pb-2"
        style={{ paddingTop: store.isMobile ? safeArea().top + 4 : 8 }}
      >
        <Button
          size={store.isMobile ? "md" : "sm"}
          variant="ghost"
          testID="chat-config-back"
          accessibilityLabel={backLabel()}
          onPress={() => store.configGoBack()}
        >
          {backLabel()}
        </Button>
        <Text role="header" class="flex-1 text-sm font-medium text-foreground">
          {headerTitle()}
        </Text>
      </View>

      <If when={store.visibleErrorText() !== ""}>
        <View class="px-4 pt-3">
          <Notice tone="danger" testID="chat-config-error">
            {store.visibleErrorText()}
          </Notice>
        </View>
      </If>
      <If when={store.settingsError() !== ""}>
        <View class="px-4 pt-3">
          <Notice tone="danger" testID="chat-config-settings-error">
            {store.settingsError()}
          </Notice>
        </View>
      </If>

      <If when={view() === "settings"}>
        <Scroll class="flex-1" testID="chat-config-settings">
          <View class="w-full items-center px-4 py-4">
            <View class="w-full max-w-3xl gap-4">
              <ProviderSummarySection
                store={store}
                onAdd={() => store.openTemplates()}
                onEdit={(id) => store.startEditProvider(id)}
              />
              <AppSettingsSection store={store} />
            </View>
          </View>
        </Scroll>
      </If>

      <If when={view() === "templates"}>
        <Scroll class="flex-1" testID="chat-config-templates">
          <View class="w-full items-center px-4 py-4">
            <View class="w-full max-w-3xl gap-3">
              <Hint>{store.t("selectTemplate")}</Hint>
              <View class="flex-row flex-wrap gap-2">
                <Each of={PROVIDER_PRESETS} key={(preset) => preset.id}>
                  {(item) => (
                    <Button
                      variant="secondary"
                      testID={`chat-config-template-${item().id}`}
                      accessibilityLabel={item().name}
                      onPress={() => choosePreset(item())}
                      class="min-w-36 flex-1 px-3 py-4"
                    >
                      <View class="items-center gap-2">
                        <ProviderAvatar presetId={item().id} name={item().name} size={40} />
                        <Text class="text-sm text-foreground">{item().name}</Text>
                      </View>
                    </Button>
                  )}
                </Each>
                <Button
                  variant="secondary"
                  testID="chat-config-template-custom"
                  accessibilityLabel={store.t("customTemplate")}
                  onPress={() => choosePreset(null)}
                  class="min-w-36 flex-1 border-dashed px-3 py-4"
                >
                  <View class="items-center gap-2">
                    <View class="h-10 w-10 items-center justify-center rounded-full bg-muted">
                      <PlusGlyph />
                    </View>
                    <Text class="text-sm text-foreground">{store.t("customTemplate")}</Text>
                  </View>
                </Button>
              </View>
            </View>
          </View>
        </Scroll>
      </If>

      <If when={view() === "form"}>
        <Scroll class="flex-1" testID="chat-config-form">
          <View class="w-full items-center px-4 py-4">
            <View class="w-full max-w-xl">
              <ProviderForm store={store} />
            </View>
          </View>
        </Scroll>
      </If>
    </View>
  );
}
