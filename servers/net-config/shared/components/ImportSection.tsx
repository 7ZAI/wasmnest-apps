import { platform, signal, Text, View } from "nsh";
import type { NetConfigStore } from "../store";
import { Button, Card, Disclosure, ErrorNotice, StatusText, TextField } from "../ui";

export function ImportSection(props: { store: NetConfigStore }) {
  const store = props.store;
  const t = store.t;
  const text = signal("");
  const scanUnavailable = signal(false);

  async function submit(): Promise<void> {
    if (store.relayBusy()) return;
    const ok = await store.submitImport(text());
    if (ok) text.set("");
  }

  return (
    <Card testID="net-config-import">
      <Disclosure title={t("relay.import.title")} testID="net-config-import-toggle">
        <TextField
          value={text()}
          onChange={(value) => text.set(value)}
          placeholder={t("relay.import.placeholder")}
          multiline
          mono
          accessibilityLabel={t("relay.import.title")}
          testID="net-config-import-input"
        />

        <View class="flex-row flex-wrap items-center gap-2.5">
          <Button
            size="sm"
            testID="net-config-import-submit"
            disabled={store.relayBusy() || !text().trim()}
            busy={store.relayBusy()}
            onPress={() => void submit()}
          >
            {t("relay.import.submit")}
          </Button>
          <If when={!platform.desktop}>
            <Button
              size="sm"
              variant="secondary"
              testID="net-config-scan"
              onPress={() => scanUnavailable.set(true)}
            >
              {t("scan.open")}
            </Button>
          </If>
          <If when={store.importOk()}>
            <StatusText testID="net-config-import-ok">
              {t("relay.import.success")}
            </StatusText>
          </If>
        </View>

        <If when={scanUnavailable()}>
          <Text class="text-xs text-warning-ink" testID="net-config-scan-unavailable">
            {t("scan.unavailable")}
          </Text>
        </If>

        <If when={!!store.importError()}>
          <ErrorNotice
            testID="net-config-import-error"
            message={t(store.importError()?.key ?? "")}
            detail={store.importError()?.detail ?? null}
          />
        </If>
      </Disclosure>
    </Card>
  );
}
