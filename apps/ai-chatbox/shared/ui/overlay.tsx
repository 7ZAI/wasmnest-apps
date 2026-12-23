import type { JSX } from "nsh"
import { ConfirmDialogCore, ModalCore } from "../../../../shared/ui/overlay"
import { IconButton } from "./button"
import { CloseGlyph } from "./glyph"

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
        <IconButton
          size="sm"
          testID={`${props.testID}-close`}
          accessibilityLabel={props.title}
          onPress={props.onClose}
        >
          <CloseGlyph />
        </IconButton>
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
