import { Text, View, windowSize } from "nsh";
import { formatNumber } from "../format";
import type { MonitorStore } from "../store";
import type { SystemSection } from "../types";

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
  const width = () => windowSize().width;
  const columns = () => (width() <= 760 ? 2 : width() <= 1024 ? 3 : 2);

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
    <View
      testID="monitor-system-list"
      class="gap-[18px] rounded-(--radius-card) bg-muted p-5"
    >
      <Each of={store.systems()} key={(section) => section.id}>
        {(section) => (
          <View class="gap-[18px]" testID={`monitor-system-${section().id}`}>
            <Text class="text-[22px] font-semibold leading-[29px] text-foreground">
              {titleOf(section())}
            </Text>
            <View
              style={{
                display: "grid",
                gridTemplateColumns: `repeat(${columns()}, minmax(0, 1fr))`,
                gap: 16,
              }}
            >
              <Each of={entriesOf(section())} key={(entry) => entry.key}>
                {(entry) => (
                  <View class="min-w-0 flex-col">
                    <Text
                      class={`text-[24px] font-semibold leading-[28px] tabular-nums ${
                        entry().warning ? "text-warning-ink" : "text-foreground"
                      }`}
                    >
                      {entry().value}
                    </Text>
                    <Text class="mt-1.5 text-sm leading-5 text-(--text-secondary)">
                      {entry().label}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
