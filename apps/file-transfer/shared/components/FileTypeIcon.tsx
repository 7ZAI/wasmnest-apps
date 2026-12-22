/** Remote file type icon drawn with geometric Views (no SVG / no emoji). */
import { token, View } from "nsh";
import type { JSX } from "nsh";

interface TypeSpec {
  kind: string;
  tone: string;
}

const TYPE_GROUPS: Array<[string, string, string[]]> = [
  ["audio", "warning", ["mp3", "wav", "flac", "m4a", "aac", "ogg", "wma", "ape", "aiff"]],
  ["video", "success", ["mp4", "mkv", "avi", "mov", "wmv", "flv", "webm", "m4v", "mpg", "mpeg", "ts", "rmvb", "3gp"]],
  [
    "image",
    "info",
    ["jpg", "jpeg", "png", "gif", "webp", "bmp", "svg", "ico", "heic", "heif", "tif", "tiff", "raw"],
  ],
  ["pdf", "danger-ink", ["pdf"]],
  ["doc", "muted-foreground", ["doc", "docx", "txt", "md", "rtf", "odt"]],
  ["sheet", "muted-foreground", ["xls", "xlsx", "csv", "ods"]],
  ["slide", "muted-foreground", ["ppt", "pptx", "odp"]],
  ["archive", "warning", ["zip", "rar", "7z", "tar", "gz", "bz2", "xz"]],
  [
    "code",
    "muted-foreground",
    [
      "js", "ts", "jsx", "tsx", "json", "html", "css", "py", "rs", "go", "java", "c", "cpp", "h", "vue", "sh",
      "bash", "yml", "yaml", "toml", "sql", "php", "rb", "kt", "swift",
    ],
  ],
  ["app", "muted-foreground", ["exe", "apk", "msi", "dmg", "deb", "rpm", "appimage"]],
  ["disc", "muted-foreground", ["iso", "img"]],
];

const EXT_MAP = new Map<string, TypeSpec>();
for (const [kind, tone, exts] of TYPE_GROUPS) {
  for (const ext of exts) EXT_MAP.set(ext, { kind, tone });
}

function specFor(name: string, isDir: boolean): TypeSpec {
  if (isDir) return { kind: "folder", tone: "info" };
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MAP.get(ext) ?? { kind: "file", tone: "muted-foreground" };
}

function ink(tone: string): string {
  return token(tone as "muted-foreground");
}

function Line(props: { left: number; top: number; width: number; height: number; rotate?: number; tone: string }) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.width,
        height: props.height,
        borderRadius: props.height / 2,
        backgroundColor: ink(props.tone),
        rotate: props.rotate,
      }}
    />
  );
}

function Box(props: {
  left: number;
  top: number;
  width: number;
  height: number;
  radius?: number;
  borderWidth?: number;
  tone: string;
}) {
  return (
    <View
      style={{
        position: "absolute",
        left: props.left,
        top: props.top,
        width: props.width,
        height: props.height,
        borderRadius: props.radius ?? 1,
        borderWidth: props.borderWidth ?? 1.4,
        borderColor: ink(props.tone),
      }}
    />
  );
}

function PageBody(tone: string): JSX.Element {
  return (
    <Box left={3.5} top={1.5} width={11} height={15} radius={1.5} tone={tone} />
  );
}

function Inner(p: { tone: string; kind: string }): JSX.Element {
  const tone = p.tone;
  if (p.kind === "folder") {
    return (
      <View>
        <Box left={1.5} top={5} width={15} height={10} radius={2} tone={tone} />
        <Line left={1.5} top={5} width={6} height={2.4} tone={tone} />
      </View>
    );
  }
  if (p.kind === "audio") {
    return (
      <View>
        <Line left={11} top={4} width={1.5} height={9} tone={tone} />
        <View style={{ position: "absolute", left: 3.5, top: 10.5, width: 5, height: 5, borderRadius: 2.5, borderWidth: 1.4, borderColor: ink(tone) }} />
      </View>
    );
  }
  if (p.kind === "video") {
    return (
      <View>
        <Box left={2} top={5} width={10} height={8} radius={2} tone={tone} />
        <Line left={13.5} top={7} width={3} height={1.5} rotate={-30} tone={tone} />
        <Line left={13.5} top={10} width={3} height={1.5} rotate={30} tone={tone} />
      </View>
    );
  }
  if (p.kind === "image") {
    return (
      <View>
        <Box left={2.5} top={4.5} width={13} height={10} radius={2} tone={tone} />
        <View style={{ position: "absolute", left: 5.5, top: 7, width: 2, height: 2, borderRadius: 1, backgroundColor: ink(tone) }} />
        <Line left={5} top={11.5} width={8} height={1.4} rotate={-25} tone={tone} />
      </View>
    );
  }
  if (p.kind === "sheet") {
    return (
      <View>
        {PageBody(tone)}
        <Line left={6} top={6} width={6} height={1.2} tone={tone} />
        <Line left={6} top={9} width={6} height={1.2} tone={tone} />
        <Line left={6} top={12} width={6} height={1.2} tone={tone} />
        <Line left={9} top={4.5} width={1.2} height={9} tone={tone} />
      </View>
    );
  }
  if (p.kind === "slide") {
    return (
      <View>
        {PageBody(tone)}
        <Line left={6} top={9} width={1.6} height={4} tone={tone} />
        <Line left={8.6} top={6.5} width={1.6} height={6.5} tone={tone} />
        <Line left={11.2} top={10.5} width={1.6} height={2.5} tone={tone} />
      </View>
    );
  }
  if (p.kind === "archive") {
    return (
      <View>
        <Box left={2.5} top={4.5} width={13} height={10} radius={2} tone={tone} />
        <Line left={8.25} top={4.5} width={1.5} height={4} tone={tone} />
      </View>
    );
  }
  if (p.kind === "code") {
    return (
      <View>
        <Line left={4} top={6} width={5} height={1.5} rotate={-40} tone={tone} />
        <Line left={4} top={11} width={5} height={1.5} rotate={40} tone={tone} />
        <Line left={10} top={6} width={5} height={1.5} rotate={40} tone={tone} />
        <Line left={10} top={11} width={5} height={1.5} rotate={-40} tone={tone} />
      </View>
    );
  }
  if (p.kind === "app") {
    return (
      <View>
        <Box left={2.5} top={2.5} width={13} height={13} radius={3.5} tone={tone} />
        <Line left={7.5} top={6.5} width={4} height={1.5} rotate={45} tone={tone} />
        <Line left={7.5} top={11.5} width={4} height={1.5} rotate={-45} tone={tone} />
      </View>
    );
  }
  if (p.kind === "disc") {
    return (
      <View>
        <View style={{ position: "absolute", left: 2, top: 2, width: 14, height: 14, borderRadius: 7, borderWidth: 1.4, borderColor: ink(tone) }} />
        <View style={{ position: "absolute", left: 7, top: 7, width: 4, height: 4, borderRadius: 2, borderWidth: 1.4, borderColor: ink(tone) }} />
      </View>
    );
  }
  // doc / pdf / file：页面 + 文字线
  return (
    <View>
      {PageBody(tone)}
      <Line left={6} top={7} width={6} height={1.2} tone={tone} />
      <Line left={6} top={10} width={6} height={1.2} tone={tone} />
      {p.kind === "doc" ? <Line left={6} top={13} width={4} height={1.2} tone={tone} /> : null}
    </View>
  );
}

export function FileTypeIcon(props: { name: string; isDir: boolean; testID?: string }) {
  const spec = specFor(props.name, props.isDir);
  return (
    <View
      testID={props.testID}
      class="relative shrink-0"
      style={{ width: 18, height: 18 }}
      accessibilityElementsHidden
    >
      <Inner kind={spec.kind} tone={spec.tone} />
    </View>
  );
}