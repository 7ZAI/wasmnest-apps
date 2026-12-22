import type { Accessor } from "nsh";
import { computed, Text, View } from "nsh";
import { alertMessage, resolvedMessage } from "../alerts";
import { formatNumber } from "../format";
import type { MonitorStore } from "../store";
import type { Alert, ResolvedAlert } from "../types";
import { Button, Disclosure, NumberField, Section, SectionHeader, Switch } from "../ui";

const MIB = 1024 * 1024;

function ActiveAlertRow(props: { store: MonitorStore; alert: Accessor<Alert> }) {
  const store = props.store;
  const t = store.t;
  const alert = () => props.alert();
  const nameOf = (id: string) => store.rows().find((row) => row.id === id)?.name ?? id;
  const text = computed(() => alertMessage(alert(), { t, nameOf }));
  const ageText = () =>
    t("monitor.alerts.age", {
      seconds: formatNumber(Math.max(0, Date.now() - alert().since) / 1000),
    });
  const critical = () => alert().level === "critical";

  return (
    <View
      testID={`monitor-alert-${alert().id}`}
      style={{
        display: "grid",
        gridTemplateColumns: "76px minmax(0, 1fr)",
        gap: 16,
      }}
      class={`rounded-(--radius-card) bg-card py-3.5 pr-[18px] pl-[18px] ${
        critical() ? "border-l-[3px] border-danger-ink" : "border-l-[3px] border-warning-ink"
      }`}
    >
      <View class="flex-row items-center gap-1.5 self-start">
        <View
          class={`h-2 w-2 shrink-0 rounded-full ${
            critical() ? "bg-danger-ink" : "bg-warning-ink"
          }`}
          accessibilityElementsHidden
        />
        <Text
          class={`text-xs tracking-[0.04em] ${
            critical() ? "text-danger-ink" : "text-(--text-secondary)"
          }`}
        >
          {t(`monitor.alerts.level.${alert().level}`)}
        </Text>
      </View>
      <View class="min-w-0 flex-col">
        <Text class="text-[15px] font-semibold leading-[20px] text-foreground">
          {text().title}
        </Text>
        <Text class="mt-[3px] text-sm leading-[20px] text-(--text-secondary)">
          {text().body}
        </Text>
        <View class="mt-1.5 flex-row flex-wrap gap-x-3.5 gap-y-1">
          <If when={!!alert().target}>
            <Text
              class="text-xs tabular-nums text-muted-foreground"
              style={{ numberOfLines: 1 }}
            >
              {alert().target ?? ""}
            </Text>
          </If>
          <Text class="text-xs tabular-nums text-muted-foreground">{ageText()}</Text>
        </View>
      </View>
    </View>
  );
}

function ResolvedAlertRow(props: { store: MonitorStore; alert: Accessor<ResolvedAlert> }) {
  const store = props.store;
  const t = store.t;
  const alert = () => props.alert();
  const nameOf = (id: string) => store.rows().find((row) => row.id === id)?.name ?? id;
  const text = computed(() => resolvedMessage(alert(), { t, nameOf }, alert().resolvedAt));
  return (
    <View class="flex-row items-baseline gap-2.5">
      <Text class="shrink-0 text-xs tracking-[0.04em] text-success-ink">
        {t("monitor.alerts.level.resolved")}
      </Text>
      <Text class="min-w-0 flex-1 text-[13px] leading-[19px] text-(--text-secondary)">
        {text().body}
      </Text>
    </View>
  );
}

export function AlertsSection(props: { store: MonitorStore }) {
  const store = props.store;
  const t = store.t;
  const settings = () => store.alertSettings();

  const mibOf = (bytes: number) => Math.round(bytes / MIB);
  const percentOf = (ratio: number) => Math.round(ratio * 100);

  const settingsContent = (
    <View class="gap-3 pb-[18px]">
      <View
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 10,
        }}
      >
        <Switch
          testID="monitor-alert-enabled"
          checked={settings().enabled}
          onChange={(checked) => {
            void store.updateAlertSettings({ enabled: checked });
          }}
        >
          {t("monitor.alerts.enabled")}
        </Switch>
        <Switch
          testID="monitor-alert-notify"
          checked={settings().notify}
          onChange={(checked) => {
            void store.updateAlertSettings({ notify: checked });
          }}
        >
          {t("monitor.alerts.notify")}
        </Switch>
      </View>
      <Text class="text-[13px] leading-[19px] text-(--text-secondary)">
        {t("monitor.alerts.notifyHint")}
      </Text>

      <View
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 12,
        }}
      >
        <NumberField
          testID="monitor-alert-platform-warn"
          label={t("monitor.alerts.platformMemoryWarn")}
          value={mibOf(settings().platformMemoryWarnBytes)}
          min={0}
          step={16}
          onChange={(value) => {
            void store.updateAlertSettings({ platformMemoryWarnBytes: (value ?? 0) * MIB });
          }}
        />
        <NumberField
          testID="monitor-alert-platform-critical"
          label={t("monitor.alerts.platformMemoryCritical")}
          value={mibOf(settings().platformMemoryCriticalBytes)}
          min={0}
          step={16}
          onChange={(value) => {
            void store.updateAlertSettings({ platformMemoryCriticalBytes: (value ?? 0) * MIB });
          }}
        />
      </View>
      <Text class="text-[13px] leading-[19px] text-muted-foreground">
        {t("monitor.alerts.bytesHint")}
      </Text>

      <View
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 12,
        }}
      >
        <NumberField
          testID="monitor-alert-plugin-warn"
          label={t("monitor.alerts.pluginMemoryWarn")}
          value={percentOf(settings().pluginMemoryWarn)}
          min={5}
          max={99}
          step={1}
          onChange={(value) => {
            void store.updateAlertSettings({ pluginMemoryWarn: (value ?? 0) / 100 });
          }}
        />
        <NumberField
          testID="monitor-alert-compute-warn"
          label={t("monitor.alerts.computeWarn")}
          value={settings().computeWarnFuelPerSecond}
          min={0}
          step={1000}
          onChange={(value) => {
            void store.updateAlertSettings({ computeWarnFuelPerSecond: value ?? 0 });
          }}
        />
      </View>
      <Text class="text-[13px] leading-[19px] text-muted-foreground">
        {t("monitor.alerts.computeHint")}
      </Text>

      <If when={!!store.alertSettingsWarning()}>
        <Text class="text-[13px] leading-[19px] text-warning-ink" testID="monitor-alerts-settings-warning">
          {t("monitor.alerts.settingsWarning")} {store.alertSettingsWarning()}
        </Text>
      </If>
      <View class="flex-row">
        <Button
          variant="secondary"
          size="sm"
          testID="monitor-alert-reset"
          onPress={() => {
            void store.resetAlertSettings();
          }}
        >
          {t("monitor.alerts.reset")}
        </Button>
      </View>
    </View>
  );

  return (
    <Section testID="monitor-alerts">
      <SectionHeader title={t("monitor.alerts.title")} />
      <View class="gap-3.5">
        <If when={store.activeAlerts().length > 0}>
          <View class="gap-2" testID="monitor-alert-list">
            <Each of={store.activeAlerts()} key={(alert) => alert.id}>
              {(alert) => <ActiveAlertRow store={store} alert={alert} />}
            </Each>
          </View>
        </If>
        <If when={store.activeAlerts().length === 0}>
          <Text
            class="rounded-(--radius-card) bg-card px-[18px] py-4 text-sm leading-[21px] text-(--text-secondary)"
            testID="monitor-alerts-empty"
          >
            {settings().enabled ? t("monitor.alerts.empty") : t("monitor.alerts.disabled")}
          </Text>
        </If>

        <If when={!!store.notifyWarning()}>
          <Text
            class="rounded-(--radius-card) bg-card px-3.5 py-2.5 text-[13px] leading-[19px] text-warning-ink"
            testID="monitor-alerts-notify-warning"
          >
            {store.notifyWarning()}
          </Text>
        </If>

        <If when={store.resolvedAlerts().length > 0}>
          <View class="gap-2 py-1" testID="monitor-alerts-resolved">
            <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">
              {t("monitor.alerts.recentResolved")}
            </Text>
            <View class="gap-1.5">
              <Each of={store.resolvedAlerts()} key={(item) => `${item.id}-${item.resolvedAt}`}>
                {(item) => <ResolvedAlertRow store={store} alert={item} />}
              </Each>
            </View>
          </View>
        </If>

        <View class="rounded-(--radius-card) bg-card px-[18px]">
          <Disclosure
            title={t("monitor.alerts.settings")}
            appearance="plain"
            testID="monitor-alerts-settings"
            triggerTestID="monitor-alerts-settings-summary"
            content={settingsContent}
          >
            {t("monitor.alerts.settings")}
          </Disclosure>
        </View>
      </View>
    </Section>
  );
}
