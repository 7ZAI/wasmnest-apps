import { View } from "nsh"

/** 绘制型图标：不依赖字体字符 */
export function PlusGlyph(props: { class?: string; tone?: "default" | "onPrimary" }) {
  const bar = props.tone === "onPrimary" ? "bg-primary-foreground" : "bg-muted-foreground";
  return (
    <View class={`relative h-3 w-3 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class={`absolute h-0.5 w-3 rounded-full ${bar}`} />
      <View class={`absolute h-3 w-0.5 rounded-full ${bar}`} />
    </View>
  );
}

export function MinusGlyph(props: { class?: string }) {
  return (
    <View class={`h-3 w-3 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function CloseGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute h-0.5 w-4 rotate-45 rounded-full bg-muted-foreground" />
      <View class="absolute h-0.5 w-4 -rotate-45 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function ChevronGlyph(props: { direction: "left" | "right" | "down" | "up"; class?: string }) {
  const rotation =
    props.direction === "down"
      ? 45
      : props.direction === "right"
        ? -45
        : props.direction === "left"
          ? 135
          : -135;
  return (
    <View
      accessibilityElementsHidden
      class={`h-2 w-2 border-r-2 border-b-2 border-muted-foreground ${props.class ?? ""}`}
      style={{ rotate: rotation }}
    />
  );
}

export function PencilGlyph(props: { class?: string }) {
  return (
    <View class={`flex-row items-center gap-0.5 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-2.5 w-1 rotate-45 rounded-sm border border-muted-foreground" />
      <View class="h-0.5 w-1.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function TrashGlyph(props: { class?: string }) {
  return (
    <View class={`items-center gap-0.5 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-0.5 w-3.5 rounded-full bg-muted-foreground" />
      <View class="h-2.5 w-2.5 rounded-b-sm border border-muted-foreground" />
    </View>
  );
}
/** 齿轮：设置入口（顶栏）。8 根辐条 + 中心圆。 */
export function GearGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-4 w-4 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute h-4 w-0.5 rounded-full bg-muted-foreground" />
      <View class="absolute h-4 w-0.5 rounded-full bg-muted-foreground" style={{ rotate: 45 }} />
      <View class="absolute h-4 w-0.5 rounded-full bg-muted-foreground" style={{ rotate: 90 }} />
      <View class="absolute h-4 w-0.5 rounded-full bg-muted-foreground" style={{ rotate: 135 }} />
      <View class="absolute h-2.5 w-2.5 rounded-full border-2 border-muted-foreground bg-card" />
    </View>
  );
}

/** 汉堡菜单：移动端会话抽屉入口。 */
export function MenuGlyph(props: { class?: string }) {
  return (
    <View class={`items-center gap-[3px] ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-0.5 w-4 rounded-full bg-muted-foreground" />
      <View class="h-0.5 w-4 rounded-full bg-muted-foreground" />
      <View class="h-0.5 w-4 rounded-full bg-muted-foreground" />
    </View>
  );
}

/** 发送：向上箭头（Tauri ChatInput 主按钮）。 */
export function SendGlyph(props: { class?: string; tone?: "onPrimary" | "muted" }) {
  const shaft = props.tone === "muted" ? "bg-muted-foreground" : "bg-primary-foreground";
  const head =
    props.tone === "muted" ? "border-muted-foreground" : "border-primary-foreground";
  return (
    <View class={`relative h-4 w-4 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class={`absolute h-4 w-0.5 rounded-full ${shaft}`} />
      <View class={`absolute h-2 w-2 rotate-45 border-l-2 border-t-2 ${head}`} />
    </View>
  );
}

/** 停止：实心方块（流式生成期间替换发送按钮）。 */
export function StopGlyph(props: { class?: string }) {
  return (
    <View class={`h-3 w-3 rounded-[2px] bg-muted-foreground ${props.class ?? ""}`} accessibilityElementsHidden />
  );
}

/** 复制：两张重叠的圆角纸片。 */
export function CopyGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute left-0 top-0 h-2.5 w-2.5 rounded-[2px] border border-muted-foreground" />
      <View class="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-[2px] border border-muted-foreground bg-card" />
    </View>
  );
}

/** 用户头像：头 + 肩（对应 Tauri 用户消息的人形图标）。 */
export function UserGlyph(props: { class?: string }) {
  return (
    <View class={`items-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-1.5 w-1.5 rounded-full bg-primary-foreground" />
      <View class="mt-[2px] h-2 w-3 rounded-t-full bg-primary-foreground" />
    </View>
  );
}

/** 助手头像：机器人（无供应商品牌图时的兜底）。 */
export function BotGlyph(props: { class?: string }) {
  return (
    <View class={`items-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-1 w-0.5 rounded-full bg-muted-foreground" />
      <View class="h-2.5 w-3.5 flex-row items-center justify-center gap-1 rounded-[3px] border border-muted-foreground">
        <View class="h-0.5 w-0.5 rounded-full bg-muted-foreground" />
        <View class="h-0.5 w-0.5 rounded-full bg-muted-foreground" />
      </View>
    </View>
  );
}

/** 对话气泡：消息空态 / 会话空态。 */
export function BubbleGlyph(props: { class?: string }) {
  return (
    <View class={`items-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-3 w-4 rounded-[4px] border border-muted-foreground" />
      <View class="h-1 w-1 rotate-45 border-r border-b border-muted-foreground" style={{ marginTop: -2 }} />
    </View>
  );
}
