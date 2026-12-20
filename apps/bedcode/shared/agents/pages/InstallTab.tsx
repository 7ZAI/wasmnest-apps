/**
 * Agent Hub 安装与更新：npm 源测速 / 换源、CLI 安装更新、取消与输出控制台。
 *
 * 在途 run 的输出来自 `agent.get-run-output` 轮询（1.2s），终态事件到达后
 * 回放 `last.output`；按钮只渲染后端返回的状态，不在前端猜测进度。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, Hint, Notice, SectionHeader, Tag, TextField } from "../../ui";
import type { CliId } from "../types";

const SOURCE_LABELS: Record<string, string> = {
  npmmirror: "hub.speed.source.npmmirror",
  npmjs: "hub.speed.source.npmjs",
  huawei: "hub.speed.source.huawei",
  tencent: "hub.speed.source.tencent",
  yarn: "hub.speed.source.yarn",
};

export function InstallTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const customUrl = signal("");
  const customError = signal<string | null>(null);
  const commandError = signal<string | null>(null);
  const mirrorConfirm = signal<string | null>(null);
  const useMirror = signal(true);

  const speed = () => agentsMeta.install()?.mirror?.speed ?? null;
  const npmrc = () => agentsMeta.install()?.mirror?.npmrc ?? null;
  const customSources = () => agentsMeta.install()?.mirror?.customSources ?? [];
  const busy = () => !!agentsMeta.install()?.active;
  const active = () => agentsMeta.install()?.active ?? null;
  const sourceLabel = (id: string) => store.t(SOURCE_LABELS[id] ?? "hub.speed.source.custom");

  function actionFor(cli: CliId): "install" | "update" | "uninstall" | null {
    const info = agentsMeta.detection()?.clis?.[cli];
    if (!info) return null;
    if (info.status === "not-installed") return "install";
    if (info.status === "ok" && agentsMeta.install()?.updates?.[cli]?.outdated) return "update";
    return null;
  }

  async function runInstall(cli: CliId): Promise<void> {
    commandError.set(null);
    const action = actionFor(cli) === "update" ? "update" : "install";
    const result = await agentsMeta.installCli(cli, useMirror());
    if (!result.ok) {
      commandError.set(result.error ?? store.t("hub.inst.failed"));
    } else if (action === "install" || action === "update") {
      store.showToast(store.t("hub.inst.started", { name: cli }), "info");
    }
  }

  async function runUninstall(cli: CliId): Promise<void> {
    commandError.set(null);
    const result = await agentsMeta.uninstallCli(cli);
    if (!result.ok) commandError.set(result.error ?? store.t("hub.card.uninstallFailed"));
  }

  async function addCustom(): Promise<void> {
    const url = customUrl().trim();
    if (!url) return;
    customError.set(null);
    const result = await agentsMeta.addCustomSource(url);
    if (!result.ok) {
      customError.set(result.error ?? store.t("hub.speed.addCustomFailed"));
      return;
    }
    customUrl.set("");
  }

  async function applyMirror(target: string): Promise<void> {
    mirrorConfirm.set(null);
    await agentsMeta.applyMirror(target);
    store.showToast(store.t("hub.speed.applied"), "success");
  }

  return (
    <View testID="panel-install" class="gap-3">
      <If when={!!commandError()}>
        <Notice tone="danger" testID="inst-command-error">{commandError() ?? ""}</Notice>
      </If>

      <Card>
        <SectionHeader
          title={store.t("hub.speed.title")}
          hint={store.t("hub.speed.hint")}
          aside={
            <Button
              size="sm"
              variant="ghost"
              testID="inst-speed-test"
              disabled={agentsMeta.speedTesting()}
              onPress={() => void agentsMeta.speedTest()}
            >
              {agentsMeta.speedTesting() ? store.t("hub.speed.testing") : store.t("hub.speed.action")}
            </Button>
          }
        />
        <If when={speed()?.status === "error"}>
          <Notice tone="danger">
            {speed()?.error === "consent.always-ask"
              ? store.t("hub.speed.consentAlwaysAsk")
              : store.t("hub.speed.fail")}
          </Notice>
        </If>
        <If when={!!npmrc()?.fileRegistry}>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.speed.current", { url: npmrc()?.fileRegistry ?? "" })}
            </Text>
            <Button size="sm" variant="ghost" testID="inst-restore-npmrc" onPress={() => void agentsMeta.restoreNpmrc()}>
              {store.t("hub.mirror.restore")}
            </Button>
          </View>
        </If>

        <View class="gap-1">
          <Each of={speed()?.sources ?? []} key={(source) => source.id}>
            {(source) => (
              <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border px-3 py-1.5">
                <View class="flex-row items-center gap-2">
                  <Text class="text-xs text-foreground">{sourceLabel(source().id)}</Text>
                  <If when={speed()?.recommend === source().id}>
                    <Tag tone="ok">{store.t("hub.speed.recommendTag")}</Tag>
                  </If>
                  <If when={!source().reachable}>
                    <Tag tone="bad">{store.t("hub.speed.denied")}</Tag>
                  </If>
                </View>
                <View class="flex-row items-center gap-2">
                  <Text class="text-xs text-muted-foreground">
                    {source().reachable ? `${source().ms ?? "—"} ms` : "—"}
                  </Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`inst-apply-${source().id}`}
                    disabled={!source().reachable}
                    onPress={() => mirrorConfirm.set(source().url)}
                  >
                    {store.t("hub.speed.select")}
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </View>

        <View class="flex-row flex-wrap items-end gap-2">
          <TextField
            label={store.t("hub.speed.addCustom")}
            value={customUrl()}
            onChange={(value) => customUrl.set(value)}
            placeholder={store.t("hub.speed.addCustomPlaceholder")}
            testID="inst-custom-url"
            class="min-w-56 flex-1"
          />
          <Button size="sm" testID="inst-custom-add" onPress={() => void addCustom()}>
            {store.t("hub.speed.addCustomAction")}
          </Button>
        </View>
        <If when={!!customError()}>
          <Notice tone="danger">{customError() ?? ""}</Notice>
        </If>
        <Each of={customSources()} key={(source) => source.url}>
          {(source) => (
            <View class="flex-row items-center justify-between gap-2">
              <Text class="text-xs text-muted-foreground">{source().url}</Text>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => void agentsMeta.removeCustomSource(source().url)}
              >
                {store.t("hub.speed.removeCustom")}
              </Button>
            </View>
          )}
        </Each>
      </Card>

      <Card>
        <SectionHeader
          title={store.t("hub.inst.title")}
          aside={
            <View class="flex-row items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                testID="inst-check-updates"
                disabled={agentsMeta.installChecking()}
                onPress={() => void agentsMeta.checkUpdates()}
              >
                {agentsMeta.installChecking() ? store.t("hub.inst.checking") : store.t("hub.inst.check")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                testID="inst-use-mirror"
                selected={useMirror()}
                onPress={() => useMirror.set(!useMirror())}
              >
                {store.t("hub.mirror.tmp")}
              </Button>
            </View>
          }
        />
        <View class="gap-1">
          <Each of={agentsMeta.agents()} key={(agent) => agent.id}>
            {(agent) => {
              const info = () => agentsMeta.detection()?.clis?.[agent().id] ?? null;
              const update = () => agentsMeta.install()?.updates?.[agent().id] ?? null;
              const action = () => actionFor(agent().id);
              const running = () =>
                busy() &&
                active()?.cli === agent().id &&
                active()?.action !== "uninstall";
              return (
                <View
                  testID={`inst-row-${agent().id}`}
                  class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-b-0"
                >
                  <View class="min-w-0 flex-1 gap-0.5">
                    <View class="flex-row items-center gap-2">
                      <Text class="text-sm text-foreground">{agent().displayName}</Text>
                      <Tag
                        tone={
                          info()?.status === "ok"
                            ? "ok"
                            : info()?.status === "unavailable"
                              ? "bad"
                              : "muted"
                        }
                      >
                        {info()?.status === "ok"
                          ? store.t("hub.card.installed")
                          : info()?.status === "unavailable"
                            ? store.t("hub.card.unavailable")
                            : store.t("hub.card.notInstalled")}
                      </Tag>
                      <If when={!!update()?.outdated}>
                        <Tag tone="warn">
                          {store.t("hub.inst.latest", { version: update()?.latest ?? "" })}
                        </Tag>
                      </If>
                    </View>
                    <Text class="text-xs text-muted-foreground">
                      {info()?.version ?? store.t("hub.card.versionUnknown")}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <If when={action() !== null && !running()}>
                      <Button
                        size="sm"
                        variant="primary"
                        testID={`inst-action-${agent().id}`}
                        disabled={busy()}
                        onPress={() => void runInstall(agent().id)}
                      >
                        {action() === "update" ? store.t("hub.inst.update") : store.t("hub.inst.install")}
                      </Button>
                    </If>
                    <If when={running()}>
                      <Button
                        size="sm"
                        variant="danger"
                        testID={`inst-cancel-${agent().id}`}
                        onPress={() => void agentsMeta.cancelRun()}
                      >
                        {store.t("hub.inst.cancel")}
                      </Button>
                    </If>
                    <If when={info()?.status === "ok" && !busy()}>
                      <Button
                        size="sm"
                        variant="ghost"
                        testID={`inst-uninstall-${agent().id}`}
                        onPress={() => void runUninstall(agent().id)}
                      >
                        {store.t("hub.card.uninstall")}
                      </Button>
                    </If>
                  </View>
                </View>
              );
            }}
          </Each>
        </View>
        <If when={!!active()}>
          <Hint tone="warning">
            {store.t("hub.inst.running", { name: active()?.cli ?? "" })}
          </Hint>
        </If>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.inst.console")} />
        <Scroll class="max-h-64 rounded-(--radius) bg-muted p-3" testID="inst-console">
          <Each
            of={(agentsMeta.installOutput() ?? store.t("hub.inst.outputEmpty")).split("\n")}
            key={(_line, index) => String(index)}
          >
            {(line) => <Text class="font-mono text-xs text-foreground">{line()}</Text>}
          </Each>
        </Scroll>
        <If when={!!agentsMeta.install()?.last}>
          <Hint>
            {store.t("hub.inst.done", {
              status:
                agentsMeta.install()?.last?.ok === true
                  ? "ok"
                  : agentsMeta.install()?.last?.cancelled
                    ? "cancelled"
                    : "failed",
            })}
          </Hint>
        </If>
      </Card>

      <If when={mirrorConfirm() !== null}>
        <ConfirmDialog
          title={store.t("hub.mirror.persistConfirm")}
          body={store.t("hub.mirror.persistBody")}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.speed.select")}
          onClose={() => mirrorConfirm.set(null)}
          onConfirm={() => void applyMirror(mirrorConfirm() ?? "")}
          testID="inst-mirror-confirm"
        />
      </If>
    </View>
  );
}