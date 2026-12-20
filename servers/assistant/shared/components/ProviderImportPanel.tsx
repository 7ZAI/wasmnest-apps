/**
 * 移动端「从桌面导入供应商配置」面板（NSH 版 · H4 降级路径）
 *
 * NSH 宿主当前没有相机/二维码能力（H4）：扫码入口显性标注暂不可用，保留
 * `wasmnest://assistant-provider/v1/...` 分享链接粘贴导入路径。解析后先展示
 * 供应商 / Base URL / 模型 / 是否带密钥的核对摘要，确认后写入并设为默认；
 * 导入失败按导入前快照回滚，不留半配置。
 */
import { signal, Text, View } from "nsh";
import { parseProviderShare, type AssistantProviderShare } from "../provider-share";
import { importProviderShare } from "../provider-import";
import type { AssistantInvoke } from "../types";
import { Button, ErrorNotice, Hint, MonoText, TextField } from "../ui";

export function ProviderImportPanel(props: {
  invoke: AssistantInvoke;
  t: (key: string, params?: Record<string, unknown>) => string;
  onImported: () => void;
}) {
  const t = props.t;
  const raw = signal("");
  const pending = signal<AssistantProviderShare | null>(null);
  const importing = signal(false);
  const imported = signal(false);
  const errorText = signal("");

  const parse = () => {
    imported.set(false);
    errorText.set("");
    const result = parseProviderShare(raw().trim());
    if (!result.ok) {
      pending.set(null);
      errorText.set(t("assistant.settings.importPasteInvalid"));
      return;
    }
    pending.set(result.share);
  };

  const cancelImport = () => {
    pending.set(null);
  };

  const confirmImport = async () => {
    const share = pending();
    if (!share || importing()) return;
    importing.set(true);
    errorText.set("");
    try {
      await importProviderShare(props.invoke, share);
      pending.set(null);
      raw.set("");
      imported.set(true);
      props.onImported();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorText.set(t("assistant.settings.importErrorGeneric", { message }));
    } finally {
      importing.set(false);
    }
  };

  return (
    <View
      testID="nest-provider-import"
      class="gap-2 rounded-(--radius) border border-border bg-background p-3"
    >
      <View class="gap-1">
        <Text class="text-sm font-medium text-foreground">
          {t("assistant.settings.importTitle")}
        </Text>
        <Hint>{t("assistant.settings.importHint")}</Hint>
        <Hint testID="nest-provider-import-scan-unavailable">
          {t("assistant.settings.importScanUnavailable")}
        </Hint>
      </View>

      <TextField
        label={t("assistant.settings.importPasteLabel")}
        testID="nest-provider-import-paste"
        value={raw()}
        multiline
        placeholder={t("assistant.settings.importPastePlaceholder")}
        onChange={(value) => raw.set(value)}
      />
      <View class="flex-row flex-wrap gap-2">
        <Button
          size="sm"
          variant="secondary"
          testID="nest-provider-import-parse"
          disabled={!raw().trim() || importing()}
          onPress={() => parse()}
        >
          {t("assistant.settings.importParse")}
        </Button>
      </View>

      <If when={imported()}>
        <Text testID="nest-provider-imported" class="text-sm text-success-ink">
          {t("assistant.settings.importImported")}
        </Text>
      </If>
      <If when={!!errorText()}>
        <ErrorNotice testID="nest-provider-import-error" message={errorText()} />
      </If>

      <If when={!!pending()}>
        <View
          testID="nest-provider-import-preview"
          class="gap-2 rounded-(--radius) border border-border bg-card p-3"
        >
          <Text class="text-sm font-medium text-foreground">
            {t("assistant.settings.importPreviewTitle")}
          </Text>
          <Hint>{t("assistant.settings.importOverwriteHint")}</Hint>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("assistant.settings.name")}</Text>
            <Text class="text-sm text-foreground">{pending()?.provider.name ?? ""}</Text>
          </View>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("assistant.settings.baseUrl")}</Text>
            <MonoText>{pending()?.provider.baseUrl ?? ""}</MonoText>
          </View>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("assistant.settings.model")}</Text>
            <Text class="text-sm text-foreground">{pending()?.provider.model ?? ""}</Text>
          </View>
          <View class="gap-1">
            <Text class="text-xs text-muted-foreground">{t("assistant.settings.apiKey")}</Text>
            <Text class="text-sm text-foreground">
              {pending()?.apiKey
                ? t("assistant.settings.importKeyIncluded")
                : t("assistant.settings.importKeyMissing")}
            </Text>
          </View>
          <View class="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              testID="nest-provider-import-confirm"
              disabled={importing()}
              busy={importing()}
              onPress={() => void confirmImport()}
            >
              {importing()
                ? t("assistant.settings.importImporting")
                : t("assistant.settings.importConfirm")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={importing()}
              onPress={() => cancelImport()}
            >
              {t("assistant.settings.importCancel")}
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}
