import type { JSX } from "nsh";
import { token, View } from "nsh";

/**
 * 线性图标：用 View 的描边 / 绝对定位线条自绘，尺寸与 Tauri 版 16px 线性图标一致。
 * 颜色取 `muted-foreground` 语义 token，不写裸色值；所有图标对无障碍树隐藏，
 * 由外层按钮的 accessibilityLabel 提供名称。
 */
function ink(): string {
  return token("muted-foreground");
}

function GlyphBox(props: { children?: JSX.Element }) {
  return (
    <View class="relative h-4 w-4 shrink-0" accessibilityElementsHidden>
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
        backgroundColor: props.color ?? ink(),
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
        borderColor: props.color ?? ink(),
        backgroundColor: props.fill,
      }}
    />
  );
}

export function MenuGlyph() {
  return (
    <GlyphBox>
      <Line left={2} top={3.5} width={12} height={1.5} />
      <Line left={2} top={7.25} width={12} height={1.5} />
      <Line left={2} top={11} width={12} height={1.5} />
    </GlyphBox>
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

export function CloseGlyph() {
  return (
    <GlyphBox>
      <Line left={2} top={7.25} width={12} height={1.5} rotate={45} />
      <Line left={2} top={7.25} width={12} height={1.5} rotate={-45} />
    </GlyphBox>
  );
}

export function PencilGlyph() {
  return (
    <GlyphBox>
      <Line left={3} top={7} width={10} height={2.5} rotate={-45} />
      <Line left={1.5} top={11.5} width={3} height={2.5} rotate={-45} />
    </GlyphBox>
  );
}

export function TrashGlyph(props: { color?: string }) {
  const color = props.color ? token(props.color as "muted-foreground") : ink();
  return (
    <GlyphBox>
      <Line left={2} top={3.5} width={12} height={1.5} color={color} />
      <Outline left={6} top={1.5} width={4} height={2.5} radius={1} color={color} />
      <Outline left={3.5} top={6} width={9} height={7.5} radius={2} color={color} />
      <Line left={6.5} top={8} width={1} height={3.5} color={color} />
      <Line left={8.5} top={8} width={1} height={3.5} color={color} />
    </GlyphBox>
  );
}

export function SaveGlyph() {
  return (
    <GlyphBox>
      <Outline left={2} top={2} width={12} height={12} radius={2} />
      <View
        style={{
          position: "absolute",
          left: 5,
          top: 2.5,
          width: 6,
          height: 3.5,
          borderRadius: 1,
          backgroundColor: ink(),
        }}
      />
      <Outline left={4.5} top={9.5} width={7} height={4.5} radius={1} borderWidth={1.2} />
    </GlyphBox>
  );
}

export function PasteGlyph() {
  return (
    <GlyphBox>
      <Outline left={2.5} top={2.5} width={11} height={11.5} radius={2} />
      <Outline left={5.5} top={1} width={5} height={3} radius={1.5} fill={token("card")} />
      <Line left={5} top={7} width={6} height={1} />
      <Line left={5} top={9.5} width={6} height={1} />
    </GlyphBox>
  );
}

export function CopyGlyph() {
  return (
    <GlyphBox>
      <Outline left={2.5} top={2.5} width={8} height={9} radius={2} />
      <Outline left={5.5} top={5} width={8} height={9} radius={2} fill={token("card")} />
    </GlyphBox>
  );
}

export function ClockGlyph() {
  return (
    <GlyphBox>
      <Outline left={2} top={2} width={12} height={12} radius={6} />
      <Line left={7.25} top={4.5} width={1.5} height={4} />
      <Line left={7.25} top={7.25} width={3.5} height={1.5} />
    </GlyphBox>
  );
}

export function ArchiveGlyph() {
  return (
    <GlyphBox>
      <Outline left={2} top={2.5} width={12} height={3} radius={1.2} />
      <Outline left={3} top={5.5} width={10} height={8} radius={1.5} />
      <Line left={6} top={8} width={4} height={1.5} />
    </GlyphBox>
  );
}

export function SettingsGlyph() {
  return (
    <GlyphBox>
      <Line left={7.25} top={1} width={1.5} height={3} />
      <Line left={7.25} top={12} width={1.5} height={3} />
      <Line left={1} top={7.25} width={3} height={1.5} />
      <Line left={12} top={7.25} width={3} height={1.5} />
      <Line left={2.3} top={2.3} width={3} height={1.5} rotate={45} />
      <Line left={10.7} top={2.3} width={3} height={1.5} rotate={-45} />
      <Line left={2.3} top={12.2} width={3} height={1.5} rotate={-45} />
      <Line left={10.7} top={12.2} width={3} height={1.5} rotate={45} />
      <Outline left={5} top={5} width={6} height={6} radius={3} />
    </GlyphBox>
  );
}

export function CheckGlyph(props: { color?: string }) {
  const color = props.color ? token(props.color as "muted-foreground") : ink();
  return (
    <GlyphBox>
      <Line left={3} top={8} width={4} height={1.5} rotate={45} color={color} />
      <Line left={5.5} top={9.5} width={7} height={1.5} rotate={-45} color={color} />
    </GlyphBox>
  );
}
