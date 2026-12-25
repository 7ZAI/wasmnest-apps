/**
 * Agent Hub 供应商：中心预设 CRUD、模型清单查询、导入与多目标应用。
 *
 * 明文 key 只在保存命令在途；界面只展示掩码。应用结果按目标逐项展示，
 * 桥接冲突走独立的二次确认（force），不把部分成功显示为整体成功。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, EmptyState, Hint, Modal, Notice, SectionHeader, SelectField, Tag, TextField } from "../../ui";
import { preferredProviderTarget, providerConfigHint, providerWritesModels } from "../catalog";
import type { PresetPayload } from "../store";
import type { ApplyKeySpec, ApiStyle, ProviderPreset, ProviderTarget } from "../types";

const API_STYLES: Array<{ value: ApiStyle; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "gemini", label: "Gemini" },
  { value: "custom", label: "Custom" },
];

function parseModels(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\n,]/)) {
    const id = part.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

export function ProvidersTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const editorOpen = signal(false);
  const editorId = signal<number | null>(null);
  const editorName = signal("");
  const editorBaseUrl = signal("");
  const editorStyle = signal<ApiStyle>("openai");
  const editorModels = signal("");
  const editorModelsUrl = signal("");
  const editorKey = signal("");
  const editorClearKey = signal(false);
  const editorError = signal<string | null>(null);
  const editorNameExists = signal(false);
  const fetchedModels = signal<string[]>([]);
  const modelsError = signal<string | null>(null);
  const deleteTarget = signal<ProviderPreset | null>(null);
  const deleteError = signal<string | null>(null);

  const applyOpen = signal(false);
  const applyPreset = signal<ProviderPreset | null>(null);
  const applyTargets = signal<string[]>([]);
  const applyKeyMode = signal<"stored" | "inline" | "none">("stored");
  const applyInlineKey = signal("");
  const applyCodexEnv = signal("");
  const applyError = signal<string | null>(null);
  const applyConflict = signal<{ bridges: string[] } | null>(null);
  const applyResults = signal<Array<{ target: string; ok: boolean; reason: string | null }>>([]);
  const importNotice = signal<string | null>(null);

  const state = () => agentsMeta.providers();
  const presets = () => state()?.presets ?? [];
  const targets = () => agentsMeta.providerTargets();
  const saving = () => agentsMeta.providerSaving();

  function resetEditor(): void {
    editorId.set(null);
    editorName.set("");
    editorBaseUrl.set("");
    editorStyle.set("openai");
    editorModels.set("");
    editorModelsUrl.set("");
    editorKey.set("");
    editorClearKey.set(false);
    editorError.set(null);
    editorNameExists.set(false);
    fetchedModels.set([]);
    modelsError.set(null);
  }

  function openNew(): void {
    resetEditor();
    editorOpen.set(true);
  }

  function openEdit(preset: ProviderPreset): void {
    resetEditor();
    editorId.set(preset.id);
    editorName.set(preset.name);
    editorBaseUrl.set(preset.baseUrl);
    editorStyle.set(preset.apiStyle);
    editorModels.set((preset.models ?? []).join("\n"));
    editorModelsUrl.set(preset.modelsUrl ?? "");
    editorOpen.set(true);
  }

  function buildPayload(): PresetPayload | null {
    const name = editorName().trim();
    const baseUrl = editorBaseUrl().trim();
    if (!name || !baseUrl) {
      editorError.set(store.t("hub.pv.editor.required"));
      return null;
    }
    const payload: PresetPayload = {
      name,
      baseUrl,
      apiStyle: editorStyle(),
      models: parseModels(editorModels()),
      modelsUrl: editorModelsUrl().trim(),
    };
    if (editorId() !== null) payload.id = editorId() ?? undefined;
    if (editorClearKey()) payload.apiKey = "";
    else if (editorKey().trim()) payload.apiKey = editorKey().trim();
    return payload;
  }

  async function savePreset(): Promise<void> {
    const payload = buildPayload();
    if (!payload) return;
    editorError.set(null);
    editorNameExists.set(false);
    const result = await agentsMeta.savePreset(payload);
    if (result.status === "busy") return;
    if (result.status === "error") {
      editorError.set(store.t("hub.pv.editor.saveFailed"));
      return;
    }
    if (result.data?.nameExists) {
      editorNameExists.set(true);
      return;
    }
    editorOpen.set(false);
    store.showToast(store.t("hub.pv.toast.saved"), "success");
    void agentsMeta.refreshProviders();
  }

  async function fetchModels(): Promise<void> {
    const url = editorModelsUrl().trim();
    if (!url) {
      modelsError.set(store.t("hub.pv.editor.modelsUrlHint"));
      return;
    }
    modelsError.set(null);
    const result = await agentsMeta.fetchModels({
      url,
      ...(editorId() !== null ? { presetId: editorId() ?? undefined } : {}),
      ...(editorKey().trim() ? { apiKey: editorKey().trim() } : {}),
    });
    if (result.status === "busy") return;
    if (result.status === "error" || !result.data) {
      modelsError.set(store.t("hub.pv.editor.modelsFetchFailed"));
      return;
    }
    fetchedModels.set(result.data.models);
  }

  function addFetched(): void {
    const merged = parseModels([...parseModels(editorModels()), ...fetchedModels()].join(","));
    editorModels.set(merged.join("\n"));
    fetchedModels.set([]);
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget();
    if (!target) return;
    deleteError.set(null);
    const result = await agentsMeta.deletePreset(target.id);
    if (result.status === "error") {
      deleteError.set(store.t("hub.pv.deleteFailed"));
      return;
    }
    deleteTarget.set(null);
    store.showToast(store.t("hub.pv.toast.deleted"), "success");
    void agentsMeta.refreshProviders();
  }

  async function importProviders(): Promise<void> {
    importNotice.set(null);
    const result = await agentsMeta.importProviders();
    if (result.status === "busy") return;
    if (result.status === "error" || !result.data) {
      importNotice.set(store.t("hub.pv.importFailed"));
      return;
    }
    if (result.data.created.length === 0) importNotice.set(store.t("hub.pv.importNone"));
    else {
      importNotice.set(
        store.t("hub.pv.importDone", { names: result.data.created.join(", ") }),
      );
    }
    void agentsMeta.refreshProviders();
  }

  function openApply(preset: ProviderPreset): void {
    applyPreset.set(preset);
    const preferred = preferredProviderTarget(targets());
    applyTargets.set(preferred ? [preferred] : []);
    applyKeyMode.set("stored");
    applyInlineKey.set("");
    applyCodexEnv.set("OPENAI_API_KEY");
    applyError.set(null);
    applyConflict.set(null);
    applyResults.set([]);
    applyOpen.set(true);
  }

  function toggleTarget(target: string): void {
    const current = applyTargets();
    applyTargets.set(
      current.includes(target)
        ? current.filter((value) => value !== target)
        : [...current, target],
    );
  }

  function keySpec(): ApplyKeySpec {
    if (applyKeyMode() === "inline") {
      return { kind: "inline", value: applyInlineKey() };
    }
    return { kind: applyKeyMode() };
  }

  async function runApply(force = false): Promise<void> {
    const preset = applyPreset();
    if (!preset) return;
    if (applyTargets().length === 0) {
      applyError.set(store.t("hub.pv.applyNoTarget"));
      return;
    }
    applyError.set(null);
    applyResults.set([]);
    const result = await agentsMeta.applyProvider(
      preset.id,
      applyTargets() as ProviderTarget[],
      preset.name,
      keySpec(),
      force,
      applyCodexEnv().trim(),
    );
    if (result.status === "busy") return;
    if (result.status === "error" || !result.data) {
      applyError.set(store.t("hub.pv.applyFailed"));
      return;
    }
    const data = result.data;
    if (data.bridgeConflict && !force) {
      applyConflict.set({ bridges: data.bridges ?? [] });
      return;
    }
    applyConflict.set(null);
    const results = (data.results ?? []).map((item) => ({
      target: item.target,
      ok: item.ok,
      reason: item.reason,
    }));
    applyResults.set(results);
    if (data.applied) {
      store.showToast(store.t("hub.pv.applyDone"), "success");
      applyOpen.set(false);
      void agentsMeta.refreshProviders();
    } else if (results.length === 0) {
      applyError.set(data.error || store.t("hub.pv.applyFailed"));
    }
  }

  function reasonText(reason: string | null): string {
    if (!reason) return "";
    return store.t(`hub.pv.reason.${reason}`);
  }

  const claude = () => state()?.claude;
  const codex = () => state()?.codex;

  return (
    <View testID="panel-providers" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("hub.tab.providers")}
          aside={
            <View class="flex-row flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" testID="import-providers" busy={agentsMeta.providerImporting()} onPress={() => void importProviders()}>
                {agentsMeta.providerImporting() ? store.t("hub.pv.importing") : store.t("hub.pv.import")}
              </Button>
              <Button size="sm" variant="primary" testID="new-preset" onPress={openNew}>
                {store.t("hub.pv.new")}
              </Button>
            </View>
          }
        />
        <If when={!!importNotice()}>
          <Notice testID="import-result">{importNotice() ?? ""}</Notice>
        </If>
        <If when={presets().length === 0}>
          <EmptyState title={store.t("hub.pv.empty")} hint={store.t("hub.pv.emptyHint")} />
        </If>
        <View class="gap-1">
          <Each of={presets()} key={(preset) => String(preset.id)}>
            {(preset) => (
              <View
                testID={`preset-row-${preset().name}`}
                class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-b-0"
              >
                <View class="min-w-0 flex-1 gap-0.5">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm font-medium text-foreground">{preset().name}</Text>
                    <Tag tone="muted">{preset().apiStyle}</Tag>
                    <If when={(preset().models?.length ?? 0) === 0}>
                      <Tag tone="warn">{store.t("hub.pv.modelsMissing")}</Tag>
                    </If>
                    <If when={!!preset().notes}>
                      <Tag tone="info">{store.t("hub.pv.source.imported")}</Tag>
                    </If>
                  </View>
                  <Text class="text-xs text-muted-foreground">{preset().baseUrl}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("hub.pv.models", { count: preset().models?.length ?? 0 })} ·{" "}
                    {store.t("hub.pv.keyMask", { mask: preset().keyMask || "—" })}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Button size="sm" variant="primary" testID={`apply-${preset().name}`} onPress={() => openApply(preset())}>
                    {store.t("hub.pv.apply")}
                  </Button>
                  <Button size="sm" variant="ghost" testID={`edit-${preset().name}`} onPress={() => openEdit(preset())}>
                    {store.t("hub.pv.edit")}
                  </Button>
                  <Button size="sm" variant="danger" testID={`delete-${preset().name}`} onPress={() => deleteTarget.set(preset())}>
                    {store.t("hub.pv.delete")}
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </View>
        <If when={!!deleteError()}>
          <Notice tone="danger">{deleteError() ?? ""}</Notice>
        </If>
      </Card>

      <Card testID="claude-view">
        <SectionHeader title={store.t("hub.pv.claude.title")} />
        <View class="flex-row flex-wrap gap-x-6 gap-y-1">
          <Text class="text-xs text-muted-foreground">
            {store.t("hub.pv.claude.baseUrl")}: {claude()?.env?.baseUrl ?? store.t("hub.pv.claude.none")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {store.t("hub.pv.claude.model")}: {claude()?.env?.model ?? store.t("hub.pv.claude.none")}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {store.t("hub.pv.claude.token")}: {claude()?.env?.authTokenMask ?? store.t("hub.pv.claude.none")}
          </Text>
        </View>
        <Hint>
          {store.t("hub.pv.claude.bridge")}:{" "}
          {claude()?.bridge?.providerConfigSh || claude()?.bridge?.anthropicBridgeMjs
            ? store.t("hub.pv.claude.bridgePresent")
            : store.t("hub.pv.claude.none")}
        </Hint>
        <If when={!!codex()}>
          <Hint>
            {store.t("hub.pv.codex.current", {
              model: codex()?.model ?? "—",
              provider: codex()?.modelProvider ?? "—",
            })}
          </Hint>
          <If when={codex()?.denied === true}>
            <Notice tone="warning">{store.t("hub.pv.codex.denied")}</Notice>
          </If>
        </If>
      </Card>

      <If when={deleteTarget() !== null}>
        <ConfirmDialog
          title={store.t("hub.pv.delete")}
          body={store.t("hub.pv.deleteConfirm", { name: deleteTarget()?.name ?? "" })}
          cancelLabel={store.t("hub.pv.editor.cancel")}
          confirmLabel={store.t("hub.pv.delete")}
          onClose={() => deleteTarget.set(null)}
          onConfirm={() => void confirmDelete()}
          testID="provider-delete-confirm"
        />
      </If>

      <If when={editorOpen()}>
        <Modal
          title={editorId() === null ? store.t("hub.pv.editor.titleNew") : store.t("hub.pv.editor.titleEdit")}
          onClose={() => editorOpen.set(false)}
          testID="preset-editor"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" testID="preset-cancel" onPress={() => editorOpen.set(false)}>
                {store.t("hub.pv.editor.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="preset-save" busy={saving()} onPress={() => void savePreset()}>
                {store.t("hub.pv.editor.save")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!editorError()}>
              <Notice tone="danger">{editorError() ?? ""}</Notice>
            </If>
            <If when={editorNameExists()}>
              <Notice tone="warning">{store.t("hub.pv.editor.nameExists")}</Notice>
            </If>
            <TextField
              label={store.t("hub.pv.editor.name")}
              value={editorName()}
              onChange={(value) => editorName.set(value)}
              testID="preset-name"
            />
            <TextField
              label={store.t("hub.pv.editor.baseUrl")}
              value={editorBaseUrl()}
              onChange={(value) => editorBaseUrl.set(value)}
              placeholder="https://api.example.com/v1"
              testID="preset-baseurl"
            />
            <SelectField
              label={store.t("hub.pv.editor.apiStyle")}
              value={editorStyle()}
              options={API_STYLES.map((style) => ({ value: style.value, label: style.label }))}
              onChange={(value) => editorStyle.set(value as ApiStyle)}
              testID="preset-style"
            />
            <TextField
              label={store.t("hub.pv.editor.models")}
              value={editorModels()}
              onChange={(value) => editorModels.set(value)}
              multiline
              hint={store.t("hub.pv.editor.modelsHint")}
              testID="preset-models"
            />
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                label={store.t("hub.pv.editor.modelsUrl")}
                value={editorModelsUrl()}
                onChange={(value) => editorModelsUrl.set(value)}
                placeholder="https://api.example.com/v1/models"
                hint={store.t("hub.pv.editor.modelsUrlHint")}
                testID="preset-models-url"
                class="min-w-56 flex-1"
              />
              <Button size="md" busy={agentsMeta.providerFetchingModels()} testID="preset-models-fetch" onPress={() => void fetchModels()}>
                {agentsMeta.providerFetchingModels()
                  ? store.t("hub.pv.editor.modelsFetching")
                  : store.t("hub.pv.editor.modelsFetch")}
              </Button>
            </View>
            <If when={!!modelsError()}>
              <Notice tone="danger" testID="preset-models-fetch-error">{modelsError() ?? ""}</Notice>
            </If>
            <If when={fetchedModels().length > 0}>
              <View class="flex-row flex-wrap items-center gap-2" testID="preset-models-candidates">
                <Each of={fetchedModels()} key={(model) => model}>
                  {(model) => (
                    <Button size="sm" variant="ghost" onPress={() => {
                      const merged = parseModels([editorModels(), model()].join(","));
                      editorModels.set(merged.join("\n"));
                    }}>
                      {model()}
                    </Button>
                  )}
                </Each>
                <Button size="sm" testID="preset-models-add-all" onPress={addFetched}>
                  {store.t("hub.pv.editor.modelsAddAll")}
                </Button>
              </View>
            </If>
            <TextField
              label={store.t("hub.pv.editor.key")}
              value={editorKey()}
              onChange={(value) => editorKey.set(value)}
              masked
              placeholder={store.t("hub.pv.editor.keyPlaceholder")}
              hint={store.t("hub.pv.editor.keyHint")}
              testID="preset-key"
            />
            <View class="flex-row items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                testID="preset-key-clear"
                selected={editorClearKey()}
                onPress={() => editorClearKey.set(!editorClearKey())}
              >
                {store.t("hub.pv.editor.keyClear")}
              </Button>
              <Hint>{store.t("hub.pv.secure")}</Hint>
            </View>
          </View>
        </Modal>
      </If>

      <If when={applyOpen()}>
        <Modal
          title={store.t("hub.pv.applyTitle", { name: applyPreset()?.name ?? "" })}
          onClose={() => applyOpen.set(false)}
          testID="preset-apply"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => applyOpen.set(false)}>
                {store.t("hub.pv.editor.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="preset-apply-run" busy={agentsMeta.providerApplying()} onPress={() => void runApply()}>
                {store.t("hub.pv.apply")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!applyError()}>
              <Notice tone="danger">{applyError() ?? ""}</Notice>
            </If>
            <If when={!!applyConflict()}>
              <Notice tone="warning">
                {store.t("hub.pv.bridgeConflict", { bridges: (applyConflict()?.bridges ?? []).join(", ") })}
              </Notice>
              <Button size="sm" variant="danger" testID="preset-apply-force" onPress={() => void runApply(true)}>
                {store.t("hub.pv.applyForce")}
              </Button>
            </If>
            <Text class="text-xs text-muted-foreground">{store.t("hub.pv.targets")}</Text>
            <View class="flex-row flex-wrap gap-2">
              <Each of={targets()} key={(target) => target}>
                {(target) => (
                  <Button
                    size="sm"
                    variant="secondary"
                    selected={applyTargets().includes(target())}
                    testID={`preset-apply-target-${target()}`}
                    onPress={() => toggleTarget(target())}
                  >
                    {target()}
                  </Button>
                )}
              </Each>
            </View>
            <Each of={applyTargets()} key={(target) => target}>
              {(target) => (
                <Hint>
                  {target()}: {providerConfigHint(target()) || "—"}
                  {providerWritesModels(target()) && (applyPreset()?.models?.length ?? 0) === 0
                    ? ` · ${store.t("hub.pv.modelsMissing")}`
                    : ""}
                </Hint>
              )}
            </Each>
            <SelectField
              label={store.t("hub.pv.keyMode")}
              value={applyKeyMode()}
              options={[
                { value: "stored", label: store.t("hub.pv.keyMode.stored") },
                { value: "inline", label: store.t("hub.pv.keyMode.inline") },
                { value: "none", label: store.t("hub.pv.keyMode.none") },
              ]}
              onChange={(value) => applyKeyMode.set(value as "stored" | "inline" | "none")}
            />
            <If when={applyKeyMode() === "inline"}>
              <TextField
                label={store.t("hub.pv.inlineKey")}
                value={applyInlineKey()}
                onChange={(value) => applyInlineKey.set(value)}
                masked
                testID="preset-apply-inline-key"
              />
            </If>
            <If when={applyTargets().includes("codex")}>
              <TextField
                label={store.t("hub.pv.codexEnv")}
                value={applyCodexEnv()}
                onChange={(value) => applyCodexEnv.set(value)}
                testID="preset-apply-codex-env"
              />
            </If>
            <If when={applyResults().length > 0}>
              <View testID="preset-apply-results" class="gap-1">
                <Each of={applyResults()} key={(row) => row.target}>
                  {(row) => (
                    <View class="flex-row items-center justify-between gap-2">
                      <Text class="text-xs text-foreground">{row().target}</Text>
                      <Tag tone={row().ok ? "ok" : "bad"}>
                        {row().ok ? store.t("hub.pv.applyOk") : reasonText(row().reason) || store.t("hub.pv.applyFailed")}
                      </Tag>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </Modal>
      </If>
    </View>
  );
}