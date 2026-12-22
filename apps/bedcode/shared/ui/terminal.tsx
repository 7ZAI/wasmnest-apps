import { Terminal as BaseTerminal } from "nsh/base";
import type { TerminalProps, TerminalRef } from "nsh/base";

export type { TerminalRef };

/** 终端视图（Terminal）：PTY 字节流由页面注入，视图只负责渲染与输入事件。 */
export function TerminalView(props: {
  terminalRef?: TerminalProps["ref"];
  fontSize?: number;
  fontFamily?: string | null;
  lineHeight?: number;
  cursorClass?: string | null;
  sendComposing?: boolean;
  scrollback?: number;
  accessibilityLabel?: string;
  onData?: TerminalProps["onData"];
  onResize?: TerminalProps["onResize"];
  onTitleChange?: TerminalProps["onTitleChange"];
  onBell?: () => void;
  class?: string;
}) {
  return (
    <BaseTerminal
      ref={props.terminalRef}
      fontSize={props.fontSize}
      fontFamily={props.fontFamily ?? null}
      lineHeight={props.lineHeight}
      cursorClass={props.cursorClass ?? null}
      sendComposing={props.sendComposing}
      scrollback={props.scrollback}
      accessibilityLabel={props.accessibilityLabel}
      onData={props.onData}
      onResize={props.onResize}
      onTitleChange={props.onTitleChange}
      onBell={props.onBell}
      class={props.class}
    />
  );
}
