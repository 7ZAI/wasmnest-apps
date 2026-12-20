/**
 * 工具调用卡片流（共享组件 · NSH 版）
 *
 * 渲染工具名、目标应用、参数摘要、风险标记与状态；write / danger 的确认卡
 * （批准 / 拒绝，danger 第二次展示影响范围）。纯展示：状态来自会话，决定经回调上交。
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

export function ToolCards(props: {
  cards: () => ToolCardState[];
  t: (key: string, params?: Record<string, unknown>) => string;
  onConfirm: (id: string, decision: ConfirmationDecision) => void;
}) {
  const t = props.t;
  return (
    <If when={props.cards().length > 0}>
      <View testID="nest-tool-cards" class="gap-2 px-4 pt-2">
        <Each of={props.cards()} key={(card) => card.id}>
          {(item) => (
              <View
                testID="nest-tool-card"
                class="gap-2 rounded-(--radius) border border-border bg-card p-3"
              >
                <View class="flex-row flex-wrap items-center gap-2">
                  <Text testID="nest-tool-name" class="text-sm font-medium text-foreground">
                    {item().label}
                  </Text>
                  <If when={!!item().appId}>
                    <MonoText>{item().appId ?? ""}</MonoText>
                  </If>
                  <Tag tone={riskTone(item().risk)}>{t(riskLabelKey(item().risk))}</Tag>
                  <Tag tone={item().state === "error" ? "bad" : item().state === "done" ? "ok" : "muted"}>
                    {stateLabel(t, item().state)}
                  </Tag>
                </View>

                <If when={!!item().argsSummary}>
                  <View class="gap-0.5">
                    <Text class="text-xs text-muted-foreground">{t("assistant.tool.args")}</Text>
                    <MonoText>{item().argsSummary}</MonoText>
                  </View>
                </If>

                <If when={item().state === "awaiting" && !!item().confirmation}>
                  <View class="gap-2 rounded-(--radius) border border-warning/40 bg-warning-light p-2">
                    <Text class="text-sm text-warning-ink">
                      {item().confirmation?.stage === 2
                        ? t("assistant.tool.confirmAgain")
                        : t("assistant.tool.confirmPrompt", { label: item().label })}
                    </Text>
                    <If when={!!item().confirmation?.impact}>
                      <Text class="text-xs text-warning-ink">
                        {`${t("assistant.tool.impact")}：${item().confirmation?.impact ?? ""}`}
                      </Text>
                    </If>
                    <View class="flex-row flex-wrap gap-2">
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
                  <View class="gap-0.5">
                    <Text class="text-xs text-muted-foreground">{t("assistant.tool.result")}</Text>
                    <MonoText>{item().resultSummary ?? ""}</MonoText>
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
