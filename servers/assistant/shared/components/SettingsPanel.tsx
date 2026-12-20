/**
 * Nest 应用设置面板（`surface: settings_panel` 贡献面 · NSH）
 *
 * 模型供应商 CRUD / 密钥槽状态 / 通用设置（动效、上下文条数、摘要阈值）/
 * 清空数据确认；供应商分享（桌面）或粘贴导入（移动）。贡献面只调用
 * `app.invoke` / storage（宿主白名单），不提供文件导出。
 */
import { Scroll, signal, Text, View } from "nsh";
import type { HostBridge } from "../../../../shared/nsh-sdk/index";
import type { SettingsStore } from "../settings-store";
import type { AssistantInvoke, ProviderRecord } from "../types";
import { ProviderSettings } from "./ProviderSettings";
import { ProviderSharePanel } from "./ProviderSharePanel";
import { ProviderImportPanel } from "./ProviderImportPanel";
import {
  Button,
  Card,
  ErrorNotice,
  Hint,
  SectionHeader,
  Switch,
  TextField,
} from "../ui";

export function SettingsPanel(props: {
  bridge: HostBridge;
  store: SettingsStore;
  platform: string;
}) {
  const store = props.store;
  const t = store.t;
  const invoke: AssistantInvoke = (command, args) => props.bridge.appInvoke(command, args);
  const openClear = signal(false);

  store.load();

  props.bridge.onBackRequest((requestId) => {
    if (openClear()) {
      openClear.set(false);
      void props.bridge.backResult(requestId, true);
      return;
    }
    void props.bridge.backResult(requestId, false);
  });

  const onUpsert = async (provider: ProviderRecord, apiKey: string) =>
    await store.upsertProvider(provider, apiKey);

  return (
    <View testID="nest-settings-panel" class="min-h-0 flex-1 bg-background">
      <Scroll testID="nest-settings-panel-scroll" class="min-h-0 flex-1" contentClass="gap-4 p-4">
      <If when={!!store.loadError()}>
        <ErrorNotice testID="nest-settings-load-error" message={store.loadError()} />
      </If>
      <If when={store.loading()}>
        <Hint>{t("assistant.settingsPanel.loading")}</Hint>
      </If>

      <If when={!store.loading() && !store.loadError()}>
        <View class="gap-4">
          <Card testID="nest-settings-panel-providers">
            <SectionHeader
              title={t("assistant.settings.providers")}
              aside={null}
            />
            <Hint>{t("assistant.settingsPanel.providersHint")}</Hint>
            <If when={!!store.keyStatusError()}>
              <ErrorNotice message={store.keyStatusError()} />
            </If>
            <ProviderSettings
              providers={() => store.providers()}
              keySet={() => store.keySet()}
              t={t}
              embedded
              errorText={() => store.saveError()}
              transfer={() => (
                <View class="gap-3">
                  <If when={props.platform === "desktop"}>
                    <ProviderSharePanel
                      invoke={invoke}
                      t={t}
                      providers={() => store.providers()}
                    />
                  </If>
                  <If when={props.platform !== "desktop"}>
                    <ProviderImportPanel
                      invoke={invoke}
                      t={t}
                      onImported={() => void store.refreshProviders()}
                    />
                  </If>
                </View>
              )}
              onUpsert={onUpsert}
              onDelete={(id) => void store.deleteProvider(id)}
              onSetDefault={(id) => void store.setDefaultProvider(id)}
              onClose={() => undefined}
            />
          </Card>

          <Card testID="nest-settings-panel-general">
            <SectionHeader title={t("assistant.settingsPanel.general")} />
            <Switch
              testID="nest-settings-motion"
              checked={store.motionEnabled()}
              onChange={(checked) => store.motionEnabled.set(checked)}
            >
              {t("assistant.settingsPanel.motion")}
            </Switch>
            <Hint>{t("assistant.settingsPanel.motionDesc")}</Hint>

            <TextField
              label={t("assistant.settingsPanel.contextLimit")}
              hint={t("assistant.settingsPanel.contextLimitDesc")}
              testID="nest-settings-context-limit"
              value={store.contextLimit()}
              onChange={(value) => store.contextLimit.set(value)}
            />
            <TextField
              label={t("assistant.settingsPanel.summaryThreshold")}
              hint={t("assistant.settingsPanel.summaryThresholdDesc")}
              testID="nest-settings-summary-threshold"
              value={store.summaryThreshold()}
              onChange={(value) => store.summaryThreshold.set(value)}
            />

            <If when={store.generalError()}>
              <ErrorNotice testID="nest-settings-invalid" message={t("assistant.settingsPanel.invalidNumber")} />
            </If>
            <If when={!!store.saveError()}>
              <ErrorNotice testID="nest-settings-save-error" message={store.saveError()} />
            </If>
            <If when={store.saved()}>
              <Text testID="nest-settings-saved" class="text-sm text-success-ink">
                {t("assistant.settingsPanel.saved")}
              </Text>
            </If>

            <View class="flex-row flex-wrap gap-2">
              <Button
                size="sm"
                variant="primary"
                testID="nest-settings-general-save"
                disabled={store.generalError() || store.savingGeneral()}
                busy={store.savingGeneral()}
                onPress={() => void store.saveGeneral()}
              >
                {store.savingGeneral()
                  ? t("assistant.settings.saving")
                  : t("assistant.settings.save")}
              </Button>
            </View>

            <Hint>{t("assistant.settingsPanel.overlayHint")}</Hint>
          </Card>

          <Card testID="nest-settings-panel-data">
            <SectionHeader title={t("assistant.settings.dataManagement")} />
            <Hint>{t("assistant.settings.exportHint")}</Hint>
            <Text class="text-xs text-muted-foreground">
              {t("assistant.settings.exportPanelUnavailable")}
            </Text>
            <View class="flex-row flex-wrap gap-2">
              <Button
                size="sm"
                variant="danger"
                testID="nest-settings-clear-data"
                onPress={() => void store.clearData()}
              >
                {store.clearArmed()
                  ? t("assistant.settings.clearDataConfirm")
                  : t("assistant.settings.clearData")}
              </Button>
            </View>
            <If when={!!store.clearNotice()}>
              <Text testID="nest-settings-clear-done" class="text-sm text-success-ink">
                {store.clearNotice()}
              </Text>
            </If>
          </Card>
        </View>
      </If>
      </Scroll>
    </View>
  );
}
