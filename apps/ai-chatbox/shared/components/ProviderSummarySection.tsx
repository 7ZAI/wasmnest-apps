/**
 * 已配置供应商折叠摘要：点行编辑，底部添加入口直达模板选择。
 */
import { signal, Text, View } from "nsh";
import type { AiChatStore } from "../store";
import { Button, ChevronGlyph, Hint, Tag } from "../ui";
import { ProviderAvatar } from "./ProviderAvatar";

export function ProviderSummarySection(props: {
  store: AiChatStore;
  onAdd: () => void;
  onEdit: (id: string) => void;
}) {
  const store = props.store;
  const expanded = signal(true);
  return (
    <View testID="provider-summary" class="rounded-(--radius) border border-border bg-card">
      <Button
        variant="ghost"
        testID="provider-summary-toggle"
        accessibilityLabel={
          expanded() ? store.t("collapseProviders") : store.t("expandProviders")
        }
        onPress={() => expanded.set(!expanded())}
        justify="start"
        class="w-full gap-2 rounded-(--radius) border-0 px-3.5 py-2.5"
      >
        <Text class="text-xs font-medium text-muted-foreground">
          {store.t("configuredProviders")}
        </Text>
        <Tag tone="muted">{String(store.providers().length)}</Tag>
        <View class="flex-1" />
        <ChevronGlyph direction={expanded() ? "up" : "down"} />
      </Button>

      <If when={expanded()}>
        <View testID="provider-summary-list" class="border-t border-border">
          <If when={store.providers().length === 0}>
            <View class="px-3.5 py-3">
              <Hint>{store.t("noConfiguredProviders")}</Hint>
            </View>
          </If>
          <Each of={store.providers()} key={(p) => p.id}>
            {(item) => (
              <Button
                variant="ghost"
                testID="provider-summary-row"
                accessibilityLabel={item().name}
                onPress={() => props.onEdit(item().id)}
                justify="start"
                class="w-full gap-2.5 border-t border-border px-3.5 py-2.5"
              >
                <ProviderAvatar presetId={item().presetId} name={item().name} size={28} />
                <Text class="flex-1 text-left text-sm text-foreground">{item().name}</Text>
                <If when={store.activeProviderId() === item().id}>
                  <Tag tone="muted">{store.t("activeProvider")}</Tag>
                </If>
                <ChevronGlyph direction="right" />
              </Button>
            )}
          </Each>
        </View>
      </If>

      <Button
        variant="ghost"
        testID="provider-summary-add"
        accessibilityLabel={store.t("addProvider")}
        onPress={props.onAdd}
        justify="between"
        class="w-full gap-2 border-t border-border px-3.5 py-2.5"
      >
        <Text class="text-sm text-muted-foreground">{store.t("addProvider")}</Text>
        <ChevronGlyph direction="right" />
      </Button>
    </View>
  );
}
