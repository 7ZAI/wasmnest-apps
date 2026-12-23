import { ConfirmDialogCore } from "../../../../shared/ui/overlay"
import { Button } from "./button"

/** Confirmation dialog built on the native Dialog layer (focus trap, Escape, backdrop). */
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
      panelClass="w-full max-w-[420px] gap-4 rounded-(--radius-card) border border-border bg-card p-[22px] shadow-lg"
      contentClass="gap-4"
      headerClass="gap-2.5"
      bodyClass="text-xs leading-5 text-(--text-secondary)"
      actionsClass="flex-row flex-wrap justify-end gap-2.5"
      confirmButton={
        <Button
          variant="danger-solid"
          size="sm"
          testID={props.confirmTestID}
          disabled={props.busy}
          onPress={props.onConfirm}
        >
          {props.confirmLabel}
        </Button>
      }
    />
  );
}
