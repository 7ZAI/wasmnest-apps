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