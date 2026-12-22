import type { JSX } from "nsh"
import { token, View } from "nsh"

/**
 * View 描边 / 绝对定位线条自绘的线性图标集。
 * NSH 没有内置 SVG 图标组件，图标对无障碍树隐藏，语义由外层按钮的 accessibilityLabel 提供；
 * 颜色取语义 token（默认 muted-foreground），尺寸对齐 Tauri 版 14–16px 线性图标。
 */
function ink(color?: string): string {
  return token((color ?? "muted-foreground") as "muted-foreground")
}

function GlyphBox(props: { children?: JSX.Element; size?: number }) {
  const size = props.size ?? 16
  return (
    <View class="relative shrink-0" style={{ width: size, height: size }} accessibilityElementsHidden>
      {props.children}
    </View>
  )
}

function Line(props: { left: number; top: number; width: number; height: number; rotate?: number; color?: string }) {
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
  )
}

function Outline(props: {
  left: number
  top: number
  width: number
  height: number
  radius?: number
  borderWidth?: number
  color?: string
  fill?: string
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
  )
}

export function PlusGlyph() {
  return (
    <View class="relative h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  )
}

export function MinusGlyph() {
  return (
    <View class="h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  )
}

/** 对勾（默认取主色前景，用于主色底的复选/选中态）。 */
export function CheckGlyph(props: { color?: string }) {
  return (
    <GlyphBox size={12}>
      <Line left={1.5} top={6} width={4} height={1.6} rotate={45} color={props.color ?? "primary-foreground"} />
      <Line left={4} top={4.5} width={7} height={1.6} rotate={-45} color={props.color ?? "primary-foreground"} />
    </GlyphBox>
  )
}

export function ChevronGlyph(props: { direction?: "left" | "right" | "down" | "up"; color?: string }) {
  const rotation =
    props.direction === "down" ? 45 : props.direction === "right" ? -45 : props.direction === "left" ? 135 : -135
  return (
    <View
      accessibilityElementsHidden
      class="h-2 w-2 border-r-2 border-b-2"
      style={{ rotate: rotation, borderColor: ink(props.color) }}
    />
  )
}

/** 发送到设备：纸飞机。 */
export function SendGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={1.5} top={6.9} width={13} height={1.6} rotate={-45} color={props.color} />
      <Line left={7.5} top={2} width={7} height={1.6} rotate={45} color={props.color} />
      <Line left={7.5} top={12.5} width={7} height={1.6} rotate={-45} color={props.color} />
    </GlyphBox>
  )
}

/** 下载：向下箭头 + 托盘。 */
export function DownloadGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={7.2} top={1.5} width={1.6} height={9} color={props.color} />
      <Line left={4} top={7} width={6} height={1.6} rotate={45} color={props.color} />
      <Line left={9.5} top={7} width={6} height={1.6} rotate={-45} color={props.color} />
      <Line left={2} top={13.2} width={12} height={1.6} color={props.color} />
    </GlyphBox>
  )
}

/** 刷新：圆环 + 右上缺口。 */
export function RefreshGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline left={2} top={2} width={12} height={12} radius={6} borderWidth={1.5} color={props.color} />
      <View style={{ position: "absolute", left: 10.5, top: 0.5, width: 4, height: 4, backgroundColor: token("card") }} />
      <Line left={10} top={0.5} width={4} height={1.5} color={props.color} />
      <Line left={12.5} top={0.5} width={1.5} height={3} color={props.color} />
    </GlyphBox>
  )
}

/** 传输队列：三条横线。 */
export function QueueGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Line left={2} top={3.5} width={12} height={1.6} color={props.color} />
      <Line left={2} top={7.2} width={12} height={1.6} color={props.color} />
      <Line left={2} top={10.9} width={8} height={1.6} color={props.color} />
    </GlyphBox>
  )
}

/** 设置：中心圆环 + 四向齿条。 */
export function SettingsGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline left={4.75} top={4.75} width={6.5} height={6.5} radius={3.25} borderWidth={1.5} color={props.color} />
      <Line left={7} top={0.5} width={2} height={3} color={props.color} />
      <Line left={7} top={12.5} width={2} height={3} color={props.color} />
      <Line left={0.5} top={7} width={3} height={2} color={props.color} />
      <Line left={12.5} top={7} width={3} height={2} color={props.color} />
    </GlyphBox>
  )
}

/** 附近设备：两个头像点 + 肩线。 */
export function PeopleGlyph(props: { color?: string }) {
  return (
    <GlyphBox>
      <Outline left={2} top={2} width={5} height={5} radius={2.5} borderWidth={1.4} color={props.color} />
      <Outline left={9} top={3.5} width={4} height={4} radius={2} borderWidth={1.4} color={props.color} />
      <Line left={1} top={11.5} width={7} height={1.5} color={props.color} />
      <Line left={9} top={11.5} width={5} height={1.5} color={props.color} />
    </GlyphBox>
  )
}

/** 传输方向：上=发送 / 下=接收。 */
export function DirectionGlyph(props: { direction: "up" | "down"; color?: string }) {
  const flip = props.direction === "up" ? 1 : -1
  return (
    <GlyphBox size={14}>
      <Line left={6.2} top={props.direction === "up" ? 2 : 12} width={1.6} height={10} color={props.color} />
      <Line left={3} top={props.direction === "up" ? 4.5 : 9.5} width={5.6} height={1.5} rotate={45 * flip} color={props.color} />
      <Line left={7.4} top={props.direction === "up" ? 4.5 : 9.5} width={5.6} height={1.5} rotate={-45 * flip} color={props.color} />
    </GlyphBox>
  )
}

/** 关闭：交叉两条线。 */
export function CloseGlyph(props: { color?: string }) {
  return (
    <GlyphBox size={14}>
      <Line left={2} top={6.2} width={10} height={1.6} rotate={45} color={props.color} />
      <Line left={2} top={6.2} width={10} height={1.6} rotate={-45} color={props.color} />
    </GlyphBox>
  )
}
