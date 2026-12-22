/**
 * BedCode 自有 UI 层：只组合 `nsh/base` 语义组件，展示只用语义 token。
 *
 * 与 ai-chatbox / news 的 `shared/ui/` 同构（各 app 自持，不建跨应用 UI 框架）；
 * 本目录按 bedcode 需要补了工作台常用的 Tabs / ListRow / StatusDot / ProgressBar。
 */

export { Button, IconButton } from "./button"
export type { ButtonVariant, ButtonSize } from "./button"
export {
  PlusGlyph,
  MinusGlyph,
  CloseGlyph,
  ChevronGlyph,
  BackGlyph,
  RefreshGlyph,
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
