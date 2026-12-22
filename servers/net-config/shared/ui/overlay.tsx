import { Text, View } from "nsh"
import { Dialog } from "nsh/base"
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
    <Dialog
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
      class="w-full max-w-[420px] gap-4 rounded-(--radius-card) border border-border bg-card p-[22px] shadow-lg"
    >
      <View testID={props.dialogTestID} class="gap-4">
        <View class="gap-2.5">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          <Text class="text-xs leading-5 text-(--text-secondary)">{props.body}</Text>
        </View>
        <View class="flex-row flex-wrap justify-end gap-2.5">
          <Button
            variant="secondary"
            size="sm"
            testID={props.cancelTestID}
            onPress={props.onClose}
          >
            {props.cancelLabel}
          </Button>
          <Button
            variant="danger-solid"
            size="sm"
            testID={props.confirmTestID}
            disabled={props.busy}
            onPress={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        </View>
      </View>
    </Dialog>
  );
}
