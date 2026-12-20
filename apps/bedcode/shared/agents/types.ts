/**
 * Agent 管理域前端类型（与 Rust 后端 wire 形状同构，camelCase）。
 *
 * 后端注册表是 agent 清单与能力的唯一真源；本文件只描述载荷形状，
 * 不维护第二份「哪家 CLI 支持什么」的业务判断。
 */

/** Agent id（注册表派生的稳定字符串）。 */
export type CliId = string;

/** 单个 agent 的能力（后端 `agent.list-agents` 派生；默认关闭）。 */
export interface AgentCapabilities {
  install: boolean;
  provider: boolean;
  skills: boolean;
  usage: boolean;
}

/** `agent.list-agents` 返回的单条 agent 描述（顺序即展示顺序）。 */
export interface AgentDescriptor {
  id: CliId;
  displayName: string;
  /** 会话启动 command 字段取值（登录 shell 内按 PATH 解析；缺省 = id）。 */
  binary: string;
  capabilities: AgentCapabilities;
}

/**
 * 探测项状态（三态语义，与后端 detect 域同构）。
 *
 * `unavailable` 表示探测没有结论，不能显示成「未安装」，只能重试。
 */
export type DetectStatus = "idle" | "detecting" | "ok" | "not-installed" | "unavailable";

/** 非 hub 自持 prefix 下的并存副本（安装/更新/卸载只作用于 hub 管理的那份）。 */
export interface CliExternalInstall {
  path: string;
  cleanup: string | null;
}

/** 单个 CLI 的探测结果。 */
export interface CliDetectInfo {
  installed: boolean | null;
  version: string | null;
  method: "npm-global" | "native" | "standalone" | "unknown";
  paths: string[];
  dual: boolean;
  external?: CliExternalInstall[];
  status: DetectStatus;
  error: string | null;
}

/** 开发环境采集（系统平台 + node/npm/pnpm 版本 + 当前 registry）。 */
export interface EnvInfo {
  os: string | null;
  node: string | null;
  npm: string | null;
  pnpm: string | null;
  registry: string | null;
  python: string | null;
  arch: string | null;
  osVersion: string | null;
  shell: string | null;
}

/** 探测状态（storage 持久化 + `plugin:bedcode:detection` 事件推送的完整形状）。 */
export interface AgentHubState {
  authGranted: boolean;
  envStatus: DetectStatus;
  envError?: string | null;
  env: EnvInfo | null;
  clis: Record<string, CliDetectInfo>;
  /** 状态推送序号（探测期间多次推送全量状态，按序过滤乱序旧事件）。 */
  seq?: number;
}

/** 面板分区。 */
export type HubTab = "overview" | "install" | "skills" | "providers" | "stats" | "logs";

// ==================== 安装 / 更新与镜像域 ====================

/** 换源目标：候选源 URL。 */
export type MirrorTarget = string;

/** 单个源测速结果。 */
export interface MirrorSourceSpeed {
  id: string;
  url: string;
  ms: number | null;
  reachable: boolean;
  reason?: string | null;
}

/** npm 源测速状态（推荐 = 最快可达源）。 */
export interface SpeedTestState {
  status: "idle" | "testing" | "ok" | "error";
  sources: MirrorSourceSpeed[];
  recommend: string | null;
  error: string | null;
  notice?: string | null;
  testedAt: number | null;
}

/** 用户自定义源。 */
export interface CustomMirrorSource {
  id: string;
  url: string;
  addedAt?: number | null;
}

/** ~/.npmrc 持久换源状态。 */
export interface NpmrcState {
  backupExists: boolean;
  fileRegistry: string | null;
  appliedAt?: number | null;
  restoredAt?: number | null;
}

/** 单家 CLI 的最新版本检查结果。 */
export interface CliUpdateInfo {
  latest: string | null;
  outdated: boolean | null;
  checkedAt: number | null;
  error: string | null;
}

/** 在途安装/更新/卸载 run。 */
export interface ActiveRun {
  runId: string;
  cli: CliId;
  action: "install" | "update" | "uninstall";
  command: string;
  useMirror: boolean;
  startedAt: number;
  cancelRequested: boolean;
}

/** 最近一次安装/更新/卸载终态。 */
export interface LastRun {
  cli: CliId;
  action: "install" | "update" | "uninstall";
  command: string | null;
  ok: boolean;
  cancelled: boolean;
  exitCode: number | null;
  timedOut: boolean;
  error: string | null;
  output: string | null;
  finishedAt: number;
}

/** 安装域复合状态。 */
export interface InstallDomainState {
  active: ActiveRun | null;
  last: LastRun | null;
  updates: Record<string, CliUpdateInfo | null>;
  mirror: {
    speed: SpeedTestState;
    npmrc: NpmrcState;
    customSources?: CustomMirrorSource[];
  };
}

/** 安装输出轮询返回。 */
export interface RunOutput {
  status: "idle" | "running" | "ok" | "error" | "cancelled";
  cli?: CliId;
  action?: "install" | "update" | "uninstall";
  command?: string | null;
  output: string | null;
}

// ==================== Node.js 环境引导域 ====================

export type BootstrapPhase =
  | "idle"
  | "preflight"
  | "downloading"
  | "verifying"
  | "extracting"
  | "registering"
  | "reprobing"
  | "done"
  | "failed"
  | "cancelled";

export type BootstrapFailureCode =
  | "unsupported-platform"
  | "insufficient-space"
  | "download-failed"
  | "verify-failed"
  | "extract-failed"
  | "register-path-failed"
  | "reprobe-failed"
  | "cancelled";

export interface BootstrapFailure {
  phase: BootstrapPhase;
  code: BootstrapFailureCode;
  detail: string;
}

export interface BootstrapTarget {
  platform: string;
  file: string;
  sha256: string;
  bytes: number;
  archive: string;
}

export interface BootstrapPlan {
  version: string;
  windows: boolean;
  arch: string | null;
  platform: string | null;
  file: string | null;
  sha256: string | null;
  bytes: number | null;
  archive: string | null;
  sources: string[];
  fallbackFile: string | null;
  minNodeMajor: number;
}

export interface BootstrapState {
  phase: BootstrapPhase;
  active: boolean;
  version: string;
  platform?: string | null;
  file?: string | null;
  sourceUrl?: string | null;
  sha256?: string | null;
  bytes?: number | null;
  targets?: BootstrapTarget[];
  targetIndex?: number;
  sourceIndex?: number;
  attemptIndex?: number;
  sources?: string[];
  tools?: string[];
  runId?: string | null;
  cachePath?: string | null;
  tmpDir?: string | null;
  extractIndex?: number;
  extractError?: string | null;
  alreadyReady?: boolean;
  detectedVersion?: string | null;
  placedVersion?: string | null;
  previousVersion?: string | null;
  registered?: string[];
  cleanupPending?: string[];
  removedAt?: number;
  startedAt?: number;
  finishedAt?: number;
  error?: BootstrapFailure | null;
  seq?: number;
}

// ==================== Skills 管理域 ====================

export interface SkillFile {
  path: string;
  hash: string | null;
}

export type DistributionStatus = "none" | "distributed" | "stale";

export interface SkillDistribution {
  status: DistributionStatus;
  missingFiles: string[];
  staleFiles: string[];
}

export interface SkillEntry {
  dir: string;
  path: string;
  name: string;
  description: string | null;
  allowedTools: string | null;
  files: SkillFile[];
  hash: string;
  error: string | null;
  distribution: Record<string, SkillDistribution>;
}

export interface SkillDeleteResult {
  ok: boolean;
  dir: string;
  name: string;
  libraryRemoved: boolean;
  targets: string[];
  error: string | null;
  at: number;
}

export interface SkillsDomainState {
  status: "idle" | "scanning" | "ready" | "error";
  error: string | null;
  scannedAt: number | null;
  scanStartedAt?: number | null;
  libraryRoot: string;
  importing: boolean;
  deleting?: string | null;
  skills: SkillEntry[];
  targets: Record<string, { root: string; exists: boolean }>;
  github: {
    last: {
      ok: boolean;
      installed: string[];
      skippedFiles: number;
      skipped: string[];
      error: string | null;
      at: number;
    } | null;
  };
  import: {
    last: {
      ok: boolean;
      name: string;
      fileCount: number;
      error: string | null;
      at: number;
    } | null;
  };
  delete?: {
    last: SkillDeleteResult | null;
  };
}

export interface SkillDetail {
  dir: string;
  name: string;
  description: string | null;
  allowedTools: string | null;
  content: string;
}

export interface GithubInstallResult {
  installed: boolean;
  names?: string[];
  skippedFiles?: number;
  skipped?: string[];
  error?: string;
  exists?: string[];
}

export interface SkillSearchHit {
  id: string;
  name: string;
  source: string;
  skillId: string;
  installs: number;
  installable: boolean;
  install: string;
  url: string;
}

export interface SkillSearchResponse {
  query: string;
  results: SkillSearchHit[];
  exactCount: number;
  fallback: boolean;
  error: string | null;
}

export interface ImportSkillResult {
  picked: boolean;
  auth?: boolean;
  path?: string;
  name?: string;
  exists?: boolean;
}

// ==================== 供应商管理域 ====================

export type ApiStyle = "openai" | "anthropic" | "gemini" | "custom";

export type ProviderTarget = string;

export interface ProviderPreset {
  id: number;
  name: string;
  baseUrl: string;
  apiStyle: ApiStyle;
  models: string[];
  modelsUrl: string;
  keyMask: string;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ClaudeEnvView {
  env: {
    baseUrl: string | null;
    model: string | null;
    authTokenMask: string | null;
  };
  bridge: {
    providerConfigSh: boolean;
    anthropicBridgeMjs: boolean;
  };
}

export interface CodexConfigView {
  model: string | null;
  modelProvider: string | null;
  providers: string[];
  missing?: boolean;
  denied?: boolean;
}

export interface ImportProvidersResult {
  created: string[];
  skipped: string[];
  keys: Record<string, string>;
}

export interface SavePresetResult {
  saved: boolean;
  nameExists?: boolean;
}

export type ApplyTargetReason =
  | "noModels"
  | "writeFailed"
  | "bridgeConflict"
  | "unsupportedDialect"
  | "invalidEnvKey";

export interface ApplyTargetResult {
  target: ProviderTarget;
  ok: boolean;
  files: string[];
  reason: ApplyTargetReason | null;
  bridges?: string[];
  error?: string | null;
}

export interface ApplyProviderResult {
  applied: boolean;
  targets?: ProviderTarget[];
  results?: ApplyTargetResult[];
  files?: string[];
  bridgeConflict?: boolean;
  bridges?: string[];
  error?: string | null;
}

export interface FetchModelsResult {
  models: string[];
  url: string;
  count: number;
}

export interface ApplyKeySpec {
  kind: "inline" | "stored" | "source" | "none";
  value?: string;
  cli?: string;
  provider?: string;
}

export interface ProvidersDomainState {
  presets: ProviderPreset[];
  claude: ClaudeEnvView;
  codex: CodexConfigView;
  import: {
    last: {
      ok: boolean;
      created: string[];
      skipped: string[];
      keys: Record<string, string>;
      error: string | null;
      at: number;
    } | null;
  };
  apply: {
    last: {
      ok: boolean;
      preset: string | null;
      target: ProviderTarget | null;
      targets: ProviderTarget[];
      results: ApplyTargetResult[];
      files: string[];
      keyMode: string;
      keyLen: number | null;
      error: string | null;
      at: number;
    } | null;
  };
}

// ==================== 配置备份 / 还原域 ====================

export type BackupItemKind = "settings" | "providers" | "mcp" | "skills" | "plugins";

export interface BackupAgentPlan {
  id: CliId;
  displayName: string;
  available: boolean;
  kinds: BackupItemKind[];
  paths: string[];
}

export interface BackupLastResult {
  ok: boolean;
  path: string | null;
  bytes: number | null;
  finishedAt: number | null;
  agents: string[];
  itemCount: number;
  error: string | null;
}

export interface BackupPlan {
  defaultDir: string;
  agents: BackupAgentPlan[];
  shared: {
    available: boolean;
    kinds: BackupItemKind[];
    paths: string[];
  };
  presetCount: number;
  last: BackupLastResult | null;
}

export interface RunBackupResult {
  ok: boolean;
  path: string;
  bytes: number;
  agents: string[];
  itemCount: number;
}

export type RestoreInstallState = "installed" | "not-installed" | "unknown";

export interface RestoreAgentPlan {
  id: CliId;
  displayName: string;
  installed: boolean;
  installState: RestoreInstallState;
  restorable: boolean;
  kinds: BackupItemKind[];
  fileCount: number;
  missingCount: number;
  skipReason: "not-installed" | "unknown-install" | "missing-files" | null;
}

export interface RestoreSharedPlan {
  available: boolean;
  restorable: boolean;
  kinds: BackupItemKind[];
  pathCount: number;
}

export interface RestorePlan {
  archive: string;
  bytes: number;
  createdAt: number;
  createdAtUtc: string;
  sourcePlatform: string;
  crossPlatform: boolean;
  agents: RestoreAgentPlan[];
  unknownAgents: string[];
  shared: RestoreSharedPlan;
  presetCount: number;
  restorableCount: number;
}

export interface RestoreLastResult {
  ok: boolean;
  archive: string | null;
  restoredAgents: string[];
  skippedAgents: { id: string; reason: string }[];
  itemCount: number;
  presetCount: number;
  finishedAt: number | null;
  error: string | null;
}

export interface RestorePlanResponse {
  plan: RestorePlan | null;
  last: RestoreLastResult | null;
}

export interface RunRestoreResult {
  ok: boolean;
  archive: string;
  restoredAgents: string[];
  skippedAgents: { id: string; reason: string }[];
  itemCount: number;
  presetCount: number;
  last: RestoreLastResult;
}

// ==================== 使用统计与会话日志域 ====================

export type AdapterErrorCode = "sqlite3-missing" | "db-missing" | "query-failed";

export interface UsageAdapterStat {
  files: number;
  parsed: number;
  skipped: number;
  sessions: number;
  error: AdapterErrorCode | null;
}

export interface UsageDomainState {
  status: "idle" | "syncing" | "ok" | "error" | "auth-required";
  error: string | null;
  syncedAt: number | null;
  authGranted: boolean;
  home: string;
  adapters: Record<string, UsageAdapterStat>;
  sources: UsageSource[];
  activeSessions?: Partial<Record<string, { project: string | null; session_id: string } | null>>;
}

export interface UsageSourcePath {
  path: string;
  removable: boolean;
}

export interface UsageSource {
  name: string;
  paths: UsageSourcePath[];
  builtin: boolean;
  kind?: "jsonl" | "sqlite";
  scan?: UsageAdapterStat;
}

export interface UsageSessionRow {
  id: number;
  adapter: CliId;
  cli_session_id: string;
  project: string | null;
  title: string | null;
  started_at: number | null;
  ended_at: number | null;
  duration_ms: number | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  tokens_reasoning: number;
  cost_total: number | null;
  active?: boolean;
  source_path?: string | null;
}

export interface MeasureRow {
  sessions: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  tokens_reasoning: number;
  duration_ms: number;
  cost_total: number | null;
}

export interface UsageTotalRow extends MeasureRow {
  active_days: number;
  projects: number;
  models: number;
  first_at: number | null;
  last_at: number | null;
}

export interface DayStatRow extends MeasureRow {
  day: string;
}

export interface CliStatRow extends MeasureRow {
  adapter: string;
  last_at: number | null;
}

export interface ProjectStatRow extends MeasureRow {
  project: string | null;
  last_at: number | null;
}

export interface ModelStatRow {
  model: string;
  sessions: number;
  messages: number;
  tokens_in: number;
  tokens_out: number;
  tokens_cache_read: number;
  tokens_cache_write: number;
  tokens_reasoning: number;
}

export interface HourCell {
  dow: number;
  hour: number;
  sessions: number;
  tokens: number;
}

export interface UsageStats {
  window: { days: number; now: number };
  total: UsageTotalRow;
  byDay: DayStatRow[];
  byCli: CliStatRow[];
  byProject: ProjectStatRow[];
  byModel: ModelStatRow[];
  byHour: HourCell[];
}

export type StatsMetric =
  | "tokens"
  | "tokens_in"
  | "tokens_out"
  | "tokens_cache_read"
  | "tokens_cache_write"
  | "tokens_reasoning"
  | "sessions"
  | "cost_total"
  | "duration_ms";

export interface UsageSessionPage {
  sessions: UsageSessionRow[];
  total: number;
  offset: number;
  limit: number;
}

export interface NormalizedEventView {
  ts: number | null;
  role: "user" | "assistant" | "thinking" | "tool" | "system";
  text: string;
  model: string | null;
  error?: boolean;
  toolUseId?: string | null;
  tokens: {
    input: number;
    output: number;
    cacheRead: number;
    cacheWrite: number;
    reasoning: number;
  } | null;
}

export interface UsageSessionDetail {
  session: UsageSessionRow;
  events: NormalizedEventView[];
  eventsTruncated: boolean;
  raw: string[];
  rawTruncated: boolean;
  skippedLines: number;
}

export interface ResumeCommandInfo {
  command: string;
  binary: string;
  displayName: string;
}