/**
 * 供应商编辑表单：预设 / 自定义共用名称、Base URL、API Key、拉取模型、
 * 测试连接与模型列表编辑；编辑模式带删除确认入口。
 */
import { computed, signal, Text, View } from "nsh";
import { isValidBaseUrl } from "../adapters/utils";
import type { ApiProvider } from "../types";
import { generateId } from "../types";
import type { AiChatStore } from "../store";
import { parseErrorStatus, rawErrorText } from "../errors";
import { Button, FieldLabel, Hint, Tag, TextField } from "../ui";
import { ModelListEditor } from "./ModelListEditor";

function initialDraft(store: AiChatStore): ApiProvider {
  const editing = store.editingProvider();
  if (editing) {
    return { ...editing, models: [...editing.models] };
  }
  const preset = store.selectedPreset();
  const models = preset?.models ? [...preset.models] : [];
  return {
    id: generateId(),
    name: preset?.name ?? "",
    apiKey: "",
    baseUrl: preset?.baseUrl ?? "",
    apiStyle: "openai",
    models,
    activeModel: models[0] ?? "",
    presetId: preset?.id,
  };
}

export function ProviderForm(props: { store: AiChatStore }) {
  const store = props.store;
  const draft = signal<ApiProvider>(initialDraft(store));
  const actionSize = () => (store.isMobile ? "md" : "sm");
  const showKey = signal(false);
  const fetching = signal(false);
  const testing = signal(false);
  const fetchError = signal("");
  const testResult = signal<string | null>(null);
  const testOk = signal(false);

  const patch = (next: Partial<ApiProvider>) => draft.set({ ...draft(), ...next });

  const canSave = computed(
    () =>
      draft().name.trim() !== "" &&
      draft().baseUrl.trim() !== "" &&
      draft().apiKey.trim() !== "",
  );
  const urlValid = computed(() => isValidBaseUrl(draft().baseUrl));

  async function onFetchModels(): Promise<void> {
    if (fetching()) return;
    fetching.set(true);
    fetchError.set("");
    try {
      const result = await store.fetchModels({ ...draft() });
      if (result.length > 0) {
        patch({ models: result });
      } else {
        fetchError.set(store.t("fetchModelsEmpty"));
      }
    } catch (error) {
      console.error("[AI Chatbox] fetch models failed:", error);
      fetchError.set(store.t("fetchModelsFailed"));
    } finally {
      fetching.set(false);
    }
  }

  function testFailureText(error: unknown): string {
    const text = rawErrorText(error);
    const statusMatch = /(?:^|\s)(\d{3})(?:\s|:|$)/.exec(text);
    const status = parseErrorStatus(text) ?? (statusMatch ? Number(statusMatch[1]) : null);
    if (status === 401 || status === 403) return store.t("testPermissionError");
    if (status === 429 || status === 503 || status === 529) return store.t("testRateLimited", { status });
    if (status !== null && status >= 400) return store.t("testApiError", { status });
    if (/permission|denied|unauthor|forbidden|401|403/i.test(text)) return store.t("testPermissionError");
    if (/network|fetch|timeout|timed out|ENOTFOUND|ECONN|ETIMEDOUT|ERR_NSH/i.test(text)) {
      return store.t("testNetworkError");
    }
    return store.t("testFailed");
  }

  async function onTestConnection(): Promise<void> {
    if (testing()) return;
    testing.set(true);
    testResult.set(null);
    try {
      const reply = await store.testConnection({ ...draft() });
      testOk.set(true);
      testResult.set(reply.slice(0, 120));
    } catch (error) {
      console.error("[AI Chatbox] test connection failed:", error);
      testOk.set(false);
      testResult.set(testFailureText(error));
    } finally {
      testing.set(false);
    }
  }

  function save(): void {
    if (!canSave()) return;
    void store.saveProviderFromForm({
      ...draft(),
      activeModel: draft().models[0] || "",
    });
  }

  return (
    <View testID="provider-form" class="gap-4">
      <View class="flex-row items-center justify-between gap-2">
        <Text role="header" class="text-base font-medium text-foreground">
          {store.editingMode() === "edit"
            ? store.t("editProvider")
            : store.t("addProvider")}
        </Text>
        <If when={store.editingMode() === "edit" && !!store.editingProvider()}>
          <Tag tone="muted">{store.editingProvider()?.name}</Tag>
        </If>
      </View>

      <TextField
        label={store.t("name")}
        testID="provider-form-name"
        value={draft().name}
        onChange={(value) => patch({ name: value })}
      />

      <TextField
        label={store.t("baseUrl")}
        testID="provider-form-base-url"
        value={draft().baseUrl}
        placeholder="https://api.example.com/v1"
        onChange={(value) => patch({ baseUrl: value })}
      />
      <If when={draft().baseUrl.trim() !== "" && !urlValid()}>
        <Hint tone="danger" testID="provider-form-base-url-error">
          {store.t("baseUrlInvalid")}
        </Hint>
      </If>

      <TextField
        label={store.t("apiKey")}
        hint={store.t("apiKeyHint")}
        testID="provider-form-api-key"
        value={draft().apiKey}
        masked={!showKey()}
        placeholder="sk-..."
        onChange={(value) => patch({ apiKey: value })}
        trailing={
          <Button
            size={actionSize()}
            variant="secondary"
            testID="provider-form-api-key-toggle"
            onPress={() => showKey.set(!showKey())}
          >
            {showKey() ? store.t("hide") : store.t("show")}
          </Button>
        }
      />

      <View class="gap-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size={actionSize()}
            variant="secondary"
            testID="provider-form-fetch-models"
            busy={fetching()}
            disabled={fetching() || !draft().baseUrl || !draft().apiKey}
            onPress={() => void onFetchModels()}
          >
            {fetching() ? store.t("fetchingModels") : store.t("fetchModels")}
          </Button>
          <Button
            size={actionSize()}
            variant="secondary"
            testID="provider-form-test-connection"
            busy={testing()}
            disabled={testing() || !draft().baseUrl || !draft().apiKey}
            onPress={() => void onTestConnection()}
          >
            {testing() ? store.t("testing") : store.t("testConnection")}
          </Button>
        </View>
        <If when={fetchError() !== ""}>
          <Hint tone="danger" testID="provider-form-fetch-error">
            {fetchError()}
          </Hint>
        </If>
        <If when={fetchError() === "" && testResult() !== null}>
          <Hint
            tone={testOk() ? "default" : "danger"}
            testID="provider-form-test-result"
          >
            {testOk() ? store.t("testOk") : (testResult() ?? "")}
          </Hint>
        </If>
      </View>

      <View class="gap-1">
        <FieldLabel>{store.t("modelList")}</FieldLabel>
        <ModelListEditor
          models={() => draft().models}
          onChange={(models) => patch({ models })}
          t={store.t}
          touch={store.isMobile}
        />
      </View>

      <View class="flex-row items-center justify-between gap-2 pt-2">
        <If when={store.editingMode() === "edit" && !!store.editingProvider()}>
          <Button
            size={actionSize()}
            variant="danger"
            testID="provider-form-delete"
            onPress={() => store.askDeleteProvider(draft().id)}
          >
            {store.t("deleteProvider")}
          </Button>
        </If>
        <If when={store.editingMode() !== "edit"}>
          <View />
        </If>
        <Button
          size={actionSize()}
          variant="primary"
          testID="provider-form-save"
          disabled={!canSave()}
          onPress={save}
        >
          {store.t("saveProvider")}
        </Button>
      </View>
    </View>
  );
}
