import type { JSX } from "nsh"
import { Scroll, Text, View } from "nsh"
import { Dialog, Sheet } from "nsh/base"
import { Button, IconButton } from "./button"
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
    <Dialog
      open={true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      accessibilityLabel={props.title}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass="bg-foreground/30"
      class={`w-full max-w-md gap-0 rounded-(--radius) border border-border bg-card shadow-lg ${
        props.class ?? ""
      }`}
    >
      <View class="gap-0">
        <View class="flex-row items-center justify-between border-b border-border p-4">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          <IconButton
            size="sm"
            testID={`${props.testID}-close`}
            accessibilityLabel={props.title}
            onPress={props.onClose}
          >
            <CloseGlyph />
          </IconButton>
        </View>
        <Scroll style={{ maxHeight: 460 }}>
          <View class="p-4">{props.children}</View>
        </Scroll>
        {props.footer ? (
          <View class="flex-row justify-end gap-2 border-t border-border p-4">{props.footer}</View>
        ) : null}
      </View>
    </Dialog>
  );
}

/** 移动端底部 sheet：系统 Sheet + 标题栏 + 可滚动内容 + 可选 footer。 */
export function BottomSheet(props: {
  title: string;
  onClose: () => void;
  children?: JSX.Element;
  testID: string;
  footer?: JSX.Element;
  grabber?: boolean;
  maxHeight?: number;
}) {
  return (
    <Sheet
      open={true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      accessibilityLabel={props.title}
      backdropClass="bg-foreground/30"
      popupClass="gap-0 rounded-t-(--radius) border border-border bg-card"
      grabber={props.grabber ?? true}
      grabberClass="my-2 h-1 w-10 self-center rounded-full bg-border"
      footer={props.footer}
    >
      <View testID={props.testID} class="gap-0">
        <View class="flex-row items-center justify-between border-b border-border px-4 pb-3 pt-1">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          <IconButton
            size="md"
            testID={`${props.testID}-close`}
            accessibilityLabel={props.title}
            onPress={props.onClose}
          >
            <CloseGlyph />
          </IconButton>
        </View>
        <Scroll style={{ maxHeight: props.maxHeight ?? 520 }}>
          <View class="p-4">{props.children}</View>
        </Scroll>
      </View>
    </Sheet>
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
  return (
    <Dialog
      open={true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      role="alertdialog"
      accessibilityLabel={props.title}
      accessibilityDescription={props.body}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass="bg-foreground/30"
      class="w-full max-w-sm gap-3 rounded-(--radius) border border-border bg-card p-5 shadow-lg"
    >
      <View testID={`${props.testID}-dialog`} class="gap-3">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        <Text class="text-sm text-muted-foreground">{props.body}</Text>
        <View class="flex-row justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            testID={`${props.testID}-cancel`}
            onPress={props.onClose}
          >
            {props.cancelLabel}
          </Button>
          <Button
            size="sm"
            variant="danger"
            testID={`${props.testID}-ok`}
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
