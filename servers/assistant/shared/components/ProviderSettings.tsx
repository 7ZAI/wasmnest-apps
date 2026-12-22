/**
 * Nest 供应商设置（共享组件 · NSH 版）
 *
 * 对齐 Tauri：非嵌入时带标题 + 关闭顶栏；供应商列表项为边框卡片（名称 / 默认 /
 * 密钥状态 + 操作按钮）；新增 / 编辑表单为顶部细分隔块（预设有药丸、apiStyle
 * 选择、字段、保存 / 取消）。密钥不进 provider 表：随保存经父级写入
 * `provider:<id>` 密钥槽；已保存密钥不回显，只显示存在性。
 */
import { signal, Text, View, type JSX } from "nsh";
import type { ProviderApiStyle, ProviderRecord } from "../types";
import {
  Button,
  Chip,
  ErrorNotice,
  FieldLabel,
  Hint,
  MonoText,
  SectionHeader,
  SelectField,
  Tag,
  TextField,
} from "../ui";

interface Preset {
  label: string;
  apiStyle: ProviderApiStyle;
  baseUrl: string;
  model: string;
}

const PRESETS: Preset[] = [
  {
    label: "OpenAI",
    apiStyle: "openai-compatible",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  {
    label: "Anthropic",
    apiStyle: "anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    model: "claude-sonnet-4-5",
  },
  {
    label: "Gemini",
    apiStyle: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-2.5-flash",
  },
  {
    label: "OpenRouter",
    apiStyle: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
  {
    label: "DeepSeek",
    apiStyle: "openai-compatible",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  {
    label: "Ollama",
    apiStyle: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "llama3.1",
  },
  {
    label: "LM Studio",
    apiStyle: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "local-model",
  },
];

export function ProviderSettings(props: {
  providers: () => ProviderRecord[];
  keySet: () => Record<string, boolean | undefined>;
  t: (key: string, params?: Record<string, unknown>) => string;
  embedded?: boolean;
  transfer?: () => JSX.Element | null;
  errorText?: () => string;
  onUpsert: (
    provider: ProviderRecord,
    apiKey: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  onDelete: (id: string) => void;
  onSetDefault: (id: string) => void;
  onClose: () => void;
}) {
  const t = props.t;
  const editingId = signal<string | null>(null);
  const formId = signal("");
  const name = signal("");
  const apiStyle = signal<ProviderApiStyle>("openai-compatible");
  const baseUrl = signal("");
  const model = signal("");
  const apiKey = signal("");
  const saving = signal(false);
  const error = signal("");

  const isEditing = () => editingId() !== null;

  const resetForm = () => {
    editingId.set(null);
    formId.set("");
    name.set("");
    apiStyle.set("openai-compatible");
    baseUrl.set("");
    model.set("");
    apiKey.set("");
    error.set("");
  };

  const applyPreset = (preset: Preset) => {
    const keepKey = apiKey();
    resetForm();
    apiKey.set(keepKey);
    name.set(preset.label);
    apiStyle.set(preset.apiStyle);
    baseUrl.set(preset.baseUrl);
    model.set(preset.model);
  };

  const startEdit = (provider: ProviderRecord) => {
    editingId.set(provider.id);
    formId.set(provider.id);
    name.set(provider.name);
    apiStyle.set(provider.apiStyle);
    baseUrl.set(provider.baseUrl);
    model.set(provider.model);
    apiKey.set("");
    error.set("");
  };

  const save = async () => {
    if (saving()) return;
    if (!name().trim() || !baseUrl().trim() || !model().trim()) {
      error.set(t("assistant.settings.fieldsRequired"));
      return;
    }
    const provider: ProviderRecord = {
      id: formId().trim() || `prov-${Date.now().toString(36)}`,
      name: name().trim(),
      apiStyle: apiStyle(),
      baseUrl: baseUrl().trim(),
      model: model().trim(),
      isDefault: props.providers().length === 0,
    };
    saving.set(true);
    error.set("");
    try {
      const result = await props.onUpsert(provider, apiKey().trim());
      if (!result.ok) {
        error.set(result.error || t("assistant.settings.saveFailed"));
        return;
      }
      resetForm();
    } finally {
      saving.set(false);
    }
  };

  const remove = (provider: ProviderRecord) => {
    props.onDelete(provider.id);
    if (editingId() === provider.id) resetForm();
  };

  const apiStyles = () => [
    { value: "openai-compatible", label: t("assistant.settings.styleOpenai") },
    { value: "anthropic", label: t("assistant.settings.styleAnthropic") },
    { value: "gemini", label: t("assistant.settings.styleGemini") },
  ];

  return (
    <View testID="nest-settings" class={`mx-auto w-full max-w-[800px] gap-3 ${props.embedded ? "" : ""}`}>
      <If when={!props.embedded}>
        <SectionHeader
          title={t("assistant.settings.title")}
          aside={
            <Button
              size="sm"
              variant="secondary"
              testID="nest-settings-close"
              onPress={() => props.onClose()}
            >
              {t("assistant.settings.close")}
            </Button>
          }
        />
        <Text class="text-base font-semibold text-foreground">
          {t("assistant.settings.providers")}
        </Text>
      </If>

      {props.transfer?.() ?? null}

      <If when={!!props.errorText?.()}>
        <ErrorNotice testID="nest-settings-error" message={props.errorText?.() ?? ""} />
      </If>
      <If when={!!error()}>
        <ErrorNotice testID="nest-settings-form-error" message={error()} />
      </If>

      <If when={props.providers().length === 0}>
        <Hint testID="nest-providers-empty">{t("assistant.settings.noProviders")}</Hint>
      </If>

      <Each of={props.providers()} key={(provider) => provider.id}>
        {(item) => (
          <View
            testID="nest-provider-item"
            class="rounded-(--radius) border border-border bg-secondary p-3"
          >
            <View class="gap-0.5">
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-sm text-foreground">{item().name}</Text>
                <If when={item().isDefault}>
                  <Tag tone="ok" testID="nest-provider-default-badge">
                    {t("assistant.settings.default")}
                  </Tag>
                </If>
              </View>
              <MonoText class="text-muted-foreground">
                {`${item().baseUrl} · ${item().model}`}
              </MonoText>
              <If when={props.keySet()[item().id] !== undefined}>
                <Text
                  class={`text-xs ${
                    props.keySet()[item().id] ? "text-success-ink" : "text-warning-ink"
                  }`}
                >
                  {props.keySet()[item().id]
                    ? t("assistant.settings.keySet")
                    : t("assistant.settings.keyMissing")}
                </Text>
              </If>
            </View>
            <View class="mt-2 flex-row flex-wrap gap-2">
              <If when={!item().isDefault}>
                <Button
                  size="sm"
                  variant="secondary"
                  testID="nest-provider-default"
                  onPress={() => props.onSetDefault(item().id)}
                >
                  {t("assistant.settings.setDefault")}
                </Button>
              </If>
              <Button size="sm" variant="secondary" onPress={() => startEdit(item())}>
                {t("assistant.settings.edit")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                testID="nest-provider-delete"
                onPress={() => remove(item())}
              >
                {t("assistant.settings.delete")}
              </Button>
            </View>
          </View>
        )}
      </Each>

      <View class="gap-2.5 border-t border-border pt-3">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {isEditing() ? t("assistant.settings.editProvider") : t("assistant.settings.addProvider")}
        </Text>

        <If when={!isEditing()}>
          <View testID="nest-provider-presets" class="gap-1.5">
            <FieldLabel>{t("assistant.settings.presets")}</FieldLabel>
            <View class="flex-row flex-wrap items-center gap-1.5">
              <Each of={PRESETS} key={(preset) => preset.label}>
                {(item) => (
                  <Chip onPress={() => applyPreset(item())}>
                    <Text class="text-xs">{item().label}</Text>
                  </Chip>
                )}
              </Each>
            </View>
          </View>
        </If>

        <SelectField
          label={t("assistant.settings.apiStyle")}
          testID="nest-provider-style"
          value={apiStyle()}
          options={apiStyles()}
          disabled={saving()}
          onChange={(value) => {
            if (value === "openai-compatible" || value === "anthropic" || value === "gemini") {
              apiStyle.set(value);
            }
          }}
        />

        <TextField
          label={t("assistant.settings.name")}
          testID="nest-provider-name"
          value={name()}
          disabled={isEditing() || saving()}
          onChange={(value) => name.set(value)}
        />
        <TextField
          label={t("assistant.settings.baseUrl")}
          testID="nest-provider-baseurl"
          value={baseUrl()}
          placeholder="https://api.example.com/v1"
          disabled={saving()}
          onChange={(value) => baseUrl.set(value)}
        />
        <TextField
          label={t("assistant.settings.model")}
          testID="nest-provider-model"
          value={model()}
          placeholder="gpt-4o-mini"
          disabled={saving()}
          onChange={(value) => model.set(value)}
        />
        <TextField
          label={t("assistant.settings.apiKey")}
          testID="nest-provider-apikey"
          value={apiKey()}
          masked
          disabled={saving()}
          placeholder={isEditing() ? t("assistant.settings.keyLeaveBlank") : ""}
          onChange={(value) => apiKey.set(value)}
        />

        <View class="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            testID="nest-provider-save"
            disabled={saving()}
            busy={saving()}
            onPress={() => void save()}
          >
            {saving() ? t("assistant.settings.saving") : t("assistant.settings.save")}
          </Button>
          <If when={isEditing()}>
            <Button size="sm" variant="secondary" disabled={saving()} onPress={resetForm}>
              {t("assistant.settings.cancel")}
            </Button>
          </If>
        </View>
        <Hint>{t("assistant.settings.privacyHint")}</Hint>
      </View>
    </View>
  );
}
