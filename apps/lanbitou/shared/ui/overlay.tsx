import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Dialog as BaseDialog } from "nsh/base"
import type { DialogProps } from "nsh/base"
import { Button } from "./button"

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
    <BaseDialog
      open={props.open}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      role="alertdialog"
      accessibilityLabel={props.title}
      accessibilityDescription={props.body}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass="bg-foreground/30"
      class="m-auto w-full max-w-sm gap-3 rounded-(--radius) border border-border bg-card p-5 shadow-lg"
    >
      <View testID={props.dialogTestID} class="gap-3">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        <Text class="text-sm text-muted-foreground">{props.body}</Text>
        <View class="flex-row justify-end gap-2">
          <Button variant="secondary" size="sm" testID={props.cancelTestID} onPress={props.onClose}>
            {props.cancelLabel}
          </Button>
          <Button
            variant="danger"
            size="sm"
            testID={props.confirmTestID}
            disabled={props.busy}
            onPress={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        </View>
      </View>
    </BaseDialog>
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
