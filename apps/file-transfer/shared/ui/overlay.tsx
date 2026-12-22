import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button } from "./button"

export function Modal(props: {
  title: string;
  children?: JSX.Element;
  actions?: JSX.Element;
  onClose?: () => void;
  testID?: string;
  countdown?: string;
  widthClass?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="dialog"
      accessibilityLabel={props.title}
      class="absolute inset-0 z-50 items-center justify-center bg-foreground/40 p-4"
    >
      <View
        class={`w-full max-w-md gap-3 rounded-(--radius) border border-border bg-card p-4 shadow-lg ${
          props.widthClass ?? ""
        }`}
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          {props.countdown ? (
            <Text class="text-xs font-medium text-warning-ink">{props.countdown}</Text>
          ) : null}
        </View>
        {props.children ?? null}
        {props.actions ? <View class="flex-row flex-wrap justify-end gap-2">{props.actions}</View> : null}
      </View>
    </View>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}) {
  return (
    <Modal
      title={props.title}
      testID={props.testID ?? "ft-confirm-dialog"}
      actions={
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="secondary" testID="ft-confirm-cancel" onPress={props.onCancel}>
            {props.cancelLabel}
          </Button>
          <Button
            size="sm"
            variant={props.danger ? "danger" : "primary"}
            testID="ft-confirm-ok"
            onPress={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        </View>
      }
    >
      <Text class="text-sm leading-5 text-foreground">{props.message}</Text>
    </Modal>
  );
}
