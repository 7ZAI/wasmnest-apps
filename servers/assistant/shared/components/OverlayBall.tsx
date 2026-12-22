/**
 * Nest 全局悬浮球（`surface: overlay` 贡献面）
 *
 * NSH 宿主把该 AppView 装在球体槽位（默认 52pt，宿主管理位置与拖拽）；overlay
 * 贡献面的 host 白名单只有 `app.invoke` / `app.storage.*` / `ready`，没有
 * `apps.open` / `surface.open` / `route`，宿主也没有「点击展开小窗 / 打开主面」的
 * 交互通道（`surface.open` 属 shell-only 管理面，不能从 app 通道调用）。因此本面
 * 只渲染品牌球体视觉，不伪造点击行为；主入口由工具栏 `globalEntries` 提供。
 *
 * 视觉对齐 Tauri FloatBall：品牌暖橙球底 + 白色光核 + 左上高光，不使用 emoji /
 * 字符图标。缺省无会话状态源，保持静态 idle 形态。
 */
import { signal, Text, token, View } from "nsh";
import { createHostBridge } from "../../../../shared/nsh-sdk/index";
import { createTranslator, normalizeLocale, type AssistantLocale } from "../i18n";

export function OverlayBall() {
  const bridge = createHostBridge();
  const locale = signal<AssistantLocale>(normalizeLocale(bridge.params.locale));
  const t = createTranslator(() => locale());
  bridge.onLocaleChange((next) => locale.set(normalizeLocale(next)));

  const brand = token("brand");
  const core = token("surface-highlight");

  return (
    <View
      testID="nest-global-overlay"
      role="image"
      accessibilityLabel={t("assistant.float.open")}
      class="relative flex-1 items-center justify-center overflow-hidden rounded-full shadow-lg"
      style={{ backgroundColor: brand }}
    >
      <View
        accessibilityElementsHidden
        style={{
          position: "absolute",
          left: 8,
          top: 6,
          width: 17,
          height: 17,
          borderRadius: 9,
          backgroundColor: core,
          opacity: 0.32,
        }}
      />
      <View
        accessibilityElementsHidden
        style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: core, opacity: 0.96 }}
      />
      <Text class="text-[10px] font-semibold text-primary-foreground" accessibilityElementsHidden>
        Nest
      </Text>
    </View>
  );
}
