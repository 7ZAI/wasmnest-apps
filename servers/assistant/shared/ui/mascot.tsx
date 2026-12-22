import { View } from "nsh"

/** Nest 抽象形象：巢形外环 + 核心光点，状态用语义色与描边区分 */
export function Mascot(props: { state?: string; size?: number; testID?: string }) {
  const tone = () => {
    switch (props.state) {
      case "error":
        return "border-destructive bg-danger-light";
      case "tooling":
        return "border-warning bg-warning-light";
      case "streaming":
        return "border-info bg-info-light";
      case "thinking":
        return "border-border-strong bg-muted";
      default:
        return "border-border-strong bg-card";
    }
  };
  const core = () => {
    switch (props.state) {
      case "error":
        return "bg-destructive";
      case "tooling":
        return "bg-warning";
      case "streaming":
        return "bg-info";
      case "thinking":
        return "bg-muted-foreground";
      default:
        return "bg-primary";
    }
  };
  const big = (props.size ?? 40) >= 60;
  return (
    <View
      testID={props.testID ?? "nest-mascot"}
      accessibilityLabel="Nest"
      class={`items-center justify-center rounded-full border-2 transition-colors duration-200 ease-out motion-reduce:transition-none ${
        big ? "h-16 w-16" : "h-10 w-10"
      } ${tone()}`}
    >
      <View
        class={`rounded-full transition-colors duration-200 ease-out motion-reduce:transition-none ${
          big ? "h-5 w-5" : "h-3 w-3"
        } ${core()}`}
      />
    </View>
  );
}
