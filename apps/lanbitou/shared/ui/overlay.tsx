import type { JSX } from "nsh"
import { Dialog as BaseDialog } from "nsh/base"
import type { DialogProps } from "nsh/base"
import { ConfirmDialogCore } from "../../../../shared/ui/overlay"

/** 确认对话框（原生 Dialog：焦点陷阱、Escape、遮罩） */
export function ConfirmDialog(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  testID: string;
  dialogTestID: string;
  cancelTestID: string;
  confirmTestID: string;
}) {
  return (
    <ConfirmDialogCore
      {...props}
      panelClass="m-auto w-full max-w-sm gap-3 rounded-(--radius) border border-border bg-card p-5 shadow-lg"
    />
  );
}

/** 对话框（原生 Dialog：焦点陷阱、Escape、遮罩），页面统一从这里接入。 */
export function Dialog(props: {
  open?: boolean;
  onOpenChange?: DialogProps["onOpenChange"];
  accessibilityLabel?: string;
  testID?: string;
  backdropTestID?: string;
  backdropClass?: string;
  class?: string;
  children?: JSX.Element;
}) {
  return (
    <BaseDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      backdropTestID={props.backdropTestID}
      backdropClass={props.backdropClass}
      class={props.class}
    >
      {props.children}
    </BaseDialog>
  );
}
