/**
 * 记忆管理页（NSH 版）
 *
 * 对齐 Tauri「nest-page」外壳：顶栏标题 / 副标题 / 关闭 + 800px 居中内容列 +
 * 底部操作条。三视图：已确认 / 待确认收件箱 / 已拒绝；逐条编辑、删除、按作用域
 * 与应用过滤；收件箱逐条确认 / 拒绝；「清空全部记忆」二次确认；记忆总开关与每轮
 * 提取开关。写操作全部经 MemoryManager（共享核），界面不直连命令。
 */
import { signal, Scroll, Text, View } from "nsh";
import { MemoryManager } from "../memory/manager";
import type { MemoryFact, MemoryScope } from "../types";
import { Button, ErrorNotice, Hint, MonoText, SegmentedTabs, Switch, TextField } from "../ui";

type Tab = "confirmed" | "pending" | "rejected";

export function MemoryView(props: {
  invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
  t: (key: string, params?: Record<string, unknown>) => string;
  onClose: () => void;
}) {
  const t = props.t;
  const manager = new MemoryManager({ invoke: props.invoke });

  const tab = signal<Tab>("pending");
  const confirmed = signal<MemoryFact[]>([]);
  const pending = signal<MemoryFact[]>([]);
  const rejected = signal<MemoryFact[]>([]);
  const loading = signal(false);
  const errorMessage = signal("");
  const notice = signal("");
  const appFilter = signal("");
  const scopeFilter = signal<MemoryScope | "">("");
  const memoryEnabled = signal(true);
  const extractEnabled = signal(true);
  const clearArmed = signal(false);
  const editingId = signal<string | null>(null);
  const editKey = signal("");
  const editValue = signal("");

  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  function flash(message: string): void {
    notice.set(message);
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      if (notice() === message) notice.set("");
    }, 2500);
  }

  const currentList = () => {
    const all =
      tab() === "confirmed" ? confirmed() : tab() === "pending" ? pending() : rejected();
    return all.filter((fact) => {
      if (scopeFilter() && fact.scope !== scopeFilter()) return false;
      if (appFilter()) {
        if (fact.scope !== "app") return false;
        if (fact.scopeRef !== appFilter()) return false;
      }
      return true;
    });
  };

  async function refresh(): Promise<void> {
    loading.set(true);
    errorMessage.set("");
    try {
      const [all, en, ex] = await Promise.all([
        manager.listAll(),
        manager.isMemoryEnabled(),
        manager.isExtractEnabled(),
      ]);
      confirmed.set(all.confirmed);
      pending.set(all.pending);
      rejected.set(all.rejected);
      memoryEnabled.set(en);
      extractEnabled.set(ex);
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    } finally {
      loading.set(false);
    }
  }

  async function onConfirm(id: string): Promise<void> {
    try {
      await manager.confirm(id);
      await refresh();
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async function onReject(id: string): Promise<void> {
    try {
      await manager.reject(id);
      await refresh();
      flash(t("assistant.memory.rejectedHint"));
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async function onDelete(id: string): Promise<void> {
    try {
      await manager.delete(id);
      await refresh();
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  function startEdit(fact: MemoryFact): void {
    editingId.set(fact.id);
    editKey.set(fact.key);
    editValue.set(fact.value);
  }

  function cancelEdit(): void {
    editingId.set(null);
    editKey.set("");
    editValue.set("");
  }

  async function saveEdit(fact: MemoryFact): Promise<void> {
    try {
      await manager.upsert({
        id: fact.id,
        scope: fact.scope,
        scopeRef: fact.scopeRef,
        key: editKey().trim(),
        value: editValue().trim(),
        status: fact.status,
        sourceConversationId: fact.sourceConversationId,
        sourceMessageId: fact.sourceMessageId,
      });
      cancelEdit();
      await refresh();
      flash(t("assistant.memory.savedHint"));
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async function onClearAll(): Promise<void> {
    if (!clearArmed()) {
      clearArmed.set(true);
      return;
    }
    try {
      const deleted = await manager.clearAll();
      clearArmed.set(false);
      await refresh();
      flash(t("assistant.memory.clearDone", { count: String(deleted) }));
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async function toggleMemory(on: boolean): Promise<void> {
    try {
      await manager.setMemoryEnabled(on);
      memoryEnabled.set(on);
      flash(on ? t("assistant.memory.enabledOn") : t("assistant.memory.enabledOff"));
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async function toggleExtract(on: boolean): Promise<void> {
    try {
      await manager.setExtractEnabled(on);
      extractEnabled.set(on);
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  function scopeLabel(scope: MemoryScope): string {
    if (scope === "global") return t("assistant.memory.scopeGlobal");
    if (scope === "app") return t("assistant.memory.scopeApp");
    return t("assistant.memory.scopeConversation");
  }

  function sourceLabel(fact: MemoryFact): string {
    if (!fact.sourceConversationId) return t("assistant.memory.sourceUnknown");
    return `${t("assistant.memory.source")} ${fact.sourceConversationId}`;
  }

  void refresh();

  return (
    <View testID="nest-memory-view" class="min-h-0 flex-1 flex-col bg-background">
      <View class="border-b border-border bg-card px-6 py-4">
        <View class="mx-auto w-full max-w-[800px] flex-row items-start justify-between gap-4">
          <View class="min-w-0 flex-1 gap-1">
            <Text
              role="header"
              testID="nest-memory-title"
              class="text-xl font-semibold text-foreground"
            >
              {t("assistant.memory.title")}
            </Text>
            <Hint>{t("assistant.memory.subtitle")}</Hint>
          </View>
          <Button
            size="sm"
            variant="secondary"
            testID="nest-memory-close"
            onPress={() => props.onClose()}
          >
            {t("assistant.settings.close")}
          </Button>
        </View>
      </View>

      <Scroll class="min-h-0 flex-1" contentClass="px-6 py-5">
        <View class="mx-auto w-full max-w-[800px] gap-4">
          <If when={!!errorMessage()}>
            <ErrorNotice testID="nest-memory-error" message={errorMessage()} />
          </If>
          <If when={!!notice()}>
            <View testID="nest-memory-notice" class="rounded-(--radius) bg-muted px-3 py-2">
              <Text class="text-sm text-foreground">{notice()}</Text>
            </View>
          </If>

          <View class="gap-0 rounded-(--radius) border border-border bg-card px-4">
            <View class="min-h-12 flex-row items-center justify-between gap-4 border-b border-border">
              <Text class="text-sm text-foreground">{t("assistant.memory.memorySwitch")}</Text>
              <Switch
                testID="nest-memory-enabled"
                checked={memoryEnabled()}
                onChange={(checked) => void toggleMemory(checked)}
              />
            </View>
            <View class="min-h-12 flex-row items-center justify-between gap-4">
              <Text class="text-sm text-foreground">{t("assistant.memory.extractSwitch")}</Text>
              <Switch
                testID="nest-memory-extract"
                checked={extractEnabled()}
                onChange={(checked) => void toggleExtract(checked)}
              />
            </View>
          </View>
          <Hint>{t("assistant.memory.switchHint")}</Hint>

          <SegmentedTabs
            value={tab()}
            accessibilityLabel={t("assistant.memory.title")}
            onChange={(value) => tab.set(value)}
            items={[
              {
                value: "confirmed",
                label: t("assistant.memory.tabConfirmed"),
                count: confirmed().length,
                testID: "nest-memory-tab-confirmed",
              },
              {
                value: "pending",
                label: t("assistant.memory.tabPending"),
                count: pending().length,
                testID: "nest-memory-tab-pending",
              },
              {
                value: "rejected",
                label: t("assistant.memory.tabRejected"),
                count: rejected().length,
                testID: "nest-memory-tab-rejected",
              },
            ]}
          />

          <View class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border p-3">
            <Each
              of={["", "global", "app", "conversation"] as Array<MemoryScope | "">}
              key={(item) => item || "all"}
            >
              {(item) => (
                <Button
                  size="sm"
                  variant="secondary"
                  selected={scopeFilter() === item()}
                  testID="nest-memory-scope-filter"
                  onPress={() => scopeFilter.set(item())}
                >
                  {item() === "" ? t("assistant.memory.filterAll") : scopeLabel(item() as MemoryScope)}
                </Button>
              )}
            </Each>
            <View class="min-w-40 flex-1">
              <TextField
                testID="nest-memory-app-filter"
                value={appFilter()}
                placeholder={t("assistant.memory.filterApp")}
                onChange={(value) => appFilter.set(value)}
              />
            </View>
          </View>

          <If when={tab() === "pending" && pending().length > 0}>
            <Hint>{t("assistant.memory.inboxHint")}</Hint>
          </If>

          <If when={currentList().length === 0}>
            <Hint testID="nest-memory-empty">
              {loading() ? t("assistant.memory.loading") : t("assistant.memory.empty")}
            </Hint>
          </If>

          <If when={currentList().length > 0}>
            <View testID="nest-memory-list" class="gap-2">
              <Each of={currentList()} key={(fact) => fact.id}>
                {(item) => (
                  <View
                    testID="nest-memory-item"
                    class="gap-2 rounded-(--radius) border border-border bg-secondary p-3.5"
                  >
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text testID="nest-memory-item-key" class="text-sm font-semibold text-foreground">
                        {item().key}
                      </Text>
                      <View class="rounded-full border border-border bg-card px-2 py-0.5">
                        <Text class="text-xs text-muted-foreground">{scopeLabel(item().scope)}</Text>
                      </View>
                      <If when={!!item().scopeRef}>
                        <MonoText class="text-muted-foreground">{item().scopeRef ?? ""}</MonoText>
                      </If>
                    </View>

                    <If when={editingId() === item().id}>
                      <TextField
                        placeholder={t("assistant.memory.key")}
                        value={editKey()}
                        onChange={(value) => editKey.set(value)}
                      />
                      <TextField
                        value={editValue()}
                        multiline
                        onChange={(value) => editValue.set(value)}
                      />
                      <View class="flex-row flex-wrap gap-2">
                        <Button size="sm" variant="primary" onPress={() => void saveEdit(item())}>
                          {t("assistant.memory.save")}
                        </Button>
                        <Button size="sm" variant="secondary" onPress={() => cancelEdit()}>
                          {t("assistant.settings.cancel")}
                        </Button>
                      </View>
                    </If>

                    <If when={editingId() !== item().id}>
                      <Text testID="nest-memory-item-value" class="text-sm leading-6 text-foreground">
                        {item().value}
                      </Text>
                      <Hint>{`${sourceLabel(item())} · ${item().updatedAt}`}</Hint>
                      <View class="mt-0.5 flex-row flex-wrap gap-2">
                        <If when={tab() === "pending"}>
                          <Button
                            size="sm"
                            variant="primary"
                            testID="nest-memory-confirm"
                            onPress={() => void onConfirm(item().id)}
                          >
                            {t("assistant.memory.confirm")}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            testID="nest-memory-reject"
                            onPress={() => void onReject(item().id)}
                          >
                            {t("assistant.memory.reject")}
                          </Button>
                        </If>
                        <Button
                          size="sm"
                          variant="secondary"
                          accessibilityLabel={`${t("assistant.memory.edit")}: ${item().key}`}
                          onPress={() => startEdit(item())}
                        >
                          {t("assistant.memory.edit")}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          testID="nest-memory-delete"
                          onPress={() => void onDelete(item().id)}
                        >
                          {t("assistant.memory.delete")}
                        </Button>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </Scroll>

      <View class="border-t border-border bg-card px-6 py-3">
        <View class="mx-auto w-full max-w-[800px] flex-row flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            variant="danger"
            testID="nest-memory-clear-all"
            onPress={() => void onClearAll()}
          >
            {t("assistant.memory.clearAll")}
          </Button>
          <If when={clearArmed()}>
            <Hint testID="nest-memory-clear-confirm" tone="danger">
              {t("assistant.memory.clearConfirm")}
            </Hint>
          </If>
        </View>
      </View>
    </View>
  );
}
