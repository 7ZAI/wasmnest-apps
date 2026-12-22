/**
 * Nest 线性图标（几何自绘）
 *
 * NSH 无内置 SVG 图标组件，图标一律用 View 的绝对定位线条 / 圆角框组合绘制，
 * 对齐 Tauri 版 16px 线性图标。颜色取语义 token；图标对无障碍树隐藏，名称由外层
 * 按钮的 accessibilityLabel 提供。禁止 emoji / 字符图标。
 */
import type { JSX } from "nsh";
import { token, View } from "nsh";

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
  rotate?: number;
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
        rotate: props.rotate,
      }}
    />
  );
}

function Dot(props: { left: number; top: number; size: number; color?: string }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.size,
        height: props.size,
        borderRadius: props.size / 2,
        backgroundColor: ink(props.color),
      }}
    />
  );
}

export function MenuGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={2} top={4} width={12} height={1.6} color={props.color} />
      <Line left={2} top={7.2} width={12} height={1.6} color={props.color} />
      <Line left={2} top={10.4} width={12} height={1.6} color={props.color} />
    </GlyphBox>
  );
}

export function PlusGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={2} top={7.2} width={12} height={1.6} color={props.color} />
      <Line left={7.2} top={2} width={1.6} height={12} color={props.color} />
    </GlyphBox>
  );
}

export function GearGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline
        left={4.6}
        top={4.6}
        width={6.8}
        height={6.8}
        radius={3.4}
        borderWidth={1.5}
        color={props.color}
      />
      <Line left={7} top={0.5} width={2} height={3} color={props.color} />
      <Line left={7} top={12.5} width={2} height={3} color={props.color} />
      <Line left={0.5} top={7} width={3} height={2} color={props.color} />
      <Line left={12.5} top={7} width={3} height={2} color={props.color} />
    </GlyphBox>
  );
}

export function BookmarkGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline
        left={3.5}
        top={2}
        width={9}
        height={12}
        radius={1.5}
        borderWidth={1.5}
        color={props.color}
      />
    </GlyphBox>
  );
}

export function AuditGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Dot left={1.5} top={4.2} size={1.8} color={props.color} />
      <Dot left={1.5} top={7.2} size={1.8} color={props.color} />
      <Dot left={1.5} top={10.2} size={1.8} color={props.color} />
      <Line left={5} top={4.4} width={9} height={1.4} color={props.color} />
      <Line left={5} top={7.4} width={9} height={1.4} color={props.color} />
      <Line left={5} top={10.4} width={9} height={1.4} color={props.color} />
    </GlyphBox>
  );
}

export function PaperclipGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline
        left={5}
        top={2.5}
        width={6}
        height={10}
        radius={3}
        borderWidth={1.5}
        color={props.color}
        rotate={32}
      />
    </GlyphBox>
  );
}

export function MicGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline
        left={5.5}
        top={1.5}
        width={5}
        height={8}
        radius={2.5}
        borderWidth={1.5}
        color={props.color}
      />
      <Line left={2.5} top={9} width={1.6} height={3.4} rotate={-32} color={props.color} />
      <Line left={11.9} top={9} width={1.6} height={3.4} rotate={32} color={props.color} />
      <Line left={7.2} top={12.5} width={1.6} height={2} color={props.color} />
    </GlyphBox>
  );
}

export function StarGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={2.5} top={7.2} width={11} height={1.6} color={props.color} />
      <Line left={7.2} top={2.5} width={1.6} height={11} color={props.color} />
      <Line left={3.7} top={3.7} width={8.6} height={1.2} rotate={45} color={props.color} />
      <Line left={3.7} top={11.1} width={8.6} height={1.2} rotate={-45} color={props.color} />
    </GlyphBox>
  );
}

export function SendArrowGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={7.2} top={3} width={1.7} height={10.5} color={props.color} />
      <Line left={3.4} top={4.2} width={6.2} height={1.7} rotate={-42} color={props.color} />
      <Line left={6.4} top={4.2} width={6.2} height={1.7} rotate={42} color={props.color} />
    </GlyphBox>
  );
}

export function StopSquareGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <View
        style={{
          position: "absolute",
          left: 4,
          top: 4,
          width: 8,
          height: 8,
          borderRadius: 2,
          backgroundColor: ink(props.color),
        }}
      />
    </GlyphBox>
  );
}

export function PencilGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={3.5} top={9.5} width={9} height={1.7} rotate={-45} color={props.color} />
    </GlyphBox>
  );
}

export function CloseXGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={3} top={7.2} width={10} height={1.7} rotate={45} color={props.color} />
      <Line left={3} top={7.2} width={10} height={1.7} rotate={-45} color={props.color} />
    </GlyphBox>
  );
}

export function ChevronDownGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={3.5} top={6.4} width={6} height={1.6} rotate={45} color={props.color} />
      <Line left={7} top={6.4} width={6} height={1.6} rotate={-45} color={props.color} />
    </GlyphBox>
  );
}

export function ChevronRightGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={5.5} top={3.5} width={6} height={1.6} rotate={45} color={props.color} />
      <Line left={5.5} top={11} width={6} height={1.6} rotate={-45} color={props.color} />
    </GlyphBox>
  );
}

export function RestoreGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline
        left={2.5}
        top={2.5}
        width={11}
        height={11}
        radius={5.5}
        borderWidth={1.5}
        color={props.color}
      />
      <Line left={7.2} top={4} width={1.6} height={4.5} color={props.color} />
      <Line left={7.2} top={7} width={3} height={1.6} rotate={40} color={props.color} />
    </GlyphBox>
  );
}