/**
 * 供应商头像：确定性取色的名称首字（预设用品牌色）。
 */
import { Text, View } from "nsh";
import { providerAvatarTone, providerInitial } from "../providerAvatar";

export function ProviderAvatar(props: { presetId?: string; name: string; size?: number }) {
  const size = () => props.size ?? 36;
  const tone = () => providerAvatarTone(props.name, props.presetId);
  const initial = () => providerInitial(props.name, props.presetId);
  return (
    <View
      class="shrink-0 items-center justify-center rounded-full"
      style={{
        width: size(),
        height: size(),
        backgroundColor: tone(),
      }}
      accessibilityElementsHidden
    >
      <Text
        class="font-semibold text-brand-foreground"
        style={{ fontSize: Math.round(size() * 0.42) }}
      >
        {initial()}
      </Text>
    </View>
  );
}
