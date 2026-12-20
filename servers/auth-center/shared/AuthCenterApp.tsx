import { Scroll, Text, View } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { normalizeLocale } from "./i18n";
import { createAuthCenterStore, type AuthCenterStore, type ConsumerRow } from "./store";
import type { CenterState } from "./types";
import { Button, Card, ErrorNotice, MetaItem, SectionHeader, StateTag, Tag, type Tone } from "./ui";

function stateTone(state: CenterState): Tone {
  if (state === "registered") return "ok";
  if (state === "not_ready") return "warn";
  return "bad";
}

function presenceTone(presence: ConsumerRow["presence"]): Tone {
  switch (presence) {
    case "activated":
      return "ok";
    case "degraded":
    case "needsApproval":
      return "warn";
    case "error":
    case "unknown":
      return "bad";
    default:
      return "muted";
  }
}

function StatusCard(props: { store: AuthCenterStore }) {
  const store = props.store;
  const t = store.t;
  const status = () => store.status();
  const state = () => store.centerState();
  const reasonText = () => status()?.reason || t("status.none");
  const ownerText = () => status()?.owner || t("status.none");
  const versionText = () => status()?.version || t("status.none");
  return (
    <Card testID="auth-center-status">
      <SectionHeader
        title={t("status.title")}
        aside={
          <Button
            size="sm"
            variant="secondary"
            testID="auth-center-refresh"
            disabled={store.statusLoading()}
            busy={store.statusLoading()}
            onPress={() => {
              void store.loadStatus();
            }}
          >
            {store.statusLoading() ? t("loading") : t("refresh")}
          </Button>
        }
      />

      <If when={store.statusLoading() && !status()}>
        <Text class="text-sm text-muted-foreground" testID="auth-center-loading">
          {t("loading")}
        </Text>
      </If>

      <If when={!store.statusLoading() || !!status()}>
        <View class="gap-3">
          <StateTag
            tone={stateTone(state())}
            label={t(`status.${state()}`)}
            testID="auth-center-state"
          />
          <View class="flex-row flex-wrap gap-3">
            <MetaItem label={t("status.reason")} testID="auth-center-reason">
              {reasonText()}
            </MetaItem>
            <MetaItem label={t("status.owner")} testID="auth-center-owner">
              {ownerText()}
            </MetaItem>
            <MetaItem label={t("status.version")} testID="auth-center-version">
              {versionText()}
            </MetaItem>
          </View>
          <If when={!!store.statusError()}>
            <ErrorNotice
              testID="auth-center-error"
              message={t("error.body", { message: store.statusError() ?? "" })}
              retryLabel={t("retry")}
              retryTestID="auth-center-retry"
              onRetry={() => {
                void store.loadStatus();
              }}
            />
          </If>
        </View>
      </If>
    </Card>
  );
}

function MethodsCard(props: { store: AuthCenterStore }) {
  const store = props.store;
  const t = store.t;
  return (
    <Card testID="auth-center-methods">
      <SectionHeader title={t("methods.title")} />
      <If when={store.methods().length > 0}>
        <View class="gap-2">
          <Each of={store.methods()} key={(method) => method.id}>
            {(method) => (
              <View
                testID={`auth-center-method-${method().id}`}
                class="flex-row items-center justify-between gap-3 rounded-(--radius) border border-border bg-background px-3 py-2"
              >
                <Text class="text-sm text-foreground">{t(`methods.${method().id}`)}</Text>
                <Tag tone={method().available ? "ok" : "muted"}>
                  {t(method().available ? "methods.available" : "methods.unavailable")}
                </Tag>
              </View>
            )}
          </Each>
        </View>
      </If>
      <If when={store.methods().length === 0}>
        <Text class="text-sm text-muted-foreground" testID="auth-center-methods-empty">
          {t("status.none")}
        </Text>
      </If>
    </Card>
  );
}

function ConsumersCard(props: { store: AuthCenterStore }) {
  const store = props.store;
  const t = store.t;
  const pendingFirstLoad = () => store.infosLoading() && store.infos() === null;
  const stateLabel = (row: ConsumerRow) =>
    pendingFirstLoad() ? t("loading") : t(`consumers.state.${row.presence}`);
  const stateToneOf = (row: ConsumerRow) =>
    pendingFirstLoad() ? "muted" : presenceTone(row.presence);
  return (
    <Card testID="auth-center-consumers">
      <SectionHeader
        title={t("consumers.title")}
        aside={
          <View class="flex-row items-center gap-2">
            <Tag testID="auth-center-consumers-count">
              {t("consumers.count", { count: String(store.rows().length) })}
            </Tag>
            <Button
              size="sm"
              variant="secondary"
              testID="auth-center-consumers-refresh"
              disabled={store.infosLoading()}
              busy={store.infosLoading()}
              onPress={() => {
                void store.loadInfos();
              }}
            >
              {store.infosLoading() ? t("loading") : t("refresh")}
            </Button>
          </View>
        }
      />
      <If when={!!store.infosError()}>
        <ErrorNotice
          testID="auth-center-consumers-error"
          message={t("error.body", { message: store.infosError() ?? "" })}
          retryLabel={t("retry")}
          retryTestID="auth-center-consumers-retry"
          onRetry={() => {
            void store.loadInfos();
          }}
        />
      </If>
      <View class="gap-2">
        <Each of={store.rows()} key={(row) => row.consumer.id}>
          {(row) => (
            <View
              testID={`auth-center-consumer-${row().consumer.id}`}
              class="gap-1.5 rounded-(--radius) border border-border bg-background p-3"
            >
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <Text class="text-sm font-medium text-foreground">
                  {row().consumer.name}
                </Text>
                <StateTag
                  tone={stateToneOf(row())}
                  label={stateLabel(row())}
                  testID={`auth-center-consumer-state-${row().consumer.id}`}
                />
              </View>
              <Text class="font-mono text-xs text-muted-foreground">
                {row().consumer.id}
              </Text>
              <View class="flex-row flex-wrap gap-1.5">
                <Each of={row().consumer.surfaces} key={(surface) => surface}>
                  {(surface) => (
                    <Tag
                      testID={`auth-center-consumer-surface-${row().consumer.id}-${surface()}`}
                    >
                      {t(`consumers.surface.${surface()}`)}
                    </Tag>
                  )}
                </Each>
              </View>
              <If when={!!row().stateError}>
                <Text
                  class="text-xs text-danger-ink"
                  testID={`auth-center-consumer-error-${row().consumer.id}`}
                >
                  {row().stateError ?? ""}
                </Text>
              </If>
            </View>
          )}
        </Each>
      </View>
    </Card>
  );
}

function KeyCard(props: { store: AuthCenterStore }) {
  const store = props.store;
  const t = store.t;
  const kidText = () => store.keyStatus()?.kid || t("status.none");
  const previousText = () => store.keyStatus()?.previousKid || t("keys.none");
  return (
    <Card testID="auth-center-keys">
      <SectionHeader
        title={t("keys.title")}
        aside={
          <View class="flex-row items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              testID="auth-center-keys-refresh"
              onPress={() => {
                void store.loadKeys();
              }}
            >
              {t("refresh")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="auth-center-keys-rotate"
              disabled={store.keyBusy()}
              busy={store.keyBusy()}
              onPress={() => {
                void store.rotateKey();
              }}
            >
              {t("keys.rotate")}
            </Button>
          </View>
        }
      />
      <View class="flex-row flex-wrap gap-3">
        <MetaItem label={t("keys.active")} testID="auth-center-keys-kid" mono>
          {kidText()}
        </MetaItem>
        <MetaItem label={t("keys.previous")} testID="auth-center-keys-previous" mono>
          {previousText()}
        </MetaItem>
      </View>
      <If when={!!store.keyNotice()}>
        <Text class="text-sm text-success-ink" testID="auth-center-keys-notice">
          {store.keyNotice() ?? ""}
        </Text>
      </If>
      <If when={!!store.keyError()}>
        <ErrorNotice
          testID="auth-center-keys-error"
          message={t("error.body", { message: store.keyError() ?? "" })}
          retryLabel={t("retry")}
          retryTestID="auth-center-keys-retry"
          onRetry={() => {
            void store.loadKeys();
          }}
        />
      </If>
    </Card>
  );
}

export function AuthCenterApp() {
  const bridge = createHostBridge();
  const store = createAuthCenterStore(bridge);

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)));
  bridge.onBackRequest((requestId) => {
    void bridge.backResult(requestId, false);
  });
  bridge.reportRoute("/");
  store.start();

  return (
    <View class="flex-1 bg-background" testID="auth-center-page">
      <Scroll class="flex-1" contentClass="items-center gap-4 p-6">
        <View class="w-full max-w-3xl gap-4">
          <View class="flex-row items-center gap-3">
            <View class="h-10 w-10 items-center justify-center rounded-(--radius) border border-border bg-card">
              <View class="h-4 w-4 items-center justify-center rounded-full border-2 border-primary">
                <View class="h-1.5 w-1.5 rounded-full bg-primary" />
              </View>
            </View>
            <View class="gap-0.5">
              <Text role="header" class="text-2xl font-semibold text-foreground">
                {store.t("title")}
              </Text>
              <Text class="text-sm text-muted-foreground">{store.t("subtitle")}</Text>
            </View>
          </View>

          <StatusCard store={store} />
          <MethodsCard store={store} />
          <ConsumersCard store={store} />
          <KeyCard store={store} />
        </View>
      </Scroll>
    </View>
  );
}
