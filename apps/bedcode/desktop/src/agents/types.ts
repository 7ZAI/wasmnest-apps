/**
 * Agent Hub 前端类型（与 Rust 后端 wire 形状同构，camelCase）
 */

/**
 * Agent id（注册表派生的稳定字符串）。
 *
 * 内置四家只是注册项，不是类型面：新增 agent 不需要改类型；未登记的 id
 * 由后端 `list-agents` 提供展示名，前端用通用占位渲染（不丢行）。
 */
export type CliId = string

/** 单个 agent 的能力（guest `list-agents` 派生；默认关闭） */
export interface AgentCapabilities {
  install: boolean
  provider: boolean
  skills: boolean
  usage: boolean
}

/** `agent.list-agents` 返回的单条 agent 描述（顺序即展示顺序） */
export interface AgentDescriptor {
  id: CliId
  displayName: string
  /** 会话启动 command 字段取值（登录 shell 内按 PATH 解析；缺省 = id） */
  binary: string
  capabilities: AgentCapabilities
}

/**
 * 探测项状态（三态语义，guest detect.rs 同构）
 *
 * - `idle`：未探测
 * - `detecting`：探测进行中
 * - `ok`：探测成功且确认存在（已装）
 * - `not-installed`：探测成功且确认不存在（可点安装）
 * - `unavailable`：探测**没有结论**（进程失败 / 超时 / 输出不可解析）——只能
 *   重试检测，**不得**显示成「未安装」（那会让用户以为没装、进而重复安装）
 */
export type DetectStatus = 'idle' | 'detecting' | 'ok' | 'not-installed' | 'unavailable'

/** 单个 CLI 的探测结果（guest detect.rs 同构） */
export interface CliDetectInfo {
  installed: boolean | null
  version: string | null
  method: 'npm-global' | 'native' | 'standalone' | 'unknown'
  paths: string[]
  dual: boolean
  /**
   * 非 hub 自持 prefix 下的并存副本（guest 标注）：安装/更新/卸载只作用于
   * hub 管理的那份，外部副本不会被改动。旧 guest 载荷可缺该字段。
   */
  external?: CliExternalInstall[]
  status: DetectStatus
  error: string | null
}

/** 外部并存副本（`cleanup` 为可复制的清理命令；null = 需手动处理） */
export interface CliExternalInstall {
  path: string
  cleanup: string | null
}

/** 开发环境采集（系统平台 + node/npm/pnpm 版本 + 当前 registry） */
export interface EnvInfo {
  /** 宿主平台名（std::env::consts::OS 值域：linux / windows / macos / …） */
  os: string | null
  node: string | null
  npm: string | null
  pnpm: string | null
  registry: string | null
  /** Python 版本（如 python3 --version 输出） */
  python: string | null
  /** 系统架构（uname -m / %PROCESSOR_ARCHITECTURE%） */
  arch: string | null
  /** 系统版本详情（uname -sr / Windows ver 输出） */
  osVersion: string | null
  /** 当前 shell（$SHELL / %COMSPEC%） */
  shell: string | null
}

/** 探测状态（host-storage 持久化 + `plugin:bedcode:detection` 事件推送的完整形状） */
export interface AgentHubState {
  authGranted: boolean
  envStatus: DetectStatus
  envError?: string | null
  env: EnvInfo | null
  clis: Record<string, CliDetectInfo>
  /** 状态推送序号（探测期间多次推送全量状态，前端按序过滤乱序旧事件） */
  seq?: number
}

/** 面板分区（变体 B：顶部 pill 六段） */
export type HubTab = 'overview' | 'install' | 'skills' | 'providers' | 'stats' | 'logs'

// ==================== 安装/更新与镜像域（票据 03，guest install.rs 同构） ====================

/** 换源目标：候选源 URL（内置白名单 + 用户自定义，guest 端校验） */
export type MirrorTarget = string

/** 单个源测速结果（guest 端按耗时升序，最多前 10） */
export interface MirrorSourceSpeed {
  id: string
  url: string
  ms: number | null
  reachable: boolean
  /** 不可达原因：`denied`（授权被拒）/ `invalid`（地址非法）/ `unreachable`（网络） */
  reason?: string | null
}

/** npm 源测速状态（多源列表，推荐 = 最快可达源） */
export interface SpeedTestState {
  status: 'idle' | 'testing' | 'ok' | 'error'
  sources: MirrorSourceSpeed[]
  recommend: string | null
  error: string | null
  /** 非阻断提示（如批量授权触顶导致部分记录未落账） */
  notice?: string | null
  testedAt: number | null
}

/** 用户自定义源（前端可增删，测速/换源白名单一并纳入） */
export interface CustomMirrorSource {
  id: string
  url: string
  addedAt?: number | null
}

/** ~/.npmrc 持久换源状态（文件内容不回传，仅 registry 值与备份标记） */
export interface NpmrcState {
  backupExists: boolean
  fileRegistry: string | null
  appliedAt?: number | null
  restoredAt?: number | null
}

/** 单家 CLI 的最新版本检查结果（outdated 由 guest 端比较） */
export interface CliUpdateInfo {
  latest: string | null
  outdated: boolean | null
  checkedAt: number | null
  error: string | null
}

/** 在途安装/更新/卸载 run */
export interface ActiveRun {
  runId: string
  cli: CliId
  action: 'install' | 'update' | 'uninstall'
  command: string
  useMirror: boolean
  startedAt: number
  cancelRequested: boolean
}

/** 最近一次安装/更新/卸载终态（output 为尾部截断后的回显） */
export interface LastRun {
  cli: CliId
  action: 'install' | 'update' | 'uninstall'
  command: string | null
  ok: boolean
  cancelled: boolean
  exitCode: number | null
  timedOut: boolean
  error: string | null
  output: string | null
  finishedAt: number
}

/** 安装域复合状态（host-storage `install` 键 + `plugin:bedcode:install` 事件载荷） */
export interface InstallDomainState {
  active: ActiveRun | null
  last: LastRun | null
  updates: Record<string, CliUpdateInfo | null>
  mirror: {
    speed: SpeedTestState
    npmrc: NpmrcState
    /** 用户自定义源（add-custom-source / remove-custom-source 维护） */
    customSources?: CustomMirrorSource[]
  }
}

/** get-run-output 轮询返回（running 为在途尾部输出，终态回放 last） */
export interface RunOutput {
  status: 'idle' | 'running' | 'ok' | 'error' | 'cancelled'
  cli?: CliId
  action?: 'install' | 'update' | 'uninstall'
  command?: string | null
  output: string | null
}

// ==================== Node.js 环境引导域（P2/P3，guest env/ 同构） ====================

/** 引导阶段（wire 字符串与 guest `Phase::as_str` 一致） */
export type BootstrapPhase =
  | 'idle'
  | 'preflight'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'registering'
  | 'reprobing'
  | 'done'
  | 'failed'
  | 'cancelled'

/** 失败码（guest `Code::as_str`；前端映射到 `hub.boot.failed.*` 文案） */
export type BootstrapFailureCode =
  | 'unsupported-platform'
  | 'insufficient-space'
  | 'download-failed'
  | 'verify-failed'
  | 'extract-failed'
  | 'register-path-failed'
  | 'reprobe-failed'
  | 'cancelled'

/** 一次失败的完整描述（阶段 + 码 + 原始输出尾部，detail 只进「详情」折叠区） */
export interface BootstrapFailure {
  phase: BootstrapPhase
  code: BootstrapFailureCode
  detail: string
}

/** 单个目标平台的产物（确认弹窗展示用） */
export interface BootstrapTarget {
  platform: string
  file: string
  sha256: string
  bytes: number
  archive: string
}

/** `get-bootstrap-state` 附带的计划（不启动流水线；架构来自已完成的探测） */
export interface BootstrapPlan {
  version: string
  windows: boolean
  arch: string | null
  platform: string | null
  file: string | null
  sha256: string | null
  bytes: number | null
  archive: string | null
  sources: string[]
  fallbackFile: string | null
  minNodeMajor: number
}

/** 引导域状态（host-storage `bootstrap` 键 + `plugin:bedcode:bootstrap` 事件载荷） */
export interface BootstrapState {
  phase: BootstrapPhase
  active: boolean
  version: string
  platform?: string | null
  file?: string | null
  sourceUrl?: string | null
  sha256?: string | null
  bytes?: number | null
  targets?: BootstrapTarget[]
  targetIndex?: number
  sourceIndex?: number
  attemptIndex?: number
  sources?: string[]
  tools?: string[]
  runId?: string | null
  cachePath?: string | null
  tmpDir?: string | null
  extractIndex?: number
  extractError?: string | null
  /** 已有可用 node（≥ minNodeMajor）：不下载、不改 PATH，直接 done */
  alreadyReady?: boolean
  detectedVersion?: string | null
  /** 本插件落位过的版本（null = 没装过；旧于 `version` 即可升级） */
  placedVersion?: string | null
  /** 升级时要清理的旧版本（非升级为 null） */
  previousVersion?: string | null
  /** 已登记进用户 PATH 的精确条目（升级 / 移除据此只摘自己的） */
  registered?: string[]
  /**
   * 删不掉的旧目录（文件占用 / 杀软）：只影响文案，不阻塞后续操作。
   * 非空时界面提示「重启应用后再清理」，不得谎报已清理干净。
   */
  cleanupPending?: string[]
  /** 最近一次移除环境的时间戳（0 = 从未移除） */
  removedAt?: number
  startedAt?: number
  finishedAt?: number
  error?: BootstrapFailure | null
  seq?: number
}

// ==================== Skills 管理域（票据 04，guest skills.rs 同构） ====================

/** 单个 skill 库内文件（hash 为 FNV-1a hex；binary 文件 hash 为 null，分发按存在性比对） */
export interface SkillFile {
  path: string
  hash: string | null
}

/** 单分发目标的同步状态：none=未分发 distributed=全同步 stale=有缺失/落后 */
export type DistributionStatus = 'none' | 'distributed' | 'stale'

/** 单分发目标状态（missingFiles/staleFiles 为相对库内路径） */
export interface SkillDistribution {
  status: DistributionStatus
  missingFiles: string[]
  staleFiles: string[]
}

/** 规范库内单个 skill（guest skills.rs 同构） */
export interface SkillEntry {
  dir: string
  path: string
  name: string
  description: string | null
  allowedTools: string | null
  files: SkillFile[]
  hash: string
  error: string | null
  distribution: Record<string, SkillDistribution>
}

/** 最近一次删除 / 卸载的结果（guest 回灌；targets 为已清理的副本目标名） */
export interface SkillDeleteResult {
  ok: boolean
  dir: string
  name: string
  /** 规范库目录是否已消失 */
  libraryRemoved: boolean
  /** 已清理的分发副本目标（不含规范库） */
  targets: string[]
  error: string | null
  at: number
}

/** Skills 域复合状态（host-storage `skills` 键 + `plugin:bedcode:skills` 事件载荷） */
export interface SkillsDomainState {
  status: 'idle' | 'scanning' | 'ready' | 'error'
  error: string | null
  scannedAt: number | null
  /** 扫描启动 / 回灌心跳时间（epoch ms）；失活判定与前端对账共用 */
  scanStartedAt?: number | null
  libraryRoot: string
  importing: boolean
  /** 正在删除的 skill 目录名（异步命令，完成后回灌 null） */
  deleting?: string | null
  skills: SkillEntry[]
  targets: Record<string, { root: string; exists: boolean }>
  github: {
    last: {
      ok: boolean
      installed: string[]
      skippedFiles: number
      skipped: string[]
      error: string | null
      at: number
    } | null
  }
  import: {
    last: {
      ok: boolean
      name: string
      fileCount: number
      error: string | null
      at: number
    } | null
  }
  delete?: {
    last: SkillDeleteResult | null
  }
}

/** read-skill 返回（编辑器装载载荷） */
export interface SkillDetail {
  dir: string
  name: string
  description: string | null
  allowedTools: string | null
  content: string
}

/** install-github-skill 返回（exists = 待覆盖确认的同名 skill） */
export interface GithubInstallResult {
  installed: boolean
  names?: string[]
  skippedFiles?: number
  skipped?: string[]
  error?: string
  exists?: string[]
}

/** skills.sh 联网搜索单条结果（guest `agent.search-skills` 归一后的形状） */
export interface SkillSearchHit {
  /** `owner/repo/skill`（skills.sh 详情页路径） */
  id: string
  /** 展示名（frontmatter name，可能是自由文本如 `react:components`） */
  name: string
  /** `owner/repo` */
  source: string
  /** 仓库内 skill 名（sanitize 后；安装按此定位目录 / frontmatter） */
  skillId: string
  /** 安装量（可信度原始依据） */
  installs: number
  /**
   * 是否为 GitHub `owner/repo` 来源：skills.sh 还索引自定义域名来源
   *（如 `uizze.sh`），无法拼成合法 `github.com/owner/repo`，只展示不可一键安装
   */
  installable: boolean
  /** `source@skillId`（= `npx skills add` 的包选择子） */
  install: string
  /** skills.sh 详情页 */
  url: string
}

/** skills.sh 联网搜索返回（error 非空 = 网络/响应失败，不静默给空结果） */
export interface SkillSearchResponse {
  query: string
  results: SkillSearchHit[]
  /** 精确命中条数（合并前） */
  exactCount: number
  /** 精确命中不足时是否并入了逐词近似结果 */
  fallback: boolean
  error: string | null
}

/** import-skill 返回（picked/auth/exists 为交互分支信号） */
export interface ImportSkillResult {
  picked: boolean
  auth?: boolean
  path?: string
  name?: string
  exists?: boolean
}

// ==================== 供应商管理域（票据 05，guest providers.rs 同构） ====================

/** API 方言（与 chatbox ApiStyle 同构；custom 为逃生舱槽位） */
export type ApiStyle = 'openai' | 'anthropic' | 'gemini' | 'custom'

/** 应用目标（注册表 provider 能力派生；codex = 登记 provider + 设为当前模型） */
export type ProviderTarget = string

/** 供应商预设（guest provider_preset 表同构；key 只以掩码 keyMask 出现） */
export interface ProviderPreset {
  id: number
  name: string
  baseUrl: string
  apiStyle: ApiStyle
  models: string[]
  /**
   * 模型查询 URL（可空字符串 = 不查询，手动输入模型列表）
   *
   * 与 `models` 互补而非替代：查询失败 / 网关不提供 /models 时手动输入仍可用。
   */
  modelsUrl: string
  /** key 掩码（前 3 字符 + 长度；"—" 表示未存 key）。明文只存 guest 插件库 */
  keyMask: string
  /** 来源标注（如 `pi:sensenova` / `opencode:gmi`），手工创建为 null */
  notes: string | null
  createdAt: number
  updatedAt: number
}

/** claude 只读视图：settings.json env 现状（token 掩码）+ 桥接文件存在性 */
export interface ClaudeEnvView {
  env: {
    baseUrl: string | null
    model: string | null
    authTokenMask: string | null
  }
  bridge: {
    providerConfigSh: boolean
    anthropicBridgeMjs: boolean
  }
}

/**
 * codex 只读视图：`~/.codex/config.toml` 顶层键 + 已登记的 provider 名
 *
 * 应用到 codex 会切走当前 `model` / `model_provider`（codex 没有「只登记不切换」
 * 的形态），面板据此展示「当前 → 将切换为」。
 */
export interface CodexConfigView {
  model: string | null
  modelProvider: string | null
  providers: string[]
  /** 配置文件不存在（首次应用） */
  missing?: boolean
  /** 读失败/未授权（视图降级，面板不显示当前模型行） */
  denied?: boolean
}

/** 反向导入结果（keys 为预设名 → key 掩码，仅掩码形态） */
export interface ImportProvidersResult {
  created: string[]
  skipped: string[]
  keys: Record<string, string>
}

/** 保存预设结果（nameExists = 同名冲突） */
export interface SavePresetResult {
  saved: boolean
  nameExists?: boolean
}

/** 单个目标的失败分类（guest REASON_* / codex plan；界面按此查 i18n） */
export type ApplyTargetReason =
  | 'noModels'
  | 'writeFailed'
  | 'bridgeConflict'
  /** codex 专属：方言无对应写法（codex 只讲 Responses） */
  | 'unsupportedDialect'
  /** codex 专属：env 变量名非法 */
  | 'invalidEnvKey'

/** 单目标应用结果（多目标时逐个给，互不影响） */
export interface ApplyTargetResult {
  target: ProviderTarget
  ok: boolean
  files: string[]
  /** null = 成功；否则为失败分类（`noModels` = 预设无模型，写入会产生空供应商） */
  reason: ApplyTargetReason | null
  /** 桥接冲突时的文件名（仅 reason = bridgeConflict） */
  bridges?: string[]
  /** 失败原文：只进 console / guest 日志，界面用 reason 查 i18n */
  error?: string | null
}

/**
 * 应用预设返回（bridgeConflict = claude 桥接冲突，待用户确认 force）
 *
 * 多目标：一次可写多个 CLI，`results` 逐目标给结局，`applied` 只在全部成功
 * 时为 true（部分成功会同时给 results 里的失败项）。
 */
export interface ApplyProviderResult {
  applied: boolean
  targets?: ProviderTarget[]
  results?: ApplyTargetResult[]
  files?: string[]
  bridgeConflict?: boolean
  bridges?: string[]
  error?: string | null
}

/** 模型列表查询结果（guest fetch_models；不含任何凭据） */
export interface FetchModelsResult {
  models: string[]
  url: string
  count: number
}

/**
 * key 提供方式（apply 时四选一）：stored 中心库已存 / inline 现场输入 /
 * source 内存直拷 / none 保留目标既有凭据；claude 桥接确认走独立的顶层
 * force 标志，不占用 kind（guest 端 force 与 key 模式正交）
 */
export interface ApplyKeySpec {
  kind: 'inline' | 'stored' | 'source' | 'none'
  value?: string
  cli?: string
  provider?: string
}

/** 供应商域复合状态（storage `providers` 键 + `plugin:bedcode:providers` 事件载荷） */
export interface ProvidersDomainState {
  presets: ProviderPreset[]
  claude: ClaudeEnvView
  codex: CodexConfigView
  import: {
    last: {
      ok: boolean
      created: string[]
      skipped: string[]
      keys: Record<string, string>
      error: string | null
      at: number
    } | null
  }
  apply: {
    last: {
      ok: boolean
      preset: string | null
      /** 旧字段：首个目标（多目标时看 `targets`） */
      target: ProviderTarget | null
      targets: ProviderTarget[]
      results: ApplyTargetResult[]
      files: string[]
      keyMode: string
      keyLen: number | null
      error: string | null
      at: number
    } | null
  }
}

// ==================== 配置备份域（guest backup 同构） ====================

/** 备份条目分类（wire 字符串，界面文案走 i18n `hub.backup.kind.*`） */
export type BackupItemKind = 'settings' | 'providers' | 'mcp' | 'skills' | 'plugins'

/** 单个 agent 的备份范围（available=false 表示本机没有可备份的配置） */
export interface BackupAgentPlan {
  id: CliId
  displayName: string
  available: boolean
  kinds: BackupItemKind[]
  /** 家目录相对路径（仅展示，不用于前端读写） */
  paths: string[]
}

/** 上次备份结果（host-storage `backup.last`） */
export interface BackupLastResult {
  ok: boolean
  path: string | null
  bytes: number | null
  finishedAt: number | null
  agents: string[]
  itemCount: number
  error: string | null
}

/** `agent.get-backup-plan` 返回的完整计划 */
export interface BackupPlan {
  /** 默认保存目录（Downloads / Documents / 家目录） */
  defaultDir: string
  agents: BackupAgentPlan[]
  shared: {
    available: boolean
    kinds: BackupItemKind[]
    paths: string[]
  }
  /** 中心供应商预设条数（随归档导出，含明文 key） */
  presetCount: number
  last: BackupLastResult | null
}

/** `agent.run-backup` 成功回执 */
export interface RunBackupResult {
  ok: boolean
  path: string
  bytes: number
  agents: string[]
  itemCount: number
}

// ==================== 配置还原域（guest backup::restore 同构） ====================

/** 当前机器的安装判定（PATH 探测无结论时回落探测状态） */
export type RestoreInstallState = 'installed' | 'not-installed' | 'unknown'

/** 归档内一个 agent 的还原范围与跳过原因 */
export interface RestoreAgentPlan {
  id: CliId
  displayName: string
  installed: boolean
  installState: RestoreInstallState
  restorable: boolean
  kinds: BackupItemKind[]
  /** 归档清单里的文件条数 */
  fileCount: number
  /** 清单有、归档内缺失的条数（损坏或被裁剪的包） */
  missingCount: number
  /** null = 可还原；否则是显式跳过原因 */
  skipReason: 'not-installed' | 'unknown-install' | 'missing-files' | null
}

/** 备份归档中的共享技能库范围 */
export interface RestoreSharedPlan {
  available: boolean
  restorable: boolean
  kinds: BackupItemKind[]
  pathCount: number
}

/** `agent.get-restore-plan` 返回的完整还原计划 */
export interface RestorePlan {
  archive: string
  bytes: number
  createdAt: number
  createdAtUtc: string
  sourcePlatform: string
  /** 归档来源平台与当前机器不同（配置结构可能需人工复核） */
  crossPlatform: boolean
  agents: RestoreAgentPlan[]
  /** 归档含当前版本不认识的 agent（不还原，仅提示） */
  unknownAgents: string[]
  shared: RestoreSharedPlan
  /** 归档内可写回中心库的供应商预设条数 */
  presetCount: number
  /** 本次会真正还原的 agent 数（0 = 空态，禁用开始按钮） */
  restorableCount: number
}

/** 上次还原结果（host-storage `restore.last`） */
export interface RestoreLastResult {
  ok: boolean
  archive: string | null
  restoredAgents: string[]
  skippedAgents: { id: string; reason: string }[]
  itemCount: number
  presetCount: number
  finishedAt: number | null
  error: string | null
}

/** `agent.get-restore-plan` 的完整回执（archive 为空时 plan=null） */
export interface RestorePlanResponse {
  plan: RestorePlan | null
  last: RestoreLastResult | null
}

/** `agent.run-restore` 成功回执 */
export interface RunRestoreResult {
  ok: boolean
  archive: string
  restoredAgents: string[]
  skippedAgents: { id: string; reason: string }[]
  itemCount: number
  presetCount: number
  last: RestoreLastResult
}

// ==================== 使用统计与会话日志域（票据 06，guest usage.rs 同构） ====================

/**
 * 适配器降级原因（guest `usage_sqlite::SyncError::code()`，票 07）
 *
 * 机器可读 code 而非自然语言：界面文案走 i18n，日志与诊断保留原文。
 * 三种成因对用户是完全不同的动作（装 sqlite3 / 跑一次 opencode / 看日志），
 * 不可压成一句「同步失败」。
 */
export type AdapterErrorCode = 'sqlite3-missing' | 'db-missing' | 'query-failed'

/** 适配器扫描分项（files=枚举文件数 parsed=本次解析 skipped=水位未变/超限跳过） */
export interface UsageAdapterStat {
  files: number
  parsed: number
  skipped: number
  sessions: number
  /** 机器可读降级 code（null=正常；前端按此查 i18n，不直接展示原文） */
  error: AdapterErrorCode | null
}

/** 使用统计域状态（host-storage `usage` 键 + `plugin:bedcode:usage` 事件载荷） */
export interface UsageDomainState {
  status: 'idle' | 'syncing' | 'ok' | 'error' | 'auth-required'
  error: string | null
  syncedAt: number | null
  authGranted: boolean
  /** 用户主目录（项目路径 ~ 折叠展示用） */
  home: string
  adapters: Record<string, UsageAdapterStat>
  /** 日志来源清单（内置只读 + 自定义增删；含各来源扫描计数） */
  sources: UsageSource[]
  /** 正在使用的项目会话（扫描时计算：claude 读 ~/.claude.json 配置权威，
   *  其余取最新会话；键=适配器，null=无） */
  activeSessions?: Partial<Record<string, { project: string | null; session_id: string } | null>>
}

/** 日志来源条目（wire 与 list-usage-sources 返回行同构） */
export interface UsageSourcePath {
  /** 绝对路径（展示时前端折叠 ~ 前缀）；sqlite 源是库文件路径 */
  path: string
  /** 是否可移除：内置默认路径不可移除（removable=false），用户追加的目录可移除 */
  removable: boolean
}

export interface UsageSource {
  name: string
  /**
   * 该来源的全部目录（多目录：内置来源也可追加用户目录；sqlite 源是单个库文件）。
   * wire 形态为 [{ path, removable }]，guest 在 list-usage-sources 时装饰。
   */
  paths: UsageSourcePath[]
  builtin: boolean
  /**
   * 数据源形态（票 07）：jsonl = 目录下的会话文件（可添加/移除自定义目录）；
   * sqlite = 单个库文件（opencode，只读取数、不可增删）。缺省按 jsonl 处理，
   * 以兼容票 06 写入的旧状态。
   */
  kind?: 'jsonl' | 'sqlite'
  /** 扫描计数（与 adapters[name] 同源，list-usage-sources 合并注入） */
  scan?: UsageAdapterStat
}

/** 会话聚合记录（usage_session 表行，wire 为 DB 列名 snake_case） */
export interface UsageSessionRow {
  id: number
  adapter: CliId
  cli_session_id: string
  project: string | null
  title: string | null
  started_at: number | null
  ended_at: number | null
  duration_ms: number | null
  model: string | null
  tokens_in: number
  tokens_out: number
  tokens_cache_read: number
  tokens_cache_write: number
  tokens_reasoning: number
  cost_total: number | null
  /** 是否正在使用的项目会话（扫描时按配置/最新会话标记；仅列表接口注入） */
  active?: boolean
  /** 仅 read-usage-session 返回（列表接口不带）；源 JSONL 路径 */
  source_path?: string | null
}

/** 看板聚合（get-usage-stats 返回；day/cli/project/model/hour 为分组行） */
export interface UsageStats {
  /** 本次聚合实际生效的时间窗（回显入参，前端据此确认服务端真的切片了） */
  window: { days: number; now: number }
  total: UsageTotalRow
  byDay: DayStatRow[]
  byCli: CliStatRow[]
  byProject: ProjectStatRow[]
  byModel: ModelStatRow[]
  /** 7×24 节奏矩阵（dow=0 周日 … 6 周六；只含非空格） */
  byHour: HourCell[]
}

/** 汇总行：一次扫描取全部标量 + 派生维度（活跃天数 / 覆盖面 / 数据区间） */
export interface UsageTotalRow {
  sessions: number
  tokens_in: number
  tokens_out: number
  tokens_cache_read: number
  tokens_cache_write: number
  tokens_reasoning: number
  duration_ms: number
  cost_total: number | null
  /** 有 started_at 的会话落在多少个自然日 */
  active_days: number
  /** 非空 project 的去重数（不含「未知项目」桶） */
  projects: number
  /** 非空 model 的去重数（主导模型口径） */
  models: number
  first_at: number | null
  last_at: number | null
}

/**
 * 分组行的共有度量（按天 / CLI / 项目 / 模型同形状）
 *
 * 五个 token 桶互不重叠且**不含**推理：`reasoning` 是 `out` 的子集
 * （claude 的 thinking_tokens 属于 output_tokens），重复相加会放大总量。
 */
export interface MeasureRow {
  sessions: number
  tokens_in: number
  tokens_out: number
  tokens_cache_read: number
  tokens_cache_write: number
  tokens_reasoning: number
  duration_ms: number
  cost_total: number | null
}

export interface DayStatRow extends MeasureRow {
  day: string
}

export interface CliStatRow extends MeasureRow {
  adapter: string
  last_at: number | null
}

export interface ProjectStatRow extends MeasureRow {
  project: string | null
  last_at: number | null
}

/** 按模型：消息级归属（会话多模型时不按主导模型摊派） */
export interface ModelStatRow {
  model: string
  sessions: number
  messages: number
  tokens_in: number
  tokens_out: number
  tokens_cache_read: number
  tokens_cache_write: number
  tokens_reasoning: number
}

/** 节奏矩阵单格（格内度量是 token 总量，不是会话数） */
export interface HourCell {
  dow: number
  hour: number
  sessions: number
  tokens: number
}

/**
 * 看板指标（趋势图 / 排行 / 占比共用的度量选择）
 *
 * `tokens` = 输入 + 输出 + 缓存读 + 缓存写（**不含推理**，见 [`MeasureRow`]）。
 */
export type StatsMetric =
  | 'tokens'
  | 'tokens_in'
  | 'tokens_out'
  | 'tokens_cache_read'
  | 'tokens_cache_write'
  | 'tokens_reasoning'
  | 'sessions'
  | 'cost_total'
  | 'duration_ms'

// ==================== 看板图表视图模型 ====================
//
// 组件与测试共用，故放在此处而不是 SFC 内：`<script setup>` 不允许
// `export`，类型写在组件里就没法被测试 import。

/** 占比环的一段（CLI 维度；`colorIndex` 是固定身份色槽下标） */
export interface DonutSlice {
  key: string
  label: string
  value: number
  /** 固定色槽下标 0..3（与排序无关，保证同一 CLI 在所有图里同色） */
  colorIndex: number
}

/** 排行的一行（项目 / 模型维度共用；`value` 与 `valueText` 由父级按指标给出） */
export interface BarRow {
  key: string
  label: string
  /** 行首名称下的副行（消息数 / 会话数等） */
  sub?: string
  value: number
  /** 条末数值（已按指标格式化） */
  valueText: string
}

/** 会话列表分页载荷（list-usage-sessions 返回） */
export interface UsageSessionPage {
  sessions: UsageSessionRow[]
  total: number
  offset: number
  limit: number
}

/**
 * 归一事件（read-usage-session 返回行；tokens 仅助手事件携带）
 *
 * `thinking` 角色由 pi 适配器产出（assistant content 的 thinking 块独立成
 * 事件，对话还原口径对齐 pi TUI：默认折叠、弱化样式）；其余三家不产出。
 */
export interface NormalizedEventView {
  ts: number | null
  role: 'user' | 'assistant' | 'thinking' | 'tool' | 'system'
  text: string
  model: string | null
  /** 工具事件为 true（claude tool_result.is_error / pi toolResult.isError）；非工具事件缺省 */
  error?: boolean
  /** 工具事件携带的调用 id，调用与结果配对的键；非工具事件缺省 */
  toolUseId?: string | null
  tokens: {
    input: number
    output: number
    cacheRead: number
    cacheWrite: number
    reasoning: number
  } | null
}

/** 会话日志视图载荷（read-usage-session 返回） */
export interface UsageSessionDetail {
  session: UsageSessionRow
  events: NormalizedEventView[]
  eventsTruncated: boolean
  /** 原始行（SQLite 源无「原始 JSONL」概念，恒空数组且不标截断） */
  raw: string[]
  rawTruncated: boolean
  skippedLines: number
}

/**
 * 恢复命令（`agent.get-resume-command` 返回，guest 注册表派生）
 *
 * 界面只展示 / 允许微调 `command`；命令的 CLI 语法由后端适配器统一维护，
 * 前端不再维护第二份「id → resume 参数」映射。
 */
export interface ResumeCommandInfo {
  command: string
  /** agent 的启动二进制名（命令已包含，仅诊断用） */
  binary: string
  displayName: string
}
