/**
 * 工具调用卡片流（共享组件 · NSH 版）
 *
 * 对齐 Tauri：800px 居中列；卡片按状态着色（awaiting 强调色、error / rejected
 * 危险色、stopped 虚线）。渲染工具名、目标应用、参数摘要、风险标记与状态；
 * write / danger 的确认卡（批准 / 拒绝，danger 第二次展示影响范围）。纯展示，
 * 决定经回调上交会话。
 */
import { Text, View } from "nsh";
import { riskLabelKey } from "../tools/risk";
import type { ConfirmationDecision, ToolCardState } from "../tools/types";
import { Button, MonoText, Tag } from "../ui";

function stateLabel(t: (key: string) => string, state: ToolCardState["state"]): string {
  switch (state) {
    case "running":
      return t("assistant.tool.running");
    case "awaiting":
      return t("assistant.tool.awaiting");
    case "done":
      return t("assistant.tool.done");
    case "error":
      return t("assistant.tool.error");
    case "rejected":
      return t("assistant.tool.rejected");
    case "stopped":
      return t("assistant.tool.stopped");
    default:
      return state;
  }
}

function riskTone(risk: ToolCardState["risk"]): "ok" | "info" | "warn" | "bad" {
  if (risk === "danger") return "bad";
  if (risk === "write") return "warn";
  if (risk === "ui") return "info";
  return "ok";
}

function cardTone(state: ToolCardState["state"]): string {
  if (state === "awaiting") return "border-info bg-primary/10";
  if (state === "error" || state === "rejected") return "border-destructive bg-secondary";
  if (state === "stopped") return "border-dashed border-border bg-secondary";
  return "border-border bg-secondary";
}

export function ToolCards(props: {
  cards: () => ToolCardState[];
  t: (key: string, params?: Record<string, unknown>) => string;
  onConfirm: (id: string, decision: ConfirmationDecision) => void;
}) {
  const t = props.t;
  return (
    <If when={props.cards().length > 0}>
      <View testID="nest-tool-cards" class="mx-auto w-full max-w-[800px] gap-2.5 px-7 pt-2">
        <Each of={props.cards()} key={(card) => card.id}>
          {(item) => (
            <View
              testID="nest-tool-card"
              class={`gap-2 rounded-(--radius) border p-3 ${cardTone(item().state)}`}
            >
              <View class="flex-row flex-wrap items-center gap-2">
                <Text testID="nest-tool-name" class="text-sm font-semibold text-foreground">
                  {item().label}
                </Text>
                <If when={!!item().appId}>
                  <MonoText class="text-muted-foreground">{item().appId ?? ""}</MonoText>
                </If>
                <Tag tone={riskTone(item().risk)}>{t(riskLabelKey(item().risk))}</Tag>
                <Text class="ml-auto text-xs text-muted-foreground">
                  {stateLabel(t, item().state)}
                </Text>
              </View>

              <If when={!!item().argsSummary}>
                <View class="flex-row flex-wrap items-baseline gap-1.5">
                  <Text class="shrink-0 text-xs text-muted-foreground">
                    {t("assistant.tool.args")}
                  </Text>
                  <MonoText class="min-w-0 flex-1 text-muted-foreground">
                    {item().argsSummary}
                  </MonoText>
                </View>
              </If>

              <If when={item().state === "awaiting" && !!item().confirmation}>
                <View class="mt-1 gap-2 rounded-(--radius) border border-border bg-card p-3">
                  <Text class="text-sm leading-6 text-foreground">
                    {item().confirmation?.stage === 2
                      ? t("assistant.tool.confirmAgain")
                      : t("assistant.tool.confirmPrompt", { label: item().label })}
                  </Text>
                  <If when={!!item().confirmation?.impact}>
                    <Text class="text-sm text-danger-ink">
                      {`${t("assistant.tool.impact")}：${item().confirmation?.impact ?? ""}`}
                    </Text>
                  </If>
                  <View class="mt-1 flex-row flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      testID="nest-tool-approve"
                      onPress={() =>
                        props.onConfirm(item().confirmation?.id ?? item().id, "approve")
                      }
                    >
                      {t("assistant.tool.confirm")}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      testID="nest-tool-reject"
                      onPress={() =>
                        props.onConfirm(item().confirmation?.id ?? item().id, "reject")
                      }
                    >
                      {t("assistant.tool.reject")}
                    </Button>
                  </View>
                </View>
              </If>

              <If when={item().state === "done" && !!item().resultSummary}>
                <View class="flex-row flex-wrap items-baseline gap-1.5">
                  <Text class="shrink-0 text-xs text-muted-foreground">
                    {t("assistant.tool.result")}
                  </Text>
                  <MonoText class="min-w-0 flex-1 text-muted-foreground">
                    {item().resultSummary ?? ""}
                  </MonoText>
                </View>
              </If>

              <If when={!!item().errorMessage}>
                <Text class="text-xs text-danger-ink">{item().errorMessage}</Text>
              </If>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}
