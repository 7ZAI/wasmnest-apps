/**
 * 审计页（NSH 版）
 *
 * 每次工具调用一行：工具 / 目标应用 / 命令 / 风险 / 决定 / 参数摘要。只存摘要
 * 不存原文；用户可查看、清空（二次确认）；导出走主会话页设置抽屉。
 */
import { signal, Scroll, Text, View } from "nsh";
import {
  ASSISTANT_AUDIT_CLEAR_COMMAND,
  ASSISTANT_AUDIT_LIST_COMMAND,
  type AuditEntry,
} from "../types";
import { Button, ErrorNotice, Hint, MonoText, Tag } from "../ui";

export function AuditView(props: {
  invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>;
  t: (key: string) => string;
  onClose: () => void;
}) {
  const t = props.t;
  const entries = signal<AuditEntry[]>([]);
  const errorMessage = signal("");
  const notice = signal("");
  const clearArmed = signal(false);
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  const flash = (message: string) => {
    notice.set(message);
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      if (notice() === message) notice.set("");
    }, 2500);
  };

  const refresh = async () => {
    errorMessage.set("");
    try {
      const res = await props.invoke<{ entries?: AuditEntry[] }>(
        ASSISTANT_AUDIT_LIST_COMMAND,
        { limit: 100 },
      );
      entries.set(res?.entries ?? []);
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  };

  const onClear = async () => {
    if (!clearArmed()) {
      clearArmed.set(true);
      return;
    }
    try {
      await props.invoke(ASSISTANT_AUDIT_CLEAR_COMMAND, {});
      clearArmed.set(false);
      await refresh();
      flash(t("assistant.audit.clearDone"));
    } catch (error) {
      errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  };

  const decisionLabel = (decision: string) =>
    decision === "allowed"
      ? t("assistant.audit.decisionAllowed")
      : t("assistant.audit.decisionDenied");

  void refresh();

  return (
    <View testID="nest-audit-view" class="min-h-0 flex-1 gap-3 bg-background p-4">
      <View class="flex-row flex-wrap items-start justify-between gap-2">
        <View class="min-w-0 flex-1 gap-1">
          <Text role="header" testID="nest-audit-title" class="text-xl font-semibold text-foreground">
            {t("assistant.audit.title")}
          </Text>
          <Hint>{t("assistant.audit.subtitle")}</Hint>
        </View>
        <Button size="sm" variant="secondary" testID="nest-audit-close" onPress={() => props.onClose()}>
          {t("assistant.settings.close")}
        </Button>
      </View>

      <If when={!!errorMessage()}>
        <ErrorNotice message={errorMessage()} />
      </If>
      <If when={!!notice()}>
        <View class="rounded-(--radius) bg-muted px-2 py-1">
          <Text class="text-xs text-foreground">{notice()}</Text>
        </View>
      </If>

      <Scroll class="min-h-0 flex-1" contentClass="gap-2 pb-4">
        <If when={entries().length === 0}>
          <Hint testID="nest-audit-empty">{t("assistant.audit.empty")}</Hint>
        </If>
        <If when={entries().length > 0}>
          <View testID="nest-audit-list" class="gap-2">
            <Each of={entries()} key={(entry) => entry.id}>
              {(item) => (
                <View
                  testID="nest-audit-item"
                  class="gap-1 rounded-(--radius) border border-border bg-card p-3"
                >
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm font-medium text-foreground">{item().toolId}</Text>
                    <If when={!!item().appId}>
                      <MonoText>{item().appId ?? ""}</MonoText>
                    </If>
                    <Tag tone={item().decision === "allowed" ? "ok" : "warn"}>
                      {decisionLabel(item().decision)}
                    </Tag>
                    <Hint>{item().ts}</Hint>
                  </View>
                  <Text class="text-xs text-muted-foreground">
                    {`${t("assistant.audit.command")}：${item().command}`}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {`${t("assistant.audit.risk")}：${item().risk}`}
                  </Text>
                  <If when={!!item().argsDigest}>
                    <MonoText>{item().argsDigest ?? ""}</MonoText>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>

        <View class="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="danger" testID="nest-audit-clear" onPress={() => void onClear()}>
            {t("assistant.audit.clear")}
          </Button>
          <If when={clearArmed()}>
            <Hint tone="danger">{t("assistant.audit.clearConfirm")}</Hint>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
