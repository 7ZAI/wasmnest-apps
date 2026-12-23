import type { JSX } from "nsh"
import { Scroll, Text, View } from "nsh"
import { Dialog } from "nsh/base"
import { Button } from "./button"
import type { ButtonSize, ButtonVariant } from "./button"

export const modalCoreDefaults = {
  backdropClass: "bg-foreground/30",
  panelClass: "w-full max-w-md gap-0 rounded-(--radius) border border-border bg-card shadow-lg",
  headerClass: "flex-row items-center justify-between border-b border-border p-4",
  titleClass: "text-base font-semibold text-foreground",
  contentClass: "p-4",
  footerClass: "flex-row justify-end gap-2 border-t border-border p-4",
};

export function ModalCore(props: {
  title: string;
  onClose: () => void;
  children?: JSX.Element;
  testID: string;
  class?: string;
  footer?: JSX.Element;
  closeButton?: JSX.Element;
  open?: boolean;
  backdropClass?: string;
  panelClass?: string;
  headerClass?: string;
  titleClass?: string;
  contentClass?: string;
  footerClass?: string;
  scrollMaxHeight?: number;
}) {
  return (
    <Dialog
      open={props.open ?? true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      accessibilityLabel={props.title}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass={props.backdropClass ?? modalCoreDefaults.backdropClass}
      class={`${props.panelClass ?? modalCoreDefaults.panelClass} ${props.class ?? ""}`}
    >
      <View class="gap-0">
        <View class={props.headerClass ?? modalCoreDefaults.headerClass}>
          <Text role="header" class={props.titleClass ?? modalCoreDefaults.titleClass}>
            {props.title}
          </Text>
          {props.closeButton ?? null}
        </View>
        <Scroll style={{ maxHeight: props.scrollMaxHeight ?? 460 }}>
          <View class={props.contentClass ?? modalCoreDefaults.contentClass}>{props.children}</View>
        </Scroll>
        {props.footer ? (
          <View class={props.footerClass ?? modalCoreDefaults.footerClass}>{props.footer}</View>
        ) : null}
      </View>
    </Dialog>
  );
}

export const confirmDialogDefaults = {
  backdropClass: "bg-foreground/30",
  panelClass: "w-full max-w-sm gap-3 rounded-(--radius) border border-border bg-card p-5 shadow-lg",
  contentClass: "gap-3",
  titleClass: "text-base font-semibold text-foreground",
  bodyClass: "text-sm text-muted-foreground",
  actionsClass: "flex-row justify-end gap-2",
  cancelVariant: "secondary" as ButtonVariant,
  confirmVariant: "danger" as ButtonVariant,
  buttonSize: "sm" as ButtonSize,
};

export function ConfirmDialogCore(props: {
  open?: boolean;
  onClose: () => void;
  title: string;
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  testID: string;
  dialogTestID?: string;
  cancelTestID?: string;
  confirmTestID?: string;
  backdropClass?: string;
  panelClass?: string;
  contentClass?: string;
  headerClass?: string;
  titleClass?: string;
  bodyClass?: string;
  actionsClass?: string;
  cancelVariant?: ButtonVariant;
  confirmVariant?: ButtonVariant;
  buttonSize?: ButtonSize;
  cancelButton?: JSX.Element;
  confirmButton?: JSX.Element;
}) {
  const title = (
    <Text role="header" class={props.titleClass ?? confirmDialogDefaults.titleClass}>
      {props.title}
    </Text>
  );
  const body = <Text class={props.bodyClass ?? confirmDialogDefaults.bodyClass}>{props.body}</Text>;
  const heading = props.headerClass ? (
    <View class={props.headerClass}>
      {title}
      {body}
    </View>
  ) : null;
  const size = props.buttonSize ?? confirmDialogDefaults.buttonSize;
  return (
    <Dialog
      open={props.open ?? true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      role="alertdialog"
      accessibilityLabel={props.title}
      accessibilityDescription={props.body}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass={props.backdropClass ?? confirmDialogDefaults.backdropClass}
      class={props.panelClass ?? confirmDialogDefaults.panelClass}
    >
      <View
        testID={props.dialogTestID ?? `${props.testID}-dialog`}
        class={props.contentClass ?? confirmDialogDefaults.contentClass}
      >
        {heading ?? title}
        {heading ? null : body}
        <View class={props.actionsClass ?? confirmDialogDefaults.actionsClass}>
          {props.cancelButton ?? (
            <Button
              size={size}
              variant={props.cancelVariant ?? confirmDialogDefaults.cancelVariant}
              testID={props.cancelTestID ?? `${props.testID}-cancel`}
              onPress={props.onClose}
            >
              {props.cancelLabel}
            </Button>
          )}
          {props.confirmButton ?? (
            <Button
              size={size}
              variant={props.confirmVariant ?? confirmDialogDefaults.confirmVariant}
              testID={props.confirmTestID ?? `${props.testID}-ok`}
              disabled={props.busy}
              onPress={props.onConfirm}
            >
              {props.confirmLabel}
            </Button>
          )}
        </View>
      </View>
    </Dialog>
  );
}
