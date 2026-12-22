/**
 * Card / CardGrid —— G3 自适应卡片参考实现（NSH TSX）
 *
 * 部件划分对齐 shadcn-nsh v0.20.0 `card.tsx` 的结构（Card / CardHeader / CardTitle /
 * CardDescription / CardContent / CardFooter），样式全部绑定本 app `theme.json` 的
 * 语义 token，不引入第三方运行时。其它 app 可按同一 API 拷贝本文件并改绑自家 token。
 *
 * CardGrid 用 CSS grid 排卡片，列数按栅格自身实测宽度（onLayout）切换：
 * 宽屏 ≥ 1100pt → wide（默认 3 列）、≥ 760pt → medium（默认 2 列）、其余单列。
 * `minmax(0, 1fr)` 允许长标题 / 长路径在列内换行而不把栅格撑破。
 */
import type { JSX } from "nsh";
import { signal, Text, View } from "nsh";

/** 宽屏断点：栅格自身宽度达到该值时用 `wide` 列数。 */
export const CARD_GRID_WIDE_MIN = 1100;
/** 中屏断点：栅格自身宽度达到该值时用 `medium` 列数。 */
export const CARD_GRID_MEDIUM_MIN = 760;

export interface CardGridColumns {
  /** 宽屏列数（默认 3）。 */
  wide?: number;
  /** 中屏列数（默认 2）。 */
  medium?: number;
}

/** 给定宽度下的列数：宽屏、中屏，否则单列。 */
export function cardColumns(width: number, columns: CardGridColumns = {}): number {
  if (width >= CARD_GRID_WIDE_MIN) return columns.wide ?? 3;
  if (width >= CARD_GRID_MEDIUM_MIN) return columns.medium ?? 2;
  return 1;
}

/** 卡片表面：语义 card 底色 + 边框 + 主题圆角，纵向排列部件。 */
export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3 rounded-(--radius) border border-border bg-card p-4 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

/** 卡片头部：标题、说明（可选操作区）纵向排列。 */
export function CardHeader(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View testID={props.testID} class={`gap-1 ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}

/** 卡片标题：二级标题语义，长文本自然换行。 */
export function CardTitle(props: {
  children?: JSX.Element | string;
  class?: string;
  testID?: string;
}) {
  return (
    <Text
      testID={props.testID}
      role="header"
      accessibilityLevel={2}
      class={`text-base font-semibold text-foreground ${props.class ?? ""}`}
    >
      {props.children}
    </Text>
  );
}

/** 标题下一行的次要说明。 */
export function CardDescription(props: {
  children?: JSX.Element | string;
  class?: string;
  testID?: string;
}) {
  return (
    <Text testID={props.testID} class={`text-sm text-muted-foreground ${props.class ?? ""}`}>
      {props.children}
    </Text>
  );
}

/** 卡片正文；在等高卡片里占满剩余高度，把底部操作区推到同一基线。 */
export function CardContent(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View testID={props.testID} class={`flex-1 gap-2 ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}

/** 卡片底部操作区：换行排列、靠尾部对齐。 */
export function CardFooter(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`flex-row flex-wrap items-center justify-end gap-2 pt-1 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

/** 自适应卡片栅格：列数随自身宽度切换，子项保持等高。 */
export function CardGrid(props: {
  children?: JSX.Element;
  columns?: CardGridColumns;
  class?: string;
  testID?: string;
}) {
  const width = signal(0);
  const count = () => cardColumns(width(), props.columns);
  return (
    <View
      testID={props.testID}
      class={`gap-3 ${props.class ?? ""}`}
      style={{
        display: "grid",
        gridTemplateColumns: `repeat(${count()}, minmax(0, 1fr))`,
      }}
      onLayout={({ bounds }) => {
        const next = bounds.size.width;
        if (next !== width()) width.set(next);
      }}
    >
      {props.children}
    </View>
  );
}
