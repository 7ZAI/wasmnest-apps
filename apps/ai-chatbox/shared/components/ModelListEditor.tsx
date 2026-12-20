/**
 * 模型列表编辑：逐项移除 + 输入模型 ID 回车 / 添加。
 */
import { signal, Text, View } from "nsh";
import { Button, CloseGlyph, Hint, IconButton, TextField } from "../ui";

export function ModelListEditor(props: {
  models: () => string[];
  onChange: (next: string[]) => void;
  t: (key: string) => string;
  touch?: boolean;
}) {
  const draft = signal("");
  const addModel = () => {
    const id = draft().trim();
    if (!id || props.models().includes(id)) return;
    props.onChange([...props.models(), id]);
    draft.set("");
  };
  const removeModel = (index: number) => {
    props.onChange(props.models().filter((_, i) => i !== index));
  };
  return (
    <View testID="provider-form-models" class="gap-2">
      <If when={props.models().length > 0}>
        <View class="gap-1">
          <Each of={props.models()} key="index">
            {(item, index) => (
              <View
                testID="provider-form-model"
                class="flex-row items-center gap-2 rounded-(--radius) border border-input bg-background px-3 py-1.5"
              >
                <Text class="flex-1 font-mono text-sm text-foreground">{item()}</Text>
                <IconButton
                  size={props.touch ? "md" : "sm"}
                  testID={`provider-form-model-remove-${index()}`}
                  accessibilityLabel={`${props.t("removeModel")}: ${item()}`}
                  onPress={() => removeModel(index())}
                >
                  <CloseGlyph />
                </IconButton>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={props.models().length === 0}>
        <Hint testID="provider-form-models-empty">{props.t("noModels")}</Hint>
      </If>
      <View class="flex-row items-start gap-2">
        <TextField
          class="flex-1"
          value={draft()}
          placeholder={props.t("modelId")}
          testID="provider-form-model-input"
          accessibilityLabel={props.t("modelId")}
          onChange={(value) => draft.set(value)}
          onSubmit={addModel}
        />
        <Button
          size={props.touch ? "md" : "sm"}
          variant="secondary"
          testID="provider-form-model-add"
          disabled={!draft().trim()}
          onPress={addModel}
        >
          {props.t("addModel")}
        </Button>
      </View>
    </View>
  );
}
