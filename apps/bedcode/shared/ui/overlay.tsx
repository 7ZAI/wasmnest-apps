import type { JSX } from "nsh"
import { Scroll, Text, View } from "nsh"
import { Sheet } from "nsh/base"
import {
  ConfirmDialogCore,
  ModalCore,
  confirmDialogDefaults,
  modalCoreDefaults,
} from "../../../../shared/ui/overlay"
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
      panelClass={`m-auto ${modalCoreDefaults.panelClass}`}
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
  return <ConfirmDialogCore {...props} panelClass={`m-auto ${confirmDialogDefaults.panelClass}`} />;
}
