import type { Accessor } from "nsh";
import { computed, Text, View } from "nsh";
import { alertMessage, resolvedMessage } from "../alerts";
import { formatNumber } from "../format";
import type { MonitorStore } from "../store";
import type { Alert, ResolvedAlert } from "../types";
import { Button, Card, Disclosure, NumberField, Section, SectionHeader, Switch } from "../ui";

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
  const tone = () => (alert().level === "critical" ? "danger" : "warning");
  const flagClass = () => (alert().level === "critical" ? "bg-danger-light text-danger-ink" : "bg-warning-light text-warning-ink");

  return (
    <View
      testID={`monitor-alert-${alert().id}`}
      class="flex-row items-start gap-3 rounded-(--radius) border border-border bg-background p-3"
    >
      <View class={`shrink-0 rounded-full px-2 py-0.5 ${flagClass()}`}>
        <Text class="text-xs font-medium">
          {t(`monitor.alerts.level.${alert().level}`)}
        </Text>
      </View>
      <View class="min-w-0 flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground">{text().title}</Text>
        <Text class="text-xs text-muted-foreground">{text().body}</Text>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={!!alert().target}>
            <Text class="text-xs text-muted-foreground">{alert().target ?? ""}</Text>
          </If>
          <Text class="text-xs text-muted-foreground">{ageText()}</Text>
        </View>
      </View>
      <View class={`h-2 w-2 shrink-0 rounded-full ${tone() === "danger" ? "bg-destructive" : "bg-warning"}`} />
    </View>
  );
}

function ResolvedAlertRow(props: { store: MonitorStore; alert: Accessor<ResolvedAlert> }) {
  const store = props.store;
  const t = store.t;
  const alert = () => props.alert();
  const nameOf = (id: string) => store.rows().find((row) => row.id === id)?.name ?? id;
  const text = computed(() =>
    resolvedMessage(alert(), { t, nameOf }, alert().resolvedAt),
  );
  return (
    <View class="flex-row items-center gap-2">
      <Text class="rounded-full bg-success-light px-2 py-0.5 text-xs font-medium text-success-ink">
        {t("monitor.alerts.level.resolved")}
      </Text>
      <Text class="flex-1 text-xs text-muted-foreground">{text().body}</Text>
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
    <View class="gap-3">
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
      <Text class="text-xs text-muted-foreground">{t("monitor.alerts.notifyHint")}</Text>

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
      <Text class="text-xs text-muted-foreground">{t("monitor.alerts.bytesHint")}</Text>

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
      <Text class="text-xs text-muted-foreground">{t("monitor.alerts.computeHint")}</Text>

      <If when={!!store.alertSettingsWarning()}>
        <Text class="text-xs text-danger-ink" testID="monitor-alerts-settings-warning">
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
      <Card class="gap-3">
        <If when={store.activeAlerts().length > 0}>
          <View class="gap-2" testID="monitor-alert-list">
            <Each of={store.activeAlerts()} key={(alert) => alert.id}>
              {(alert) => <ActiveAlertRow store={store} alert={alert} />}
            </Each>
          </View>
        </If>
        <If when={store.activeAlerts().length === 0}>
          <Text class="text-sm text-muted-foreground" testID="monitor-alerts-empty">
            {settings().enabled ? t("monitor.alerts.empty") : t("monitor.alerts.disabled")}
          </Text>
        </If>

        <If when={!!store.notifyWarning()}>
          <Text class="text-xs text-warning-ink" testID="monitor-alerts-notify-warning">
            {store.notifyWarning()}
          </Text>
        </If>

        <If when={store.resolvedAlerts().length > 0}>
          <View class="gap-2" testID="monitor-alerts-resolved">
            <Text class="text-xs font-medium text-muted-foreground">
              {t("monitor.alerts.recentResolved")}
            </Text>
            <Each of={store.resolvedAlerts()} key={(item) => `${item.id}-${item.resolvedAt}`}>
              {(item) => <ResolvedAlertRow store={store} alert={item} />}
            </Each>
          </View>
        </If>

        <Disclosure
          title={t("monitor.alerts.settings")}
          testID="monitor-alerts-settings"
          triggerTestID="monitor-alerts-settings-summary"
          content={settingsContent}
        >
          {t("monitor.alerts.settings")}
        </Disclosure>
      </Card>
    </Section>
  );
}
