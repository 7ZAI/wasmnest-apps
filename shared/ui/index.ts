/**
 * 仓级共享 UI 组件核心：结构与交互共用，颜色、圆角、字号一律走各 app 的 theme.json 语义 token。
 * 各 app / server 通过自己的 shared/ui 注入风格默认值或扩展专属组件。
 */

export { Button, IconButton, ButtonCore, buttonVariant, buttonSize, buttonBaseClass } from "./button";
export type { ButtonVariant, ButtonSize } from "./button";
export {
  Card,
  SectionHeader,
  Hint,
  Tag,
  Notice,
  EmptyState,
  StatusDot,
  ProgressBar,
  cardBaseClass,
  hintBaseClass,
  hintTone,
  tagBaseClass,
  tagLabelClass,
  tagTone,
  noticeBaseClass,
  noticeTone,
  emptyStateBaseClass,
} from "./surface";
export {
  FieldLabel,
  TextFieldCore,
  fieldLabelBaseClass,
  textFieldBoxBaseClass,
  textFieldInputBaseClass,
} from "./form";
export {
  ModalCore,
  ConfirmDialogCore,
  modalCoreDefaults,
  confirmDialogDefaults,
} from "./overlay";
export { MarkdownText } from "./markdown";
