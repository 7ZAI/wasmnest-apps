/**
 * Agent 管理域共享 store（桌面 / 移动共用）。
 *
 * 每个子域（探测 / 安装 / Node 引导 / Skills / 供应商 / 使用统计）独立持有
 * 持久化状态与本地瞬态；事件经 `HostBridge.onPluginEvent` 的 `plugin:bedcode:*`
 * 白名单回流，轮询仍是终端输出与安装输出的正确性真源。
 */
import { computed, signal, type Signal } from "nsh";
import { describeHostError, type HostBridge } from "../../../../shared/nsh-sdk/index";
import type { Translate } from "../i18n";
import type { CommandAdapter } from "../platform/commands";
import { fallbackAgents, parseAgentList } from "./catalog";
import type {
  AgentDescriptor,
  AgentHubState,
  ApplyKeySpec,
  ApplyProviderResult,
  BackupPlan,
  BootstrapPlan,
  BootstrapState,
  CliId,
  FetchModelsResult,
  GithubInstallResult,
  ImportProvidersResult,
  ImportSkillResult,
  InstallDomainState,
  LastRun,
  ProviderTarget,
  ProvidersDomainState,
  RestoreLastResult,
  RestorePlan,
  RunBackupResult,
  RunOutput,
  RunRestoreResult,
  SavePresetResult,
  SkillDetail,
  SkillSearchResponse,
  SkillsDomainState,
  UsageDomainState,
  UsageSessionDetail,
  UsageSessionPage,
  UsageSessionRow,
  UsageSource,
  UsageStats,
} from "./types";

const DETECT_SETTLE_TIMEOUT_MS = 25_000;
const INSTALL_POLL_MS = 1200;
const SCAN_WATCHDOG_INTERVAL_MS = 15_000;
const SCAN_WATCHDOG_MAX_TICKS = 12;
const USAGE_PAGE_SIZE = 15;

export type StatsDays = 0 | 7 | 30 | 90;

export interface PresetPayload {
  id?: number;
  name: string;
  baseUrl: string;
  apiStyle: string;
  models: string[];
  modelsUrl?: string;
  apiKey?: string;
}

export interface FetchModelsPayload {
  url: string;
  presetId?: number;
  apiKey?: string;
}

export type CommandResult<T> =
  | { status: "ok"; data: T }
  | { status: "busy" }
  | { status: "error"; error: unknown };

/** 安装/更新命令的业务码：缺 Node.js 时前端转链式引导。 */
export const CODE_NODE_MISSING = "com.wasmnest.bedcode.hub.inst.error.nodeMissing";

export function failedUninstallFromLast(last: LastRun | null): CliId | null {
  if (!last) return null;
  if (last.action !== "uninstall") return null;
  if (last.ok) return null;
  if (last.cancelled) return null;
  return last.cli;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function arrayOf<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export interface AgentsStoreOptions {
  bridge: HostBridge;
  commands: CommandAdapter;
  t: Translate;
}

export function createAgentsStore({ bridge, commands, t }: AgentsStoreOptions) {
  const disposers: Array<() => void> = [];
  const timers = new Set<number>();
  let disposed = false;

  function later(fn: () => void, ms: number): number {
    const id = setTimeout(fn, ms) as unknown as number;
    timers.add(id);
    return id;
  }
  function cancel(id: number | null): void {
    if (id === null) return;
    clearTimeout(id);
    clearInterval(id);
    timers.delete(id);
  }

  // ==================== 清单 ====================

  const agents = signal<AgentDescriptor[]>(fallbackAgents());
  const catalogDegraded = signal(false);

  async function loadCatalog(): Promise<void> {
    try {
      const payload = await commands.invoke("agent.list-agents");
      const parsed = parseAgentList(payload);
      if (!parsed) throw new Error("invalid list-agents payload");
      agents.set(parsed);
      catalogDegraded.set(false);
    } catch (e) {
      agents.set(fallbackAgents());
      catalogDegraded.set(true);
      console.warn("[BedCode] list-agents failed; falling back to builtin catalog", e);
    }
  }

  const skillsTargets = computed(() =>
    agents()
      .filter((agent) => agent.capabilities.skills)
      .map((agent) => agent.id),
  );
  const providerTargets = computed(() =>
    agents()
      .filter((agent) => agent.capabilities.provider)
      .map((agent) => agent.id),
  );

  // ==================== 探测 ====================

  const detection = signal<AgentHubState | null>(null);
  const detecting = signal(false);
  let detectSeq = 0;
  let detectSettleTimer: number | null = null;
  let staleReprobed = false;

  function armDetectSettle(): void {
    cancel(detectSettleTimer);
    detectSettleTimer = later(() => {
      detectSettleTimer = null;
      if (!detecting()) return;
      console.warn("[BedCode] detect did not settle within timeout, retrying detect");
      detecting.set(false);
      void detect();
    }, DETECT_SETTLE_TIMEOUT_MS);
  }

  function applyDetection(next: AgentHubState | null): void {
    detection.set(next);
    const kinds = Object.values(next?.clis ?? {});
    const stillDetecting =
      next?.envStatus === "detecting" || kinds.some((cli) => cli?.status === "detecting");
    detecting.set(stillDetecting);
    if (stillDetecting) armDetectSettle();
    else cancel(detectSettleTimer);
  }

  async function refreshDetection(): Promise<void> {
    try {
      const data = await commands.invoke<{ state?: AgentHubState | null }>("agent.get-state", {});
      const state = data?.state ?? null;
      applyDetection(state);
      if (!state) {
        await detect();
        return;
      }
      const seq = state.seq ?? 0;
      if (seq > detectSeq) detectSeq = seq;
      const kinds = Object.values(state.clis ?? {});
      const allIdle = kinds.length > 0 && kinds.every((cli) => cli?.status === "idle");
      const staleFailure =
        state.envStatus === "unavailable" ||
        kinds.some((cli) => cli?.status === "unavailable");
      if (kinds.length === 0 || allIdle || (staleFailure && !staleReprobed)) {
        if (staleFailure) staleReprobed = true;
        await detect();
      }
    } catch (e) {
      console.error("[BedCode] get-state failed", e);
    }
  }

  async function detect(): Promise<void> {
    if (detecting()) return;
    detecting.set(true);
    armDetectSettle();
    try {
      await commands.invoke("agent.detect", {});
    } catch (e) {
      console.error("[BedCode] detect failed", e);
      detecting.set(false);
      cancel(detectSettleTimer);
    }
  }

  async function requestAuth(): Promise<void> {
    try {
      await commands.invoke("agent.request-auth", {});
    } catch (e) {
      console.error("[BedCode] request-auth failed", e);
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:detection", (payload) => {
      const state = payload as AgentHubState;
      const seq = state?.seq ?? 0;
      if (seq > 0 && seq < detectSeq) return;
      detectSeq = seq;
      applyDetection(state ?? null);
    }),
  );

  // ==================== 安装 / 更新 ====================

  const install = signal<InstallDomainState | null>(null);
  const installOutput = signal<string | null>(null);
  const installChecking = signal(false);
  const speedTesting = signal(false);
  let installPollTimer: number | null = null;

  function syncInstallPoll(): void {
    const running = !!install()?.active;
    if (running && installPollTimer === null) {
      installPollTimer = setInterval(() => void pollRunOutput(), INSTALL_POLL_MS) as unknown as number;
      timers.add(installPollTimer);
      void pollRunOutput();
    } else if (!running && installPollTimer !== null) {
      cancel(installPollTimer);
      installPollTimer = null;
      installOutput.set(install()?.last?.output ?? null);
    }
  }

  async function pollRunOutput(): Promise<void> {
    try {
      const data = await commands.invoke<RunOutput>("agent.get-run-output", {});
      if (data?.status === "running") installOutput.set(data.output ?? null);
    } catch (e) {
      console.error("[BedCode] get-run-output failed", e);
    }
  }

  function applyInstall(next: InstallDomainState | null): void {
    install.set(next);
    if (next?.last) installOutput.set(next.last.output);
    syncInstallPoll();
  }

  async function refreshInstall(): Promise<void> {
    try {
      const data = await commands.invoke<{ state?: InstallDomainState | null }>(
        "agent.get-install-state",
        {},
      );
      applyInstall(data?.state ?? null);
    } catch (e) {
      console.error("[BedCode] get-install-state failed", e);
    }
  }

  async function speedTest(): Promise<void> {
    if (speedTesting()) return;
    speedTesting.set(true);
    try {
      await commands.invoke("agent.speed-test", {});
    } catch (e) {
      console.error("[BedCode] speed-test failed", e);
    } finally {
      speedTesting.set(false);
    }
  }

  async function applyMirror(target: string): Promise<void> {
    try {
      await commands.invoke("agent.apply-mirror", { target });
    } catch (e) {
      console.error("[BedCode] apply-mirror failed", e);
    }
  }

  async function restoreNpmrc(): Promise<void> {
    try {
      await commands.invoke("agent.restore-npmrc", {});
    } catch (e) {
      console.error("[BedCode] restore-npmrc failed", e);
    }
  }

  async function addCustomSource(url: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("agent.add-custom-source", { url });
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] add-custom-source failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function removeCustomSource(url: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("agent.remove-custom-source", { url });
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] remove-custom-source failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function checkUpdates(): Promise<void> {
    if (installChecking()) return;
    installChecking.set(true);
    try {
      await commands.invoke("agent.check-updates", {});
    } catch (e) {
      console.error("[BedCode] check-updates failed", e);
    } finally {
      installChecking.set(false);
    }
  }

  async function installCli(
    cli: CliId,
    useMirror: boolean,
  ): Promise<{ ok: boolean; code?: string; error?: string }> {
    try {
      await commands.invoke("agent.install", { cli, mirror: useMirror });
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] install failed", cli, e);
      const code = (e as { code?: string } | null)?.code;
      return { ok: false, code, error: describeHostError(e) };
    }
  }

  async function uninstallCli(cli: CliId): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("agent.uninstall", { cli });
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] uninstall failed", cli, e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function cancelRun(): Promise<void> {
    try {
      await commands.invoke("agent.cancel-run", {});
    } catch (e) {
      console.error("[BedCode] cancel-run failed", e);
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:install", (payload) => {
      applyInstall(payload as InstallDomainState);
    }),
  );

  // ==================== Node 引导 ====================

  const bootstrap = signal<BootstrapState | null>(null);
  const bootstrapPlan = signal<BootstrapPlan | null>(null);
  const bootstrapStarting = signal(false);
  const bootstrapRemoving = signal(false);
  let bootstrapSeq = 0;

  async function refreshBootstrap(): Promise<void> {
    try {
      const data = await commands.invoke<{
        state?: BootstrapState;
        plan?: BootstrapPlan;
      }>("agent.get-bootstrap-state", {});
      if (data?.state) bootstrap.set(data.state);
      if (data?.plan) bootstrapPlan.set(data.plan);
    } catch (e) {
      console.error("[BedCode] get-bootstrap-state failed", e);
    }
  }

  async function startBootstrap(): Promise<{ ok: boolean; error?: string }> {
    if (bootstrapStarting()) return { ok: true };
    bootstrapStarting.set(true);
    try {
      const data = await commands.invoke<{ state?: BootstrapState }>("agent.bootstrap-env", {});
      if (data?.state) bootstrap.set(data.state);
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] bootstrap-env failed", e);
      return { ok: false, error: describeHostError(e) };
    } finally {
      bootstrapStarting.set(false);
    }
  }

  async function cancelBootstrap(): Promise<void> {
    try {
      await commands.invoke("agent.cancel-bootstrap", {});
    } catch (e) {
      console.error("[BedCode] cancel-bootstrap failed", e);
    }
  }

  async function removeBootstrapEnv(): Promise<{ ok: boolean; error?: string }> {
    if (bootstrapRemoving()) return { ok: true };
    bootstrapRemoving.set(true);
    try {
      const data = await commands.invoke<{ state?: BootstrapState }>("agent.remove-env", {});
      if (data?.state) bootstrap.set(data.state);
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] remove-env failed", e);
      return { ok: false, error: describeHostError(e) };
    } finally {
      bootstrapRemoving.set(false);
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:bootstrap", (payload) => {
      const state = payload as BootstrapState;
      const seq = state?.seq ?? 0;
      if (seq > 0 && seq < bootstrapSeq) return;
      bootstrapSeq = seq;
      bootstrap.set(state ?? null);
    }),
  );

  // ==================== Skills ====================

  const skills = signal<SkillsDomainState | null>(null);
  const skillsGithubBusy = signal(false);
  const skillsDistributing = signal<string | null>(null);
  let skillsAutoScanDone = false;
  let skillsWatchdog: number | null = null;
  let skillsWatchdogTicks = 0;

  function stopSkillsWatchdog(): void {
    cancel(skillsWatchdog);
    skillsWatchdog = null;
    skillsWatchdogTicks = 0;
  }

  function ensureSkillsWatchdog(): void {
    if (skills()?.status !== "scanning") {
      stopSkillsWatchdog();
      return;
    }
    if (skillsWatchdog !== null) return;
    skillsWatchdog = later(() => {
      skillsWatchdog = null;
      skillsWatchdogTicks += 1;
      if (skills()?.status !== "scanning") return;
      void refreshSkills().finally(() => {
        if (skillsWatchdogTicks < SCAN_WATCHDOG_MAX_TICKS) ensureSkillsWatchdog();
      });
    }, SCAN_WATCHDOG_INTERVAL_MS);
  }

  function applySkills(next: SkillsDomainState | null): void {
    skills.set(next);
    ensureSkillsWatchdog();
    if (!next) return;
    const autoResume = next.status === "idle" || next.error === "scan-interrupted";
    if (autoResume && !skillsAutoScanDone) {
      skillsAutoScanDone = true;
      void scanSkills();
    }
  }

  async function refreshSkills(): Promise<void> {
    try {
      const data = await commands.invoke<{ state?: SkillsDomainState | null }>(
        "agent.get-skills-state",
        {},
      );
      applySkills(data?.state ?? null);
    } catch (e) {
      console.error("[BedCode] get-skills-state failed", e);
    }
  }

  async function scanSkills(): Promise<void> {
    skillsAutoScanDone = true;
    try {
      const data = await commands.invoke<{ state?: SkillsDomainState }>("agent.scan-skills", {});
      if (data?.state) applySkills(data.state);
    } catch (e) {
      skillsAutoScanDone = false;
      console.error("[BedCode] scan-skills failed", e);
    }
  }

  async function readSkill(dir: string): Promise<SkillDetail | null> {
    try {
      return (await commands.invoke<SkillDetail | null>("agent.read-skill", { dir })) ?? null;
    } catch (e) {
      console.error("[BedCode] read-skill failed", dir, e);
      return null;
    }
  }

  async function saveSkill(
    dir: string,
    baseContent: string,
    content: string,
    force = false,
  ): Promise<{ saved: boolean; conflict?: boolean; current?: string }> {
    try {
      return await commands.invoke("agent.save-skill", { dir, baseContent, content, force });
    } catch (e) {
      console.error("[BedCode] save-skill failed", dir, e);
      return { saved: false };
    }
  }

  async function distributeSkill(dir: string, targets?: string[]): Promise<void> {
    if (skillsDistributing()) return;
    skillsDistributing.set(dir);
    try {
      await commands.invoke("agent.distribute-skill", { dir, targets });
    } catch (e) {
      console.error("[BedCode] distribute-skill failed", dir, e);
    } finally {
      skillsDistributing.set(null);
    }
  }

  async function deleteSkill(dir: string): Promise<{ started: boolean; error?: string }> {
    try {
      await commands.invoke("agent.delete-skill", { dir });
      return { started: true };
    } catch (e) {
      console.error("[BedCode] delete-skill failed", dir, e);
      return { started: false, error: describeHostError(e) };
    }
  }

  async function installGithubSkill(
    url: string,
    overwrite = false,
    skill?: string,
  ): Promise<GithubInstallResult | null> {
    if (skillsGithubBusy()) return null;
    skillsGithubBusy.set(true);
    try {
      return await commands.invoke<GithubInstallResult>("agent.install-github-skill", {
        url,
        overwrite,
        ...(skill ? { skill } : {}),
      });
    } catch (e) {
      console.error("[BedCode] install-github-skill failed", e);
      return null;
    } finally {
      skillsGithubBusy.set(false);
    }
  }

  async function searchSkills(query: string): Promise<SkillSearchResponse | null> {
    try {
      return await commands.invoke<SkillSearchResponse>("agent.search-skills", { query });
    } catch (e) {
      console.error("[BedCode] search-skills failed", e);
      return null;
    }
  }

  async function importLocalSkill(opts?: {
    path?: string;
    force?: boolean;
  }): Promise<ImportSkillResult | null> {
    try {
      return await commands.invoke<ImportSkillResult>("agent.import-skill", opts ?? {});
    } catch (e) {
      console.error("[BedCode] import-skill failed", e);
      return null;
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:skills", (payload) => {
      applySkills(payload as SkillsDomainState);
    }),
  );

  // ==================== 供应商 ====================

  const providers = signal<ProvidersDomainState | null>(null);
  const providerImporting = signal(false);
  const providerApplying = signal(false);
  const providerSaving = signal(false);
  const providerFetchingModels = signal(false);

  async function refreshProviders(): Promise<void> {
    try {
      const data = await commands.invoke<{ state?: ProvidersDomainState | null }>(
        "agent.get-providers-state",
        {},
      );
      providers.set(data?.state ?? null);
    } catch (e) {
      console.error("[BedCode] get-providers-state failed", e);
    }
  }

  async function savePreset(payload: PresetPayload): Promise<CommandResult<SavePresetResult | null>> {
    if (providerSaving()) return { status: "busy" };
    providerSaving.set(true);
    try {
      const data = await commands.invoke<SavePresetResult>("agent.save-preset", payload);
      return { status: "ok", data: data ?? null };
    } catch (e) {
      console.error("[BedCode] save-preset failed", e);
      return { status: "error", error: e };
    } finally {
      providerSaving.set(false);
    }
  }

  async function deletePreset(id: number): Promise<CommandResult<null>> {
    if (providerSaving()) return { status: "busy" };
    providerSaving.set(true);
    try {
      await commands.invoke("agent.delete-preset", { id });
      return { status: "ok", data: null };
    } catch (e) {
      console.error("[BedCode] delete-preset failed", id, e);
      return { status: "error", error: e };
    } finally {
      providerSaving.set(false);
    }
  }

  async function importProviders(): Promise<CommandResult<ImportProvidersResult | null>> {
    if (providerImporting()) return { status: "busy" };
    providerImporting.set(true);
    try {
      const data = await commands.invoke<ImportProvidersResult>("agent.import-providers", {});
      return { status: "ok", data: data ?? null };
    } catch (e) {
      console.error("[BedCode] import-providers failed", e);
      return { status: "error", error: e };
    } finally {
      providerImporting.set(false);
    }
  }

  async function applyProvider(
    id: number,
    targets: ProviderTarget[],
    targetName: string,
    keySpec: ApplyKeySpec,
    force = false,
    codexEnvKey = "",
  ): Promise<CommandResult<ApplyProviderResult | null>> {
    if (providerApplying()) return { status: "busy" };
    if (targets.length === 0) {
      return { status: "error", error: new Error("no target selected") };
    }
    providerApplying.set(true);
    try {
      const data = await commands.invoke<ApplyProviderResult>("agent.apply-provider", {
        id,
        targets,
        targetName,
        key: keySpec,
        force,
        codex: { envKey: codexEnvKey },
      });
      return { status: "ok", data: data ?? null };
    } catch (e) {
      console.error("[BedCode] apply-provider failed", e);
      return { status: "error", error: e };
    } finally {
      providerApplying.set(false);
    }
  }

  async function fetchModels(
    payload: FetchModelsPayload,
  ): Promise<CommandResult<FetchModelsResult | null>> {
    if (providerFetchingModels()) return { status: "busy" };
    providerFetchingModels.set(true);
    try {
      const data = await commands.invoke<FetchModelsResult>("agent.fetch-models", payload);
      if (!data || !Array.isArray(data.models)) {
        return { status: "error", error: new Error("empty model list") };
      }
      const trimmed = data.models.map((model) => (typeof model === "string" ? model.trim() : ""));
      if (trimmed.length === 0 || trimmed.some((model) => !model)) {
        return { status: "error", error: new Error("invalid model list entries") };
      }
      return { status: "ok", data: { ...data, models: trimmed } };
    } catch (e) {
      console.error("[BedCode] fetch-models failed", e);
      return { status: "error", error: e };
    } finally {
      providerFetchingModels.set(false);
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:providers", (payload) => {
      providers.set(payload as ProvidersDomainState);
    }),
  );

  // ==================== 使用统计 / 会话日志 ====================

  const usage = signal<UsageDomainState | null>(null);
  const usageStats = signal<UsageStats | null>(null);
  const statsDays = signal<StatsDays>(30);
  const statsLoading = signal(false);
  const usageSources = signal<UsageSource[]>([]);
  const logSessionsRows = signal<UsageSessionRow[]>([]);
  const logTotal = signal(0);
  const logPage = signal(1);
  const logLoading = signal(false);
  const openedSession = signal<UsageSessionDetail | null>(null);
  const openingSession = signal(false);
  const usageClearing = signal(false);
  const listFilter = signal("");
  const searchText = signal("");
  const usageScanning = signal(false);
  let statsSeq = 0;
  let usageAutoScanDone = false;
  let usageWatchdog: number | null = null;
  let usageWatchdogTicks = 0;

  const logTotalPages = computed(() => Math.max(1, Math.ceil(logTotal() / USAGE_PAGE_SIZE)));

  function stopUsageWatchdog(): void {
    cancel(usageWatchdog);
    usageWatchdog = null;
    usageWatchdogTicks = 0;
  }

  function ensureUsageWatchdog(): void {
    if (usage()?.status !== "syncing") {
      stopUsageWatchdog();
      return;
    }
    if (usageWatchdog !== null) return;
    usageWatchdog = later(() => {
      usageWatchdog = null;
      usageWatchdogTicks += 1;
      if (usage()?.status !== "syncing") return;
      void refreshUsage().finally(() => {
        if (usageWatchdogTicks < SCAN_WATCHDOG_MAX_TICKS) ensureUsageWatchdog();
      });
    }, SCAN_WATCHDOG_INTERVAL_MS);
  }

  function applyUsage(next: UsageDomainState | null): void {
    const wasSyncing = usage()?.status === "syncing";
    usage.set(next);
    ensureUsageWatchdog();
    if (next?.status === "idle" && !usageAutoScanDone) {
      void scanUsage();
      return;
    }
    if (wasSyncing && next?.status === "ok") {
      void Promise.all([reloadStats(), reloadSessions()]);
    }
  }

  async function refreshUsage(): Promise<void> {
    try {
      const data = await commands.invoke<{ state?: UsageDomainState | null }>(
        "agent.get-usage-state",
        {},
      );
      applyUsage(data?.state ?? null);
    } catch (e) {
      console.error("[BedCode] get-usage-state failed", e);
    }
  }

  async function scanUsage(): Promise<void> {
    usageAutoScanDone = true;
    usageScanning.set(true);
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>("agent.scan-usage", {});
      applyUsage(data?.state ?? null);
    } catch (e) {
      usageAutoScanDone = false;
      console.error("[BedCode] scan-usage failed", e);
    } finally {
      usageScanning.set(false);
    }
  }

  async function reloadStats(): Promise<void> {
    const seq = ++statsSeq;
    statsLoading.set(true);
    try {
      const data = await commands.invoke<UsageStats>("agent.get-usage-stats", {
        days: statsDays(),
      });
      if (seq !== statsSeq) return;
      usageStats.set(data ?? null);
    } catch (e) {
      if (seq !== statsSeq) return;
      console.error("[BedCode] get-usage-stats failed", e);
    } finally {
      if (seq === statsSeq) statsLoading.set(false);
    }
  }

  async function setStatsDays(days: StatsDays): Promise<void> {
    if (statsDays() === days) return;
    statsDays.set(days);
    await reloadStats();
  }

  async function reloadSources(): Promise<void> {
    try {
      const data = await commands.invoke<{ sources: UsageSource[] }>(
        "agent.list-usage-sources",
        {},
      );
      usageSources.set(arrayOf<UsageSource>(data?.sources));
    } catch (e) {
      console.error("[BedCode] list-usage-sources failed", e);
    }
  }

  async function loadLogPage(page: number): Promise<void> {
    if (logLoading()) return;
    logLoading.set(true);
    try {
      const data = await commands.invoke<UsageSessionPage>("agent.list-usage-sessions", {
        offset: (page - 1) * USAGE_PAGE_SIZE,
        limit: USAGE_PAGE_SIZE,
        adapter: listFilter(),
        q: searchText().trim(),
        from: null,
        to: null,
      });
      logSessionsRows.set(arrayOf<UsageSessionRow>(data?.sessions));
      logTotal.set(typeof data?.total === "number" ? data.total : 0);
      logPage.set(page);
    } catch (e) {
      console.error("[BedCode] list-usage-sessions failed", e);
    } finally {
      logLoading.set(false);
    }
  }

  async function reloadSessions(): Promise<void> {
    await loadLogPage(1);
  }

  async function goPage(page: number): Promise<void> {
    const target = Math.min(Math.max(1, page), logTotalPages());
    if (target === logPage() && logSessionsRows().length > 0) return;
    await loadLogPage(target);
  }

  async function resetQuery(): Promise<void> {
    listFilter.set("");
    searchText.set("");
    await reloadSessions();
  }

  async function openSession(id: number): Promise<void> {
    openingSession.set(true);
    try {
      const data = await commands.invoke<UsageSessionDetail | null>(
        "agent.read-usage-session",
        { id },
      );
      openedSession.set(data ?? null);
    } catch (e) {
      console.error("[BedCode] read-usage-session failed", id, e);
      openedSession.set(null);
    } finally {
      openingSession.set(false);
    }
  }

  function closeSession(): void {
    openedSession.set(null);
  }

  async function clearUsageData(): Promise<{ ok: boolean }> {
    if (usageClearing()) return { ok: false };
    usageClearing.set(true);
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>(
        "agent.clear-usage-data",
        {},
      );
      applyUsage(data?.state ?? null);
      await Promise.all([reloadStats(), reloadSessions()]);
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] clear-usage-data failed", e);
      return { ok: false };
    } finally {
      usageClearing.set(false);
    }
  }

  async function addUsageSource(name: string, path: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>(
        "agent.add-usage-source",
        { name, path },
      );
      applyUsage(data?.state ?? null);
      await reloadSources();
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] add-usage-source failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function addUsageSourcePath(
    name: string,
    path: string,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>(
        "agent.add-usage-source-path",
        { name, path },
      );
      applyUsage(data?.state ?? null);
      await reloadSources();
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] add-usage-source-path failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function removeUsageSource(
    name: string,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>(
        "agent.remove-usage-source",
        { name },
      );
      applyUsage(data?.state ?? null);
      await reloadSources();
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] remove-usage-source failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function removeUsageSourcePath(
    name: string,
    path: string,
  ): Promise<{ ok: boolean; error?: string }> {
    try {
      const data = await commands.invoke<{ state?: UsageDomainState }>(
        "agent.remove-usage-source-path",
        { name, path },
      );
      applyUsage(data?.state ?? null);
      await reloadSources();
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] remove-usage-source-path failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function pickUsageSourceDir(): Promise<{ ok: boolean; picked: boolean; path: string }> {
    try {
      const data = await commands.invoke<{ picked?: boolean; path?: string }>(
        "agent.pick-source-dir",
        {},
      );
      return { ok: true, picked: data?.picked === true, path: data?.path ?? "" };
    } catch (e) {
      console.error("[BedCode] pick-source-dir failed", e);
      return { ok: false, picked: false, path: "" };
    }
  }

  disposers.push(
    commands.on("plugin:bedcode:usage", (payload) => {
      applyUsage(payload as UsageDomainState);
    }),
  );

  // ==================== 备份 / 还原 ====================

  const backupPlan = signal<BackupPlan | null>(null);
  const backupLoading = signal(false);
  const backupRunning = signal(false);
  const restorePlan = signal<RestorePlan | null>(null);
  const restoreLast = signal<RestoreLastResult | null>(null);
  const restoreLoading = signal(false);
  const restoreRunning = signal(false);

  async function loadBackupPlan(): Promise<void> {
    if (backupLoading()) return;
    backupLoading.set(true);
    try {
      const data = await commands.invoke<{ plan?: BackupPlan }>("agent.get-backup-plan", {});
      backupPlan.set(data?.plan ?? null);
    } catch (e) {
      console.error("[BedCode] get-backup-plan failed", e);
      backupPlan.set(null);
      throw e;
    } finally {
      backupLoading.set(false);
    }
  }

  async function pickBackupDir(): Promise<string | null> {
    try {
      const data = await commands.invoke<{ picked?: boolean; path?: string }>(
        "agent.pick-backup-dir",
        {},
      );
      return data?.picked && data.path ? data.path : null;
    } catch (e) {
      console.error("[BedCode] pick-backup-dir failed", e);
      return null;
    }
  }

  async function runBackup(outputDir: string): Promise<RunBackupResult> {
    backupRunning.set(true);
    try {
      const data = await commands.invoke<RunBackupResult>("agent.run-backup", { outputDir });
      await loadBackupPlan().catch(() => undefined);
      return data;
    } finally {
      backupRunning.set(false);
    }
  }

  async function loadRestorePlan(archive?: string): Promise<void> {
    if (restoreLoading()) return;
    restoreLoading.set(true);
    try {
      const data = await commands.invoke<{ plan?: RestorePlan | null; last?: RestoreLastResult | null }>(
        "agent.get-restore-plan",
        archive ? { archive } : {},
      );
      restorePlan.set(data?.plan ?? null);
      restoreLast.set(data?.last ?? null);
    } catch (e) {
      console.error("[BedCode] get-restore-plan failed", e);
      restorePlan.set(null);
      throw e;
    } finally {
      restoreLoading.set(false);
    }
  }

  async function pickRestoreFile(): Promise<string | null> {
    try {
      const data = await commands.invoke<{ picked?: boolean; path?: string }>(
        "agent.pick-restore-file",
        {},
      );
      return data?.picked && data.path ? data.path : null;
    } catch (e) {
      console.error("[BedCode] pick-restore-file failed", e);
      return null;
    }
  }

  async function runRestore(archive: string): Promise<RunRestoreResult> {
    restoreRunning.set(true);
    try {
      const data = await commands.invoke<RunRestoreResult>("agent.run-restore", { archive });
      await loadRestorePlan(archive).catch(() => undefined);
      return data;
    } finally {
      restoreRunning.set(false);
    }
  }

  // ==================== 会话启动 / 恢复 ====================

  interface StartSessionOptions {
    environment: string;
    workingDir: string;
    command: string;
    name: string;
  }

  const SESSION_FORM_DEFAULTS_KEY = "session.formDefaults";

  async function ensureSessionConfig(opts: StartSessionOptions): Promise<string> {
    const raw = await commands.invoke<unknown>("session.config.list", {});
    const configs = Array.isArray(raw) ? (raw as Array<Record<string, unknown>>) : [];
    const hit = configs.find(
      (config) =>
        config?.environment === opts.environment &&
        config?.workingDir === opts.workingDir &&
        config?.command === opts.command,
    );
    if (hit && typeof hit.id === "string" && hit.id) return hit.id;
    const saved = await commands.invoke<{ id?: string } | null>("session.config.upsert", {
      name: opts.name,
      environment: opts.environment,
      workingDir: opts.workingDir,
      command: opts.command,
      autoStart: false,
    });
    if (saved && typeof saved.id === "string" && saved.id) return saved.id;
    throw new Error("session.config.upsert returned no id");
  }

  async function startSession(opts: StartSessionOptions): Promise<{ sessionId: string }> {
    const configId = await ensureSessionConfig(opts);
    const created = await commands.invoke<{ sessionId?: string } | null>("session.create", {
      configId,
      start: true,
    });
    const sessionId = created?.sessionId ?? "";
    if (!sessionId) throw new Error("session.create returned no sessionId");
    let name = opts.name;
    const view = await commands.invoke<{ name?: string } | null>("session.get", { sessionId });
    if (view && typeof view.name === "string" && view.name) name = view.name;
    await commands.invoke("session.annotate", {});
    return { sessionId };
  }

  async function loadSessionDefaults(): Promise<{ environment: string; workingDir: string }> {
    try {
      const defaults = await bridge.storageGet<{ environment?: string; workingDir?: string }>(
        SESSION_FORM_DEFAULTS_KEY,
      );
      return {
        environment:
          defaults?.environment &&
          ["linux", "wsl2", "windows"].includes(defaults.environment)
            ? defaults.environment
            : "linux",
        workingDir: defaults?.workingDir ?? "",
      };
    } catch {
      return { environment: "linux", workingDir: "" };
    }
  }

  async function getResumeCommand(
    adapter: string,
    cliSessionId: string,
  ): Promise<{ command: string; displayName: string } | null> {
    try {
      const data = await commands.invoke<{ command?: string; displayName?: string } | null>(
        "agent.get-resume-command",
        { adapter, cliSessionId },
      );
      if (!data?.command) return null;
      return { command: data.command, displayName: data.displayName ?? adapter };
    } catch (e) {
      console.error("[BedCode] get-resume-command failed", e);
      return null;
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const off of disposers.splice(0)) {
      try {
        off();
      } catch {
        // 单个订阅清理失败不阻断其余清理
      }
    }
    for (const id of timers) {
      clearTimeout(id);
      clearInterval(id);
    }
    timers.clear();
    installPollTimer = null;
    detectSettleTimer = null;
    skillsWatchdog = null;
    usageWatchdog = null;
  }

  return {
    bridge,
    t,
    agents,
    catalogDegraded,
    loadCatalog,
    skillsTargets,
    providerTargets,
    detection,
    detecting,
    refreshDetection,
    detect,
    requestAuth,
    install,
    installOutput,
    installChecking,
    speedTesting,
    refreshInstall,
    speedTest,
    applyMirror,
    restoreNpmrc,
    checkUpdates,
    addCustomSource,
    removeCustomSource,
    installCli,
    uninstallCli,
    cancelRun,
    bootstrap,
    bootstrapPlan,
    bootstrapStarting,
    bootstrapRemoving,
    refreshBootstrap,
    startBootstrap,
    cancelBootstrap,
    removeBootstrapEnv,
    skills,
    skillsGithubBusy,
    skillsDistributing,
    refreshSkills,
    scanSkills,
    readSkill,
    saveSkill,
    distributeSkill,
    deleteSkill,
    installGithubSkill,
    searchSkills,
    importLocalSkill,
    providers,
    providerImporting,
    providerApplying,
    providerSaving,
    providerFetchingModels,
    refreshProviders,
    savePreset,
    deletePreset,
    importProviders,
    applyProvider,
    fetchModels,
    usage,
    usageStats,
    statsDays,
    statsLoading,
    usageSources,
    logSessionsRows,
    logTotal,
    logPage,
    logTotalPages,
    logLoading,
    openedSession,
    openingSession,
    usageClearing,
    usageScanning,
    listFilter,
    searchText,
    refreshUsage,
    scanUsage,
    reloadStats,
    setStatsDays,
    reloadSources,
    reloadSessions,
    goPage,
    resetQuery,
    openSession,
    closeSession,
    clearUsageData,
    addUsageSource,
    addUsageSourcePath,
    removeUsageSource,
    removeUsageSourcePath,
    pickUsageSourceDir,
    backupPlan,
    backupLoading,
    backupRunning,
    loadBackupPlan,
    pickBackupDir,
    runBackup,
    restorePlan,
    restoreLast,
    restoreLoading,
    restoreRunning,
    loadRestorePlan,
    pickRestoreFile,
    runRestore,
    loadSessionDefaults,
    startSession,
    getResumeCommand,
    setListFilter(value: string): void {
      listFilter.set(value);
    },
    setSearchText(value: string): void {
      searchText.set(value);
    },
    dispose,
  };
}

export type AgentsStore = ReturnType<typeof createAgentsStore>;

export function usageSummary(stats: UsageStats | null): {
  sessions: number;
  tokens: number;
  durationMs: number;
  cost: number | null;
} {
  if (!stats) return { sessions: 0, tokens: 0, durationMs: 0, cost: null };
  const total = stats.total;
  return {
    sessions: total.sessions,
    tokens:
      total.tokens_in +
      total.tokens_out +
      total.tokens_cache_read +
      total.tokens_cache_write,
    durationMs: total.duration_ms,
    cost: total.cost_total,
  };
}

export function formatTokens(value: number): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const v = Math.max(0, value);
  if (v < 1000) return String(Math.round(v));
  const units = ["", "k", "M", "G", "T"] as const;
  let tier = 0;
  let scaled = v;
  while (scaled >= 1000 && tier < units.length - 1) {
    scaled /= 1000;
    tier++;
  }
  const rounded =
    scaled < 10 ? (Math.ceil(scaled * 10) / 10).toFixed(1) : Math.round(scaled).toString();
  return `${rounded}${units[tier]}`;
}

export function formatDuration(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)}h`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${Math.max(0, Math.round(ms / 1000))}s`;
}

export function formatTime(ts: number | null | undefined): string {
  if (!ts) return "—";
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}