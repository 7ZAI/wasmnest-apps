import type { JSX } from "nsh";
import { TextView } from "nsh/base";
import type { TextViewProps } from "nsh/base";

/** 原生 Markdown 视图（TextView）：流式增量渲染与代码块动作由 NSH 承载。 */
export function MarkdownText(props: {
  testID?: string;
  markdown: string;
  selectable?: boolean;
  options?: TextViewProps["options"];
  styles?: TextViewProps["styles"];
  codeBlockActions?: TextViewProps["codeBlockActions"];
  streamingCaret?: JSX.Element;
  class?: string;
}) {
  return (
    <TextView
      testID={props.testID}
      markdown={props.markdown}
      selectable={props.selectable}
      options={props.options}
      styles={props.styles}
      codeBlockActions={props.codeBlockActions}
      streamingCaret={props.streamingCaret}
      class={props.class}
    />
  );
}
