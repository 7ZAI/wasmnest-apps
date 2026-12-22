import { Editor as BaseEditor } from "nsh/base";
import type { EditorProps, EditorRef } from "nsh/base";

export type { EditorRef };

/** 代码 / 文本编辑器（Editor）：只读代码预览与 Markdown 编辑统一从这里接入。 */
export function CodeEditor(props: {
  editorRef?: EditorProps["ref"];
  value: string;
  language?: string;
  readOnly?: boolean;
  lineNumbers?: boolean;
  softWrap?: boolean;
  tabSize?: number | null;
  fontFamily?: string | null;
  fontSize?: number;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
  onChange?: EditorProps["onChange"];
  onSelectionChange?: EditorProps["onSelectionChange"];
  onScroll?: EditorProps["onScroll"];
  onBlur?: () => void;
}) {
  return (
    <BaseEditor
      ref={props.editorRef}
      value={props.value}
      language={props.language}
      readOnly={props.readOnly}
      lineNumbers={props.lineNumbers}
      softWrap={props.softWrap}
      tabSize={props.tabSize}
      fontFamily={props.fontFamily}
      fontSize={props.fontSize}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      class={props.class}
      onChange={props.onChange}
      onSelectionChange={props.onSelectionChange}
      onScroll={props.onScroll}
      onBlur={props.onBlur}
    />
  );
}
