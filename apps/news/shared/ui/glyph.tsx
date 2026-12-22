import type { JSX } from "nsh";
import { Text, token, View } from "nsh";

/**
 * News 线性图标：沿用仓内「View 描边 / 绝对定位线条自绘」的口径（NSH 无内置
 * SVG 图标组件），尺寸对齐 Tauri 版 16px 线性图标；颜色取语义 token，图标本身
 * 对无障碍树隐藏，名称由外层按钮的 accessibilityLabel 提供。
 */
function ink(color?: string): string {
  return token((color ?? "muted-foreground") as "muted-foreground");
}

function GlyphBox(props: { children?: JSX.Element; size?: number }) {
  const size = props.size ?? 16;
  return (
    <View
      class="relative shrink-0"
      style={{ width: size, height: size }}
      accessibilityElementsHidden
    >
      {props.children}
    </View>
  );
}

function Line(props: {
  left: number;
  top: number;
  width: number;
  height: number;
  rotate?: number;
  color?: string;
}) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.width,
        height: props.height,
        borderRadius: props.height / 2,
        backgroundColor: ink(props.color),
        rotate: props.rotate,
      }}
    />
  );
}

function Outline(props: {
  left: number;
  top: number;
  width: number;
  height: number;
  radius?: number;
  borderWidth?: number;
  color?: string;
  fill?: string;
}) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.width,
        height: props.height,
        borderRadius: props.radius ?? 0,
        borderWidth: props.borderWidth ?? 1.5,
        borderColor: ink(props.color),
        backgroundColor: props.fill,
      }}
    />
  );
}

/** 刷新：圆环 + 右上缺口，语义等同 Tauri 的 refresh-cw。 */
export function RefreshGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline left={2} top={2} width={12} height={12} radius={6} borderWidth={1.5} color={props.color} />
      <View
        style={{
          position: "absolute",
          left: 10.5,
          top: 0.5,
          width: 4,
          height: 4,
          backgroundColor: token("card"),
        }}
      />
      <Line left={10} top={0.5} width={4} height={1.5} color={props.color} />
      <Line left={12.5} top={0.5} width={1.5} height={3} color={props.color} />
    </GlyphBox>
  );
}

/** 设置：中心圆环 + 四向齿条，语义等同 Tauri 的 gear。 */
export function SettingsGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline left={4.75} top={4.75} width={6.5} height={6.5} radius={3.25} borderWidth={1.5} color={props.color} />
      <Line left={7} top={0.5} width={2} height={3} color={props.color} />
      <Line left={7} top={12.5} width={2} height={3} color={props.color} />
      <Line left={0.5} top={7} width={3} height={2} color={props.color} />
      <Line left={12.5} top={7} width={3} height={2} color={props.color} />
    </GlyphBox>
  );
}

/** 返回：chevron-left 两条斜线。 */
export function ChevronLeftGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={3} top={3.5} width={9} height={1.6} rotate={-45} color={props.color} />
      <Line left={3} top={10.9} width={9} height={1.6} rotate={45} color={props.color} />
    </GlyphBox>
  );
}

/** 收藏星标：实心五角星（13px，与 Tauri 图标同尺寸）。 */
export function StarGlyph(props: { color?: string }) {
  return (
    <Text
      accessibilityElementsHidden
      class={props.color === "info" ? "text-info" : "text-muted-foreground"}
      style={{ fontSize: 13, lineHeight: 16 }}
    >
      ★
    </Text>
  );
}

export function PlusGlyph() {
  return (
    <View class="relative h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function MinusGlyph() {
  return (
    <View class="h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}
