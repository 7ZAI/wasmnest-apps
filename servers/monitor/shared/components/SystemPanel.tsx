import { Text, View } from "nsh";
import { formatNumber } from "../format";
import type { MonitorStore } from "../store";
import type { SystemSection } from "../types";
import { Card } from "../ui";

const TASK_KEYS = [
  "jobsSubmittedTotal",
  "jobsActive",
  "jobsRejectedTotal",
  "unitsCompletedTotal",
  "concurrentUnitsPeak",
  "eventsDroppedTotal",
  "poolThreads",
] as const;

export function SystemPanel(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;

  const titleOf = (section: SystemSection) =>
    section.id === "task" ? t("monitor.task.title") : section.id;
  const entriesOf = (section: SystemSection) => {
    if (section.id === "task") {
      return TASK_KEYS.map((key) => {
        const value = section.data[key] as number | undefined;
        return {
          key,
          label: t(`monitor.task.${key}`),
          value: formatNumber(value),
          warning:
            (key === "jobsRejectedTotal" || key === "eventsDroppedTotal") &&
            typeof value === "number" &&
            value > 0,
        };
      });
    }
    return Object.entries(section.data).map(([key, value]) => ({
      key,
      label: key,
      value:
        typeof value === "number"
          ? formatNumber(value)
          : typeof value === "string"
            ? value
            : JSON.stringify(value),
      warning: false,
    }));
  };

  return (
    <Card testID="monitor-system-list" class="gap-3">
      <Each of={store.systems()} key={(section) => section.id}>
        {(section) => (
          <View class="gap-2" testID={`monitor-system-${section().id}`}>
            <Text class="text-sm font-medium text-foreground">{titleOf(section())}</Text>
            <View class="flex-row flex-wrap gap-3">
              <Each of={entriesOf(section())} key={(entry) => entry.key}>
                {(entry) => (
                  <View class="min-w-24 flex-1 gap-0.5">
                    <Text
                      class={`text-sm font-medium tabular-nums ${
                        entry().warning ? "text-warning-ink" : "text-foreground"
                      }`}
                    >
                      {entry().value}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{entry().label}</Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </Card>
  );
}
