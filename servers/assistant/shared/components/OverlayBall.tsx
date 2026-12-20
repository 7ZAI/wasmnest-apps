/**
 * Nest 全局悬浮球（`surface: overlay` 贡献面）
 *
 * NSH 宿主把该 AppView 装在球体槽位（52pt，宿主管理位置与拖拽，贡献面只占
 * `app.invoke` / storage 窄白名单）。旧 `mountOverlay` 的「点击展开小窗 + 整页
 * 切换」在 NSH 宿主尚无对应宿主通道（贡献面没有 `route` / `apps.open` 白名单，
 * 宿主也无一键打开主面的入口），因此本面只渲染球体视觉，不使用假交互。
 */
import { signal, Text, View } from "nsh";
import { createHostBridge } from "../../../../shared/nsh-sdk/index";
import { createTranslator, normalizeLocale, type AssistantLocale } from "../i18n";

export function OverlayBall() {
  const bridge = createHostBridge();
  const locale = signal<AssistantLocale>(normalizeLocale(bridge.params.locale));
  const t = createTranslator(() => locale());
  bridge.onLocaleChange((next) => locale.set(normalizeLocale(next)));

  return (
    <View
      testID="nest-global-overlay"
      role="image"
      accessibilityLabel={t("assistant.float.open")}
      class="flex-1 items-center justify-center rounded-full bg-primary shadow-lg transition-colors duration-200 ease-out motion-reduce:transition-none"
    >
      <View class="h-5 w-5 rounded-full bg-primary-foreground" />
      <Text class="text-xs font-semibold text-primary-foreground">Nest</Text>
    </View>
  );
}
