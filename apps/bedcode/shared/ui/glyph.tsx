import { View } from "nsh"

/** 绘制型图标：不依赖字体字符 / emoji。 */

export function PlusGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3 w-3 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function MinusGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-3 w-3 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function CloseGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute h-0.5 w-4 rotate-45 rounded-full bg-muted-foreground" />
      <View class="absolute h-0.5 w-4 -rotate-45 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function ChevronGlyph(props: {
  direction: "left" | "right" | "down" | "up";
  class?: string;
}) {
  const rotation =
    props.direction === "down" ? 45 : props.direction === "right" ? -45 : props.direction === "left" ? 135 : -135;
  return (
    <View
      accessibilityElementsHidden
      class={`h-2 w-2 border-r-2 border-b-2 border-muted-foreground ${props.class ?? ""}`}
      style={{ rotate: rotation }}
    />
  );
}

export function BackGlyph(props: { class?: string }) {
  return <ChevronGlyph direction="left" class={props.class} />;
}

/** 刷新：圆环 + 缺口方向的小箭头 */
export function RefreshGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute h-3.5 w-3.5 rounded-full border-2 border-muted-foreground border-t-transparent" />
      <View class="absolute h-1 w-1 rounded-full bg-muted-foreground -translate-y-1.5 translate-x-1.5" />
    </View>
  );
}

/** 侧边栏折叠 / 展开：窗口外框 + 左侧栏分隔 */
export function SidebarGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-3.5 w-4 flex-row overflow-hidden rounded-sm border border-muted-foreground ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="w-1.5 bg-muted-foreground/55" />
      <View class="w-px bg-muted-foreground/70" />
      <View class="flex-1" />
    </View>
  );
}

export function FolderGlyph(props: { open?: boolean; class?: string }) {
  return (
    <View class={`h-3.5 w-4 flex-col ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-1 w-2 rounded-t-sm border border-b-0 border-muted-foreground" />
      <View
        class={`flex-1 rounded-sm border border-muted-foreground ${
          props.open ? "bg-muted" : ""
        }`}
      />
    </View>
  );
}

export function FileGlyph(props: { class?: string }) {
  return (
    <View class={`h-3.5 w-3 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="flex-1 rounded-sm border border-muted-foreground" />
    </View>
  );
}

export function SearchGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-2.5 w-2.5 rounded-full border border-muted-foreground" />
      <View class="absolute h-1.5 w-0.5 rotate-45 rounded-full bg-muted-foreground translate-x-1 translate-y-1" />
    </View>
  );
}

export function TerminalGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-3.5 w-4 items-center justify-center rounded-sm border border-muted-foreground ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-0.5 w-1.5 self-start ml-0.5 mt-1 bg-muted-foreground" />
    </View>
  );
}

export function GitBranchGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute left-0 top-0 h-3.5 w-0.5 rounded-full bg-muted-foreground" />
      <View class="absolute left-0.5 top-1 h-1.5 w-0.5 rotate-45 rounded-full bg-muted-foreground" />
      <View class="absolute right-0 top-0 h-1.5 w-1.5 rounded-full bg-muted-foreground" />
      <View class="absolute left-0 bottom-0 h-1.5 w-1.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

/** 设置：齿轮（四向交叉齿条 + 齿轮主体 + 中心轴孔） */
export function SettingsGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-4 w-4 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute inset-0 items-center justify-center">
        <View class="h-4 w-1 rounded-sm bg-muted-foreground" />
      </View>
      <View class="absolute inset-0 items-center justify-center" style={{ rotate: 45 }}>
        <View class="h-4 w-1 rounded-sm bg-muted-foreground" />
      </View>
      <View class="absolute inset-0 items-center justify-center" style={{ rotate: 90 }}>
        <View class="h-4 w-1 rounded-sm bg-muted-foreground" />
      </View>
      <View class="absolute inset-0 items-center justify-center" style={{ rotate: 135 }}>
        <View class="h-4 w-1 rounded-sm bg-muted-foreground" />
      </View>
      <View class="absolute inset-0 items-center justify-center">
        <View class="h-2.5 w-2.5 rounded-full bg-muted-foreground" />
      </View>
      <View class="absolute inset-0 items-center justify-center">
        <View class="h-1 w-1 rounded-full bg-card" />
      </View>
    </View>
  );
}

export function DiffGlyph(props: { class?: string }) {
  return (
    <View class={`h-3.5 w-3.5 flex-col justify-center gap-1 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="h-0.5 w-2 rounded-full bg-muted-foreground" />
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function OutlineGlyph(props: { class?: string }) {
  return (
    <View class={`h-3.5 w-3.5 flex-col justify-center gap-1 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="ml-1 h-0.5 w-2 rounded-full bg-muted-foreground" />
      <View class="ml-1 h-0.5 w-2.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function DefinitionGlyph(props: { class?: string }) {
  return (
    <View class={`relative h-3.5 w-3.5 ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="absolute left-0 top-1.5 h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute right-0 top-1 h-1 w-1 rotate-45 border-t-2 border-r-2 border-muted-foreground" />
    </View>
  );
}

export function StopGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-2.5 w-2.5 rounded-sm border border-muted-foreground ${props.class ?? ""}`}
      accessibilityElementsHidden
    />
  );
}

/** 复制：两页叠放 */
export function CopyGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute left-0 bottom-0 h-2.5 w-2.5 rounded-sm border border-muted-foreground" />
      <View class="absolute right-0 top-0 h-2.5 w-2.5 rounded-sm border border-muted-foreground bg-card" />
    </View>
  );
}

/** 删除：垃圾桶 */
export function TrashGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute top-0 h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute top-0.5 h-0.5 w-1 rounded-sm bg-muted-foreground" />
      <View class="absolute bottom-0 h-2.5 w-2.5 rounded-b-sm border border-t-0 border-muted-foreground" />
    </View>
  );
}

/** 更多：竖排三点（溢出菜单）。 */
export function MoreGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-3.5 w-1 flex-col items-center justify-between ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-1 w-1 rounded-full bg-muted-foreground" />
      <View class="h-1 w-1 rounded-full bg-muted-foreground" />
      <View class="h-1 w-1 rounded-full bg-muted-foreground" />
    </View>
  );
}

/** 帮助：圆环 + 问号（短竖杆 + 底部点）。 */
export function HelpGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-3.5 w-3.5 rounded-full border border-muted-foreground" />
      <View class="absolute h-1.5 w-0.5 -translate-y-0.5 rounded-full bg-muted-foreground" />
      <View class="absolute bottom-0.5 h-0.5 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

/** 键盘：圆角矩形 + 两排键点。 */
export function KeyboardGlyph(props: { class?: string }) {
  return (
    <View
      class={
        `h-3 w-4 items-center justify-center gap-0.5 rounded-sm border ` +
        `border-muted-foreground ${props.class ?? ""}`
      }
      accessibilityElementsHidden
    >
      <View class="flex-row gap-0.5">
        <View class="h-0.5 w-0.5 rounded-full bg-muted-foreground" />
        <View class="h-0.5 w-0.5 rounded-full bg-muted-foreground" />
        <View class="h-0.5 w-0.5 rounded-full bg-muted-foreground" />
      </View>
      <View class="h-0.5 w-2 rounded-full bg-muted-foreground" />
    </View>
  );
}

/** 麦克风：胶囊头 + 支脚。 */
export function MicGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-2 w-1.5 rounded-full border border-muted-foreground" />
      <View class="absolute bottom-0.5 h-1 w-1 rounded-b-full border-b border-l border-r border-muted-foreground" />
      <View class="absolute bottom-0 h-1 w-0.5 bg-muted-foreground" />
    </View>
  );
}

/** 文件类型图标：按扩展名映射到一档语义色，仅作类别区分，不承载状态。 */
export function FileTypeIcon(props: { name: string; class?: string }) {
  const category = () => {
    const ext = (props.name.split(".").pop() ?? "").toLowerCase();
    if (["rs", "ts", "tsx", "js", "jsx", "go", "py", "java", "c", "cpp", "h"].includes(ext)) return "info";
    if (["json", "yaml", "yml", "toml", "xml", "csv"].includes(ext)) return "warning";
    if (["md", "markdown", "txt"].includes(ext)) return "success";
    if (["png", "jpg", "jpeg", "gif", "svg", "webp"].includes(ext)) return "danger";
    return "muted";
  };
  const dot =
    category() === "info"
      ? "bg-info"
      : category() === "warning"
        ? "bg-warning"
        : category() === "success"
          ? "bg-success"
          : category() === "danger"
            ? "bg-destructive"
            : "bg-muted-foreground";
  return (
    <View class={`relative h-3.5 w-3 items-center justify-center ${props.class ?? ""}`} accessibilityElementsHidden>
      <View class="h-3.5 w-3 rounded-sm border border-muted-foreground" />
      <View class={`absolute -right-0.5 -bottom-0.5 h-1.5 w-1.5 rounded-full ${dot}`} />
    </View>
  );
}
