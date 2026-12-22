/**
 * 项目 / 运行 / 文件域前端类型（与 Rust 命令 wire 形状同构）。
 */

export interface ProjectView {
  id: string;
  environment: string;
  wslDistro: string | null;
  workingDir: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  activeRuns: number;
  runCount: number;
  lastActivityAt: string | null;
  lastAgentId: string | null;
}

export interface RunView {
  id: string;
  projectId: string | null;
  configId: string;
  agentId: string | null;
  agentSessionId: string | null;
  title: string | null;
  name: string;
  status: string;
  launchMode: "terminal" | "structured";
  adapterName: string | null;
  adapterVersion: string | null;
  failureCode: string | null;
  failureSummary: string | null;
  model: string | null;
  createdAt: string;
  startedAt: string | null;
  stoppedAt: string | null;
  updatedAt: string;
  active: boolean;
  truncated: boolean;
  bridgeSeenAt: string | null;
  bridgeConnected: boolean;
}

export interface AgentEntry {
  id: string;
  displayName: string;
  binary: string;
  readiness: "ready" | "missing" | "unknown";
}

export interface ProjectDraft {
  environment: string;
  workingDir: string;
  name?: string;
  wslDistro?: string;
}

export interface CreateProjectResult {
  project: ProjectView;
  created: boolean;
  authGranted?: boolean;
}

export interface ProjectFileNode {
  name: string;
  type: "file" | "folder";
  path: string;
  children?: ProjectFileNode[];
  expanded?: boolean;
  loading?: boolean;
}

export interface GitCommit {
  hash: string;
  shortHash: string;
  parents: string[];
  author: string;
  email: string;
  date: string;
  refs: string[];
  subject: string;
}

export interface FileContent {
  content: string;
  fileName: string;
}

export interface FileDiffLine {
  type: "added" | "removed" | "context";
  content: string;
  oldLineNo: number | null;
  newLineNo: number | null;
}

export interface FileDiff {
  isGitRepo: boolean;
  fileName: string;
  binary: boolean;
  empty: boolean;
  truncated: boolean;
  lines: FileDiffLine[];
}
/** 打开中的文件标签（多标签文件区） */
export interface FileTab {
  path: string;
  name: string;
}

/** 代码查看设置（只保留 NSH Editor 真实可承载的项；主题色板由平台固定） */
export interface CodeSettings {
  fontSize: number;
  tabSize: number;
  wordWrap: boolean;
  lineNumbers: boolean;
  /** 字体族：editor = 编辑器默认等宽，system = 系统等宽 */
  fontFamily: "editor" | "system";
}

/** 符号大纲节点（后端扁平数组 + 深度缩进） */
export interface OutlineSymbol {
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
  depth: number;
  parentIndex: number | null;
}

export interface CodeOutline {
  lang: string;
  supported: boolean;
  reason: string | null;
  truncated: boolean;
  symbols: OutlineSymbol[];
}

export interface DefinitionCandidate {
  path: string;
  line: number;
  column: number;
  name: string;
  kind: string;
  snippet: string;
}

export interface DefinitionResult {
  status: "found" | "ambiguous" | "not-found" | string;
  word: string | null;
  candidates: DefinitionCandidate[];
  truncated: boolean;
}

/** 结构化运行（ACP）诊断只读摘要 */
export interface RunDiagnostics {
  runId: string;
  launchMode: string;
  agentId: string | null;
  adapterName: string | null;
  adapterVersion: string | null;
  agentSessionId: string | null;
  sidecarRunId: string | null;
  failureCode: string | null;
  failureSummary: string | null;
  logPath: string | null;
  logTail: string;
}