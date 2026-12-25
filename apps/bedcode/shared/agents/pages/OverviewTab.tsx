/**
 * Agent Hub 概览：目录授权、开发环境、Node.js 引导入口、CLI 状态卡片。
 *
 * 卡片状态严格区分「探测成功且未安装」与「探测没有结论」：后者只给重试，
 * 不引导安装，避免把探测故障误读成未安装。
 */
import { signal } from "nsh";
import { Image, View, Text } from "nsh";
import type { BedcodeStore } from "../../store";
import type { AgentDescriptor, CliDetectInfo, CliId } from "../types";
import {
  agentAvatarClass,
  agentBrandGlyph,
  agentIconSrc,
  agentInitial,
} from "../catalog";
import { Button, Card, ConfirmDialog, EmptyState, Hint, Notice, SectionHeader, Tag } from "../../ui";

const OS_LABELS: Record<string, string> = {
  linux: "Linux",
  windows: "Windows",
  macos: "macOS",
  android: "Android",
  ios: "iOS",
  freebsd: "FreeBSD",
};

function osLabel(os: string | null | undefined): string | null {
  if (!os) return null;
  return OS_LABELS[os] ?? os;
}

const SOURCE_LABELS: Record<string, string> = {
  npmmirror: "hub.speed.source.npmmirror",
  npmjs: "hub.speed.source.npmjs",
  huawei: "hub.speed.source.huawei",
  tencent: "hub.speed.source.tencent",
  yarn: "hub.speed.source.yarn",
};

function cliStatusTone(info: CliDetectInfo | null): "ok" | "warn" | "bad" | "muted" {
  const status = info?.status ?? "idle";
  if (status === "ok") return info?.dual ? "warn" : "ok";
  if (status === "unavailable") return "bad";
  return "muted";
}

function cliStatusLabel(store: BedcodeStore, info: CliDetectInfo | null): string {
  const status = info?.status ?? "idle";
  if (status === "ok") return store.t("hub.card.installed");
  if (status === "not-installed") return store.t("hub.card.notInstalled");
  if (status === "unavailable") return store.t("hub.card.unavailable");
  if (status === "detecting") return store.t("hub.card.detecting");
  return store.t("hub.card.idle");
}

function AgentCard(props: {
  store: BedcodeStore;
  id: CliId;
  name: string;
  info: CliDetectInfo | null;
  busy: boolean;
  uninstalling: boolean;
  installing: boolean;
  uninstallError: string | null;
  nodeReady: boolean;
  onLaunch: () => void;
  onInstall: () => void;
  onUninstall: () => void;
  onRetry: () => void;
}) {
  const store = props.store;
  const info = () => props.info;
  const iconSrc = () => agentIconSrc(props.id);
  const tone = () => cliStatusTone(info());
  const badgeClass = () =>
    tone() === "ok"
      ? "bg-success-light"
      : tone() === "warn"
        ? "bg-warning-light"
        : tone() === "bad"
          ? "bg-danger-light"
          : "bg-muted";
  const dotClass = () =>
    tone() === "ok"
      ? "bg-success"
      : tone() === "warn"
        ? "bg-warning"
        : tone() === "bad"
          ? "bg-destructive"
          : "bg-muted-foreground";
  const canUninstall = () =>
    info()?.status === "ok" &&
    info()?.installed === true &&
    !info()?.dual &&
    info()?.method !== "unknown" &&
    !(info()?.method === "npm-global" && !props.nodeReady);
  const update = () => store.agents.install()?.updates?.[props.id] ?? null;
  return (
    <Card testID={`agent-card-${props.id}`} class="min-h-[160px] flex-1 gap-2.5">
      <View class="flex-row items-center justify-between gap-2">
        <View class="min-w-0 flex-row items-center gap-2.5">
          <View
            class={`h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[9px] ${
              iconSrc() ? "" : agentAvatarClass(props.id)
            }`}
            style={
              iconSrc()
                ? { backgroundColor: agentBrandGlyph(props.id)?.chipBg ?? "transparent" }
                : undefined
            }
          >
            {iconSrc() ? (
              <Image
                testID={`agent-icon-${props.id}`}
                src={iconSrc() ?? ""}
                accessibilityLabel={props.name}
                style={{ width: 20, height: 20 }}
              />
            ) : (
              <Text class="text-sm font-semibold text-foreground">
                {agentInitial(props.id, props.name)}
              </Text>
            )}
          </View>
          <Text class="truncate text-[15px] font-semibold text-foreground">{props.name}</Text>
        </View>
        <View class={`h-6 shrink-0 flex-row items-center gap-1.5 rounded-full px-2 ${badgeClass()}`}>
          <View class={`h-[7px] w-[7px] shrink-0 rounded-full ${dotClass()}`} />
          <Text class="text-xs text-foreground">{cliStatusLabel(store, info())}</Text>
        </View>
      </View>

      <View class="flex-row flex-wrap items-center gap-2">
        <Text class="font-mono text-xs text-muted-foreground">
          {info()?.version ?? store.t("hub.card.versionUnknown")}
        </Text>
        <If when={!!info()?.method && info()?.method !== "unknown"}>
          <View class="h-[22px] items-center rounded-full bg-muted px-2">
            <Text class="text-xs text-muted-foreground">
              {store.t(`hub.card.method.${info()?.method ?? ""}`)}
            </Text>
          </View>
        </If>
      </View>

      <If when={!!info()?.dual}>
        <Notice tone="warning" testID={`agent-dual-${props.id}`}>
          {store.t("hub.card.dualWarning")}
        </Notice>
      </If>
      <If when={!!props.uninstallError}>
        <Notice tone="danger" testID={`agent-uninstall-error-${props.id}`}>
          {props.uninstallError ?? ""}
        </Notice>
      </If>
      <If when={!!update()?.outdated}>
        <Hint tone="warning">
          {store.t("hub.card.updateAvailable", { version: update()?.latest ?? "" })}
        </Hint>
      </If>

      <View class="flex-1" />

      <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <If when={info()?.status === "ok"}>
          <Button size="sm" variant="primary" testID={`agent-launch-${props.id}`} onPress={props.onLaunch}>
            {store.t("hub.launch.open")}
          </Button>
        </If>
        <If when={info()?.status === "not-installed"}>
          <Button
            size="sm"
            variant="primary"
            testID={`agent-install-${props.id}`}
            disabled={props.busy}
            onPress={props.onInstall}
          >
            {props.installing ? store.t("hub.inst.running") : store.t("hub.inst.install")}
          </Button>
        </If>
        <If when={info()?.status === "unavailable" || info()?.status === "idle"}>
          <Button size="sm" variant="secondary" testID={`agent-retry-${props.id}`} onPress={props.onRetry}>
            {store.t("hub.card.retry")}
          </Button>
        </If>
        <If when={canUninstall()}>
          <View class="ml-auto">
            <Button
              size="sm"
              variant="danger"
              testID={`agent-uninstall-${props.id}`}
              disabled={props.busy}
              onPress={props.onUninstall}
            >
              {props.uninstalling ? store.t("hub.card.uninstallRunning") : store.t("hub.card.uninstall")}
            </Button>
          </View>
        </If>
      </View>
    </Card>
  );
}

export function OverviewTab(props: {
  store: BedcodeStore;
  onLaunchAgent?: (agent: AgentDescriptor) => void;
  onBackup?: () => void;
  onRestore?: () => void;
}) {
  const store = props.store;
  const uninstallTarget = signal<CliId | null>(null);
  const uninstallError = signal<string | null>(null);
  const installError = signal<string | null>(null);
  const bootstrapOpen = signal(false);
  const removeOpen = signal(false);
  const bootError = signal<string | null>(null);
  const pendingInstall = signal<{ cli: CliId; mirror: boolean } | null>(null);

  const agentsMeta = store.agents;
  const detection = () => agentsMeta.detection();
  const env = () => detection()?.env ?? null;
  const envOk = () => detection()?.envStatus === "ok";
  const envUnavailable = () => detection()?.envStatus === "unavailable";
  const nodeMissing = () => envOk() && !env()?.node;
  const bootRunning = () => agentsMeta.bootstrap()?.active === true;
  const managedVersion = () => agentsMeta.bootstrap()?.placedVersion ?? null;
  const upgradable = () => {
    const placed = managedVersion();
    const target = agentsMeta.bootstrap()?.version;
    return !!placed && !!target && placed !== target;
  };
  const busy = () => !!agentsMeta.install()?.active;
  const uninstallingCli = () => {
    const active = agentsMeta.install()?.active;
    return active?.action === "uninstall" ? active.cli : null;
  };
  const installingCli = () => {
    const active = agentsMeta.install()?.active;
    return active && active.action !== "uninstall" ? active.cli : null;
  };
  const speed = () => agentsMeta.install()?.mirror?.speed ?? null;
  const recommended = () => {
    const state = speed();
    if (state?.status !== "ok" || !state.recommend) return null;
    return (state.sources ?? []).find((source) => source.id === state.recommend) ?? null;
  };
  const sourceLabel = (id: string) => store.t(SOURCE_LABELS[id] ?? "hub.speed.source.custom");

  function openBootstrap(): void {
    bootError.set(null);
    bootstrapOpen.set(true);
    void agentsMeta.refreshBootstrap();
  }

  async function startBootstrap(): Promise<void> {
    bootError.set(null);
    const result = await agentsMeta.startBootstrap();
    if (!result.ok) bootError.set(result.error ?? store.t("hub.boot.failed.generic"));
  }

  async function installCli(cli: CliId, mirror: boolean): Promise<void> {
    installError.set(null);
    const result = await agentsMeta.installCli(cli, mirror);
    if (result.ok) return;
    if (result.code === "com.wasmnest.bedcode.hub.inst.error.nodeMissing") {
      pendingInstall.set({ cli, mirror });
      openBootstrap();
      return;
    }
    installError.set(result.error ?? store.t("hub.inst.failed"));
  }

  async function confirmUninstall(): Promise<void> {
    const target = uninstallTarget();
    if (!target) return;
    uninstallError.set(null);
    uninstallTarget.set(null);
    const result = await agentsMeta.uninstallCli(target);
    if (!result.ok) uninstallError.set(result.error ?? store.t("hub.card.uninstallFailed"));
  }

  async function removeNode(): Promise<void> {
    removeOpen.set(true);
  }

  async function confirmRemoveNode(): Promise<void> {
    const result = await agentsMeta.removeBootstrapEnv();
    removeOpen.set(false);
    if (!result.ok) bootError.set(result.error ?? store.t("hub.remove.failed"));
    else void agentsMeta.refreshDetection();
  }

  function phaseLabel(): string {
    const phase = agentsMeta.bootstrap()?.phase;
    return store.t(phase && phase !== "idle" ? `hub.boot.phase.${phase}` : "hub.boot.phase.preflight");
  }

  // 引导完成 → 自动重入被 nodeMissing 拒绝的那次安装（单次、串行）
  let lastBootPhase = "";
  const bootPhase = () => agentsMeta.bootstrap()?.phase ?? "idle";
  queueMicrotask(() => {
    lastBootPhase = bootPhase();
  });
  setInterval(() => {
    const phase = bootPhase();
    if (phase === lastBootPhase) return;
    lastBootPhase = phase;
    if (phase === "done" && pendingInstall()) {
      const args = pendingInstall();
      pendingInstall.set(null);
      bootstrapOpen.set(false);
      if (args) void installCli(args.cli, args.mirror);
    }
  }, 500);

  const envRows = () => {
    const current = env();
    const missing = store.t("hub.env.notInstalled");
    return [
      { label: store.t("hub.env.os"), value: osLabel(current?.os) },
      { label: store.t("hub.env.arch"), value: current?.arch },
      { label: store.t("hub.env.osVersion"), value: current?.osVersion },
      { label: store.t("hub.env.shell"), value: current?.shell },
      {
        label: store.t("hub.env.node"),
        value: current?.node ?? (envOk() ? store.t("hub.env.nodeMissing") : null),
      },
      { label: store.t("hub.env.npm"), value: current?.npm ?? (envOk() ? missing : null) },
      { label: store.t("hub.env.pnpm"), value: current?.pnpm ?? (envOk() ? missing : null) },
      { label: store.t("hub.env.registry"), value: current?.registry },
      { label: store.t("hub.env.python"), value: current?.python ?? (envOk() ? missing : null) },
    ];
  };

  return (
    <View testID="panel-overview" class="gap-3">
      <If when={!!detection() && !detection()?.authGranted}>
        <View class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-warning/40 bg-warning-light px-3 py-2">
          <Text class="flex-1 text-xs text-warning-ink">{store.t("hub.auth.banner")}</Text>
          <Button size="sm" testID="overview-auth" onPress={() => void agentsMeta.requestAuth()}>
            {store.t("hub.auth.action")}
          </Button>
        </View>
      </If>

      <Card testID="overview-env">
        <SectionHeader
          title={store.t("hub.env.title")}
          aside={
            <Button
              size="sm"
              variant="ghost"
              testID="overview-detect"
              disabled={agentsMeta.detecting()}
              onPress={() => void agentsMeta.detect()}
            >
              {agentsMeta.detecting()
                ? store.t("hub.env.detecting")
                : envUnavailable()
                  ? store.t("hub.card.retry")
                  : store.t("hub.env.detect")}
            </Button>
          }
        />
        <View
          testID="overview-env-rows"
          class="grid gap-x-6 gap-y-1.5"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}
        >
          <Each of={envRows()} key={(row) => row.label}>
            {(row) => (
              <View class="min-w-0 flex-row items-center gap-2">
                <Text class="w-20 shrink-0 text-xs text-muted-foreground">{row().label}</Text>
                <Text class="min-w-0 flex-1 truncate text-xs text-foreground">
                  {row().value ?? store.t("hub.env.none")}
                </Text>
              </View>
            )}
          </Each>
        </View>

        <If when={envUnavailable()}>
          <Notice tone="danger" testID="overview-env-unavailable">
            {detection()?.envError
              ? `${store.t("hub.env.detectFailed")} (${detection()?.envError})`
              : store.t("hub.env.detectFailed")}
          </Notice>
        </If>

        <If when={nodeMissing()}>
          <View class="flex-row flex-wrap items-center justify-between gap-2" testID="overview-node-missing">
            <Text class="text-xs text-muted-foreground">{store.t("hub.env.node.missing")}</Text>
            <View class="flex-row items-center gap-2">
              <If when={!bootRunning()}>
                <Button size="sm" variant="primary" testID="overview-node-install" onPress={openBootstrap}>
                  {store.t("hub.env.node.install")}
                </Button>
              </If>
              <If when={bootRunning()}>
                <Tag tone="warn" testID="overview-node-phase">
                  {phaseLabel()}
                </Tag>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="overview-node-cancel"
                  onPress={() => void agentsMeta.cancelBootstrap()}
                >
                  {store.t("hub.boot.cancel")}
                </Button>
              </If>
            </View>
          </View>
        </If>

        <If when={!!managedVersion()}>
          <View class="flex-row flex-wrap items-center justify-between gap-2" testID="overview-node-managed">
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.env.node.managed", { version: managedVersion() ?? "" })}
            </Text>
            <View class="flex-row items-center gap-2">
              <If when={upgradable() && !bootRunning()}>
                <Button size="sm" variant="ghost" testID="overview-node-upgrade" onPress={openBootstrap}>
                  {store.t("hub.env.node.upgrade", { version: agentsMeta.bootstrap()?.version ?? "" })}
                </Button>
              </If>
              <If when={!bootRunning()}>
                <Button size="sm" variant="ghost" testID="overview-node-remove" onPress={() => void removeNode()}>
                  {store.t("hub.env.node.remove")}
                </Button>
              </If>
            </View>
          </View>
        </If>

        <If when={(agentsMeta.bootstrap()?.cleanupPending?.length ?? 0) > 0}>
          <Notice tone="warning" testID="overview-cleanup-pending">
            {store.t("hub.env.node.cleanupPending", {
              paths: (agentsMeta.bootstrap()?.cleanupPending ?? []).join(", "),
            })}
          </Notice>
        </If>

        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1">
            <If when={speed()?.status === "ok" && !!recommended()}>
              <Text class="text-xs text-muted-foreground">
                {store.t("hub.speed.recommended")}{" "}
                <Text class="text-foreground">
                  {sourceLabel(recommended()?.id ?? "")} {recommended()?.ms ?? "—"} ms
                </Text>
              </Text>
            </If>
            <If when={speed()?.status === "error"}>
              <Text class="text-xs text-danger-ink">
                {speed()?.error === "consent.always-ask"
                  ? store.t("hub.speed.consentAlwaysAsk")
                  : store.t("hub.speed.fail")}
              </Text>
            </If>
          </View>
          <Button
            size="sm"
            variant="ghost"
            testID="overview-speed"
            disabled={agentsMeta.speedTesting()}
            onPress={() => void agentsMeta.speedTest()}
          >
            {agentsMeta.speedTesting() ? store.t("hub.speed.testing") : store.t("hub.speed.action")}
          </Button>
        </View>
      </Card>

      <If when={!!installError()}>
        <Notice tone="danger" testID="overview-install-error">
          {installError() ?? ""}
        </Notice>
      </If>

      <View
        class="grid gap-3"
        style={{ gridTemplateColumns: store.isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))" }}
        testID="overview-clis"
      >
        <Each of={agentsMeta.agents()} key={(agent) => agent.id}>
          {(agent) => (
            <AgentCard
              store={store}
              id={agent().id}
              name={agent().displayName}
              info={detection()?.clis?.[agent().id] ?? null}
              busy={busy()}
              uninstalling={uninstallingCli() === agent().id}
              installing={installingCli() === agent().id}
              uninstallError={uninstallError() ?? null}
              nodeReady={!!env()?.node}
              onLaunch={() => props.onLaunchAgent?.(agent())}
              onInstall={() => void installCli(agent().id, true)}
              onUninstall={() => uninstallTarget.set(agent().id)}
              onRetry={() => void agentsMeta.detect()}
            />
          )}
        </Each>
      </View>

      <If when={agentsMeta.agents().length === 0}>
        <EmptyState title={store.t("hub.agents.degraded")} />
      </If>

      <Card testID="overview-config-actions">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" testID="hub-backup-open" onPress={props.onBackup}>
            {store.t("hub.backup.action")}
          </Button>
          <Button size="sm" variant="secondary" testID="hub-restore-open" onPress={props.onRestore}>
            {store.t("hub.restore.action")}
          </Button>
        </View>
      </Card>

      <If when={uninstallTarget() !== null}>
        <ConfirmDialog
          title={store.t("hub.card.uninstallDialogTitle")}
          body={store.t("hub.card.uninstallDialogBody", { name: uninstallTarget() ?? "" })}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.card.uninstall")}
          onClose={() => uninstallTarget.set(null)}
          onConfirm={() => void confirmUninstall()}
          testID="overview-uninstall-confirm"
        />
      </If>

      <If when={removeOpen()}>
        <ConfirmDialog
          title={store.t("hub.env.node.remove")}
          body={store.t("hub.remove.body", { version: managedVersion() ?? "" })}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.env.node.remove")}
          busy={agentsMeta.bootstrapRemoving()}
          onClose={() => removeOpen.set(false)}
          onConfirm={() => void confirmRemoveNode()}
          testID="overview-node-remove-confirm"
        />
      </If>

      <If when={bootstrapOpen()}>
        <View testID="overview-bootstrap-dialog" class="gap-2 rounded-(--radius) border border-border bg-card p-4">
          <SectionHeader title={store.t("hub.boot.title")} hint={store.t("hub.boot.hint")} />
          <View class="flex-row flex-wrap gap-x-6 gap-y-1">
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.boot.version", { version: agentsMeta.bootstrapPlan()?.version ?? "" })}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.boot.file", { file: agentsMeta.bootstrapPlan()?.file ?? "—" })}
            </Text>
          </View>
          <If when={bootRunning()}>
            <Tag tone="warn" testID="overview-boot-phase">{phaseLabel()}</Tag>
          </If>
          <If when={!!bootError()}>
            <Notice tone="danger">{bootError() ?? ""}</Notice>
          </If>
          <View class="flex-row justify-end gap-2">
            <Button size="sm" variant="secondary" onPress={() => bootstrapOpen.set(false)}>
              {store.t("hub.boot.close")}
            </Button>
            <If when={bootRunning()}>
              <Button size="sm" variant="danger" onPress={() => void agentsMeta.cancelBootstrap()}>
                {store.t("hub.boot.cancel")}
              </Button>
            </If>
            <If when={!bootRunning()}>
              <Button size="sm" variant="primary" testID="overview-boot-start" onPress={() => void startBootstrap()}>
                {store.t("hub.boot.start")}
              </Button>
            </If>
          </View>
        </View>
      </If>
    </View>
  );
}