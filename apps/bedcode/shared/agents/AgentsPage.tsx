/**
 * Agent Hub 主页面：六个分区（概览 / 安装 / Skills / 供应商 / 统计 / 日志）
 * 与配置一键备份 / 还原、启动会话弹窗。
 *
 * 各分区不各自拉取数据：共享 `store.agents` 的单例子域，切换页签不重复请求、
 * 不丢事件订阅。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, Hint, Modal, Notice, SectionHeader, Tabs, TextField } from "../ui";
import type { AgentDescriptor, HubTab } from "./types";
import { OverviewTab } from "./pages/OverviewTab";
import { InstallTab } from "./pages/InstallTab";
import { SkillsTab } from "./pages/SkillsTab";
import { ProvidersTab } from "./pages/ProvidersTab";
import { StatsTab } from "./pages/StatsTab";
import { LogsTab } from "./pages/LogsTab";

const TAB_KEYS: Array<{ id: HubTab; labelKey: string }> = [
  { id: "overview", labelKey: "hub.tab.overview" },
  { id: "install", labelKey: "hub.tab.install" },
  { id: "skills", labelKey: "hub.tab.skills" },
  { id: "providers", labelKey: "hub.tab.providers" },
  { id: "stats", labelKey: "hub.tab.stats" },
  { id: "logs", labelKey: "hub.tab.logs" },
];

export function AgentsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const activeTab = signal<HubTab>("overview");

  const backupOpen = signal(false);
  const backupDir = signal("");
  const backupError = signal<string | null>(null);
  const restoreOpen = signal(false);
  const restoreArchive = signal("");
  const restoreError = signal<string | null>(null);

  const launchAgent = signal<AgentDescriptor | null>(null);
  const launchEnv = signal("linux");
  const launchDir = signal("");
  const launchCommand = signal("");
  const launchError = signal<string | null>(null);
  const launchBusy = signal(false);

  // 首次渲染拉取各域持久化状态；事件订阅已在共享 store 内注册
  queueMicrotask(() => {
    void agentsMeta.loadCatalog();
    void agentsMeta.refreshDetection();
    void agentsMeta.refreshInstall();
    void agentsMeta.refreshBootstrap();
    void agentsMeta.refreshSkills();
    void agentsMeta.refreshProviders();
    void agentsMeta.refreshUsage();
    void agentsMeta.reloadStats();
    void agentsMeta.reloadSessions();
    void agentsMeta.reloadSources();
  });

  async function openBackup(): Promise<void> {
    backupError.set(null);
    backupOpen.set(true);
    try {
      await agentsMeta.loadBackupPlan();
      backupDir.set(agentsMeta.backupPlan()?.defaultDir ?? "");
    } catch (e) {
      backupError.set(store.t("hub.backup.failed"));
    }
  }

  async function pickBackupDir(): Promise<void> {
    const picked = await agentsMeta.pickBackupDir();
    if (picked) backupDir.set(picked);
  }

  async function runBackup(): Promise<void> {
    const dir = backupDir().trim();
    if (!dir) {
      backupError.set(store.t("hub.backup.dirRequired"));
      return;
    }
    backupError.set(null);
    try {
      const result = await agentsMeta.runBackup(dir);
      backupOpen.set(false);
      store.showToast(store.t("hub.backup.success", { path: result.path }), "success");
    } catch (e) {
      console.error("[BedCode] run-backup failed", e);
      backupError.set(store.t("hub.backup.failed"));
    }
  }

  async function openRestore(): Promise<void> {
    restoreError.set(null);
    restoreOpen.set(true);
    try {
      await agentsMeta.loadRestorePlan(restoreArchive() || undefined);
    } catch (e) {
      restoreError.set(store.t("hub.restore.failed"));
    }
  }

  async function pickRestore(): Promise<void> {
    const picked = await agentsMeta.pickRestoreFile();
    if (!picked) return;
    restoreArchive.set(picked);
    restoreError.set(null);
    try {
      await agentsMeta.loadRestorePlan(picked);
    } catch (e) {
      restoreError.set(store.t("hub.restore.error.invalidArchive"));
    }
  }

  async function runRestore(): Promise<void> {
    const archive = restoreArchive();
    if (!archive) {
      restoreError.set(store.t("hub.restore.error.invalidArchive"));
      return;
    }
    restoreError.set(null);
    try {
      const result = await agentsMeta.runRestore(archive);
      restoreOpen.set(false);
      store.showToast(
        store.t("hub.restore.success", {
          agents: result.restoredAgents.length,
          n: result.itemCount,
        }),
        "success",
      );
      void agentsMeta.refreshProviders();
      void agentsMeta.refreshSkills();
    } catch (e) {
      console.error("[BedCode] run-restore failed", e);
      restoreError.set(store.t("hub.restore.failed"));
    }
  }

  async function openLaunch(agent: AgentDescriptor): Promise<void> {
    launchAgent.set(agent);
    launchCommand.set(agent.binary);
    launchError.set(null);
    const defaults = await agentsMeta.loadSessionDefaults();
    launchEnv.set(defaults.environment);
    launchDir.set(defaults.workingDir);
  }

  async function submitLaunch(): Promise<void> {
    const agent = launchAgent();
    if (!agent) return;
    const dir = launchDir().trim();
    const command = launchCommand().trim();
    if (!dir || !command) {
      launchError.set(store.t("hub.launch.required"));
      return;
    }
    launchBusy.set(true);
    launchError.set(null);
    try {
      await agentsMeta.startSession({
        environment: launchEnv(),
        workingDir: dir,
        command,
        name: agent.displayName,
      });
      launchAgent.set(null);
      store.showToast(store.t("hub.launch.started", { name: agent.displayName }), "success");
      store.navigate("/projects");
    } catch (e) {
      console.error("[BedCode] launch session failed", e);
      launchError.set(store.t("hub.launch.failed"));
    } finally {
      launchBusy.set(false);
    }
  }

  return (
    <View testID="bedcode-agents" class="gap-3 p-5">
      <If when={agentsMeta.catalogDegraded()}>
        <Notice tone="warning" testID="agent-catalog-degraded">
          {store.t("hub.agents.degraded")}
        </Notice>
      </If>

      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Tabs
          value={activeTab()}
          items={TAB_KEYS.map((tab) => ({
            value: tab.id,
            label: store.t(tab.labelKey),
            testID: `hub-tab-${tab.id}`,
          }))}
          onChange={(value) => activeTab.set(value as HubTab)}
          accessibilityLabel={store.t("hub.sidebar.title")}
          testID="hub-tabs"
        />
        <View class="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" testID="hub-backup-open" onPress={() => void openBackup()}>
            {store.t("hub.backup.action")}
          </Button>
          <Button size="sm" variant="ghost" testID="hub-restore-open" onPress={() => void openRestore()}>
            {store.t("hub.restore.action")}
          </Button>
        </View>
      </View>

      <If when={activeTab() === "overview"}>
        <OverviewTab store={store} onLaunchAgent={(agent) => void openLaunch(agent)} />
      </If>
      <If when={activeTab() === "install"}>
        <InstallTab store={store} />
      </If>
      <If when={activeTab() === "skills"}>
        <SkillsTab store={store} />
      </If>
      <If when={activeTab() === "providers"}>
        <ProvidersTab store={store} />
      </If>
      <If when={activeTab() === "stats"}>
        <StatsTab store={store} />
      </If>
      <If when={activeTab() === "logs"}>
        <LogsTab store={store} />
      </If>

      <If when={backupOpen()}>
        <Modal
          title={store.t("hub.backup.title")}
          onClose={() => backupOpen.set(false)}
          testID="backup-dialog"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => backupOpen.set(false)}>
                {store.t("hub.backup.close")}
              </Button>
              <Button size="sm" variant="primary" testID="backup-run" busy={agentsMeta.backupRunning()} onPress={() => void runBackup()}>
                {store.t("hub.backup.run")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <Notice tone="warning">{store.t("hub.backup.security")}</Notice>
            <If when={!!backupError()}>
              <Notice tone="danger">{backupError() ?? ""}</Notice>
            </If>
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                label={store.t("hub.backup.dir")}
                value={backupDir()}
                onChange={(value) => backupDir.set(value)}
                testID="backup-dir"
                class="min-w-56 flex-1"
              />
              <Button size="sm" variant="ghost" testID="backup-pick" onPress={() => void pickBackupDir()}>
                {store.t("hub.backup.pick")}
              </Button>
            </View>
            <Each of={agentsMeta.backupPlan()?.agents ?? []} key={(agent) => agent.id}>
              {(agent) => (
                <View class="flex-row items-center justify-between gap-2">
                  <Text class="text-xs text-foreground">{agent().displayName}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {agent().available
                      ? store.t("hub.backup.kinds", { kinds: agent().kinds.join(", ") })
                      : store.t("hub.backup.unavailable")}
                  </Text>
                </View>
              )}
            </Each>
            <If when={(agentsMeta.backupPlan()?.presetCount ?? 0) > 0}>
              <Hint>
                {store.t("hub.backup.presets", { count: agentsMeta.backupPlan()?.presetCount ?? 0 })}
              </Hint>
            </If>
            <If when={!!agentsMeta.backupPlan()?.last}>
              <Hint>
                {store.t("hub.backup.last", {
                  path: agentsMeta.backupPlan()?.last?.path ?? "",
                  time: agentsMeta.backupPlan()?.last?.finishedAt ?? 0,
                })}
              </Hint>
            </If>
          </View>
        </Modal>
      </If>

      <If when={restoreOpen()}>
        <Modal
          title={store.t("hub.restore.title")}
          onClose={() => restoreOpen.set(false)}
          testID="restore-dialog"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => restoreOpen.set(false)}>
                {store.t("hub.backup.close")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                testID="restore-run"
                busy={agentsMeta.restoreRunning()}
                disabled={(agentsMeta.restorePlan()?.restorableCount ?? 0) === 0}
                onPress={() => void runRestore()}
              >
                {store.t("hub.restore.run")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <Notice tone="warning">{store.t("hub.restore.overwrite")}</Notice>
            <If when={!!restoreError()}>
              <Notice tone="danger">{restoreError() ?? ""}</Notice>
            </If>
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                label={store.t("hub.restore.archive")}
                value={restoreArchive()}
                onChange={(value) => restoreArchive.set(value)}
                testID="restore-archive"
                class="min-w-56 flex-1"
              />
              <Button size="sm" variant="ghost" testID="restore-pick" onPress={() => void pickRestore()}>
                {store.t("hub.restore.pick")}
              </Button>
            </View>
            <If when={!!agentsMeta.restorePlan()}>
              <Hint>
                {store.t("hub.restore.summary", {
                  agents: agentsMeta.restorePlan()?.restorableCount ?? 0,
                  presets: agentsMeta.restorePlan()?.presetCount ?? 0,
                })}
              </Hint>
              <Each of={agentsMeta.restorePlan()?.agents ?? []} key={(agent) => agent.id}>
                {(agent) => (
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-xs text-foreground">{agent().displayName}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {agent().restorable
                        ? store.t("hub.restore.restorable")
                        : store.t(`hub.restore.skip.${agent().skipReason ?? "unknown-install"}`)}
                    </Text>
                  </View>
                )}
              </Each>
            </If>
          </View>
        </Modal>
      </If>

      <If when={!!launchAgent()}>
        <Modal
          title={store.t("hub.launch.title", { name: launchAgent()?.displayName ?? "" })}
          onClose={() => launchAgent.set(null)}
          testID="launch-dialog"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => launchAgent.set(null)}>
                {store.t("hub.pv.editor.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="launch-run" busy={launchBusy()} onPress={() => void submitLaunch()}>
                {store.t("hub.launch.action")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!launchError()}>
              <Notice tone="danger">{launchError() ?? ""}</Notice>
            </If>
            <TextField
              label={store.t("hub.launch.env")}
              value={launchEnv()}
              onChange={(value) => launchEnv.set(value)}
              hint={store.t("hub.launch.envHint")}
              testID="launch-env"
            />
            <TextField
              label={store.t("hub.launch.workingDir")}
              value={launchDir()}
              onChange={(value) => launchDir.set(value)}
              placeholder={store.t("hub.launch.workingDirPh")}
              testID="launch-dir"
            />
            <TextField
              label={store.t("hub.launch.command")}
              value={launchCommand()}
              onChange={(value) => launchCommand.set(value)}
              testID="launch-command"
            />
          </View>
        </Modal>
      </If>
    </View>
  );
}