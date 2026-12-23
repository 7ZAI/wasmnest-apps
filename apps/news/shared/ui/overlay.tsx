import type { JSX } from "nsh"
import { ConfirmDialogCore, ModalCore } from "../../../../shared/ui/overlay"
import { Button } from "./button"

/** 通用弹层：标题 + 可滚动内容 + 关闭。 */
export function Modal(props: {
  title: string;
  onClose: () => void;
  children?: JSX.Element;
  testID: string;
  class?: string;
  footer?: JSX.Element;
}) {
  return (
    <ModalCore
      {...props}
      closeButton={
        <Button size="sm" variant="ghost" testID={`${props.testID}-close`} onPress={props.onClose}>
          ×
        </Button>
      }
    />
  );
}

export function ConfirmDialog(props: {
  title: string;
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  testID: string;
}) {
  return <ConfirmDialogCore {...props} />;
}
