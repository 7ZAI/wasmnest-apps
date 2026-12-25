/**
 * BedCode 自有 UI 层：只组合 `nsh/base` 语义组件，展示只用语义 token。
 *
 * Button / Card / Hint / Tag / Notice 等基础组件复用仓级 `shared/ui/`，外观仍由本端 theme.json 决定；
 * 本目录保留 bedcode 专属的 glyph / form / editor / terminal 与工作台扩展。
 */

export { Button, IconButton, SwatchButton } from "./button"
export type { ButtonVariant, ButtonSize } from "./button"
export {
  PlusGlyph,
  MinusGlyph,
  CloseGlyph,
  ChevronGlyph,
  BackGlyph,
  RefreshGlyph,
  SidebarGlyph,
  FolderGlyph,
  FileGlyph,
  FileTypeIcon,
  SearchGlyph,
  TerminalGlyph,
  GitBranchGlyph,
  SettingsGlyph,
  DiffGlyph,
  OutlineGlyph,
  DefinitionGlyph,
  StopGlyph,
  CopyGlyph,
  TrashGlyph,
  MoreGlyph,
  HelpGlyph,
  KeyboardGlyph,
  MicGlyph,
} from "./glyph"
export { FieldLabel, TextField, SelectField, NumberField, SliderField, Segmented, Switch, Tabs } from "./form"
export { CodeEditor } from "./editor"
export type { EditorRef } from "./editor"
export { MarkdownText } from "./markdown"
export { Modal, ConfirmDialog, BottomSheet } from "./overlay"
export { Card, SectionHeader, Hint, Tag, Notice, EmptyState, StatusDot, ProgressBar } from "./surface"
export { TerminalView } from "./terminal"
export type { TerminalRef } from "./terminal"
