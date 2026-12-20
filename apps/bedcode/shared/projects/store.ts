/**
 * 项目 / 运行 / 文件浏览域共享 store（桌面 / 移动共用）。
 *
 * 项目与运行来自 `project.*` / `run.*` 命令；文件树单层懒加载，文件内容只读
 * 且由后端做 2 MB / 二进制校验。前端不直连文件或网络原语。
 */
import { signal } from "nsh";
import { describeHostError, type HostBridge } from "../../../../shared/nsh-sdk/index";
import type { Translate } from "../i18n";
import type { CommandAdapter } from "../platform/commands";
import type {
  AgentEntry,
  CreateProjectResult,
  FileContent,
  FileDiff,
  GitCommit,
  ProjectDraft,
  ProjectFileNode,
  ProjectView,
  RunView,
} from "./types";

export const PROJECT_FILE_EXCLUDES = ["node_modules", "target", ".git", "dist", "build"];
export const PROJECT_GIT_LIMIT = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

function toProjectFileNode(raw: unknown): ProjectFileNode {
  const record = isRecord(raw) ? raw : {};
  const isFolder = record.nodeType === "folder";
  return {
    name: typeof record.name === "string" ? record.name : "",
    type: isFolder ? "folder" : "file",
    path:
      typeof record.path === "string" ? record.path.replace(/\\/g, "/") : "",
    children: Array.isArray(record.children)
      ? record.children.map(toProjectFileNode)
      : undefined,
    expanded: isFolder ? false : undefined,
  };
}

function toGitCommit(raw: unknown): GitCommit | null {
  if (!isRecord(raw)) return null;
  const hash = typeof raw.hash === "string" ? raw.hash : "";
  if (!hash) return null;
  return {
    hash,
    shortHash:
      typeof raw.shortHash === "string" && raw.shortHash
        ? raw.shortHash
        : hash.slice(0, 7),
    parents: Array.isArray(raw.parents)
      ? raw.parents.filter((value): value is string => typeof value === "string" && !!value)
      : [],
    author: typeof raw.author === "string" ? raw.author : "",
    email: typeof raw.email === "string" ? raw.email : "",
    date: typeof raw.date === "string" ? raw.date : "",
    refs: Array.isArray(raw.refs)
      ? raw.refs.filter((value): value is string => typeof value === "string" && !!value)
      : [],
    subject: typeof raw.subject === "string" ? raw.subject : "",
  };
}

export function normalizeRunStatus(status: unknown): string {
  if (typeof status === "string" && status) return status;
  if (isRecord(status) && "error" in status) return "error";
  return "idle";
}

export function isLiveRun(status: string): boolean {
  return status !== "stopped" && status !== "error";
}

export function envBadge(environment: string | null | undefined): string {
  const value = (environment ?? "").toLowerCase();
  if (value === "wsl2") return "wsl2";
  if (value === "linux") return "linux";
  return "win";
}

export function relativeTimeSpec(
  iso: string | null | undefined,
  nowMs: number,
): { key: string; params: Record<string, number> } | null {
  if (!iso) return null;
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - at) / 1000));
  if (diffSec < 60) return { key: "project.time.justNow", params: {} };
  if (diffSec < 3600) {
    return { key: "project.time.minutesAgo", params: { n: Math.floor(diffSec / 60) } };
  }
  if (diffSec < 86_400) {
    return { key: "project.time.hoursAgo", params: { n: Math.floor(diffSec / 3600) } };
  }
  return { key: "project.time.daysAgo", params: { n: Math.floor(diffSec / 86_400) } };
}

/** 文件名 / 扩展名 → NSH Editor 语言（文件树图标同注册表口径）。 */
const LANGUAGE_BY_EXT: Record<string, string> = {
  rs: "rust",
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  go: "go",
  java: "java",
  kt: "kotlin",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  hpp: "cpp",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  swift: "swift",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  fish: "fish",
  ps1: "powershell",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  less: "less",
  json: "json",
  jsonc: "jsonc",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  xml: "xml",
  md: "markdown",
  markdown: "markdown",
  sql: "sql",
  graphql: "graphql",
  vue: "vue",
  svelte: "svelte",
  dockerfile: "dockerfile",
  makefile: "makefile",
  cmake: "cmake",
};

const LANGUAGE_BY_NAME: Record<string, string> = {
  Dockerfile: "dockerfile",
  Makefile: "makefile",
  "CMakeLists.txt": "cmake",
  ".gitignore": "plaintext",
  ".env": "plaintext",
};

export function languageForPath(path: string): string {
  const name = path.split("/").pop() ?? path;
  if (LANGUAGE_BY_NAME[name]) return LANGUAGE_BY_NAME[name]!;
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return LANGUAGE_BY_EXT[ext] ?? "plaintext";
}

export function isMarkdownPath(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export interface ProjectsStoreOptions {
  bridge: HostBridge;
  commands: CommandAdapter;
  t: Translate;
}

export function createProjectsStore({ bridge, commands, t }: ProjectsStoreOptions) {
  const projects = signal<ProjectView[]>([]);
  const project = signal<ProjectView | null>(null);
  const runs = signal<RunView[]>([]);
  const agents = signal<AgentEntry[]>([]);
  const projectsLoading = signal(true);
  const projectsError = signal<string | null>(null);
  const runsLoading = signal(false);

  const tree = signal<ProjectFileNode[]>([]);
  const treeLoading = signal(false);
  const treeError = signal<string | null>(null);
  const treeLoaded = signal(false);
  /** 展开态按路径独立存放：节点对象不在渲染间共享可变状态。 */
  const expandedPaths = signal<Record<string, boolean>>({});

  const fileContent = signal<FileContent | null>(null);
  const fileLoading = signal(false);
  const fileError = signal<string | null>(null);
  const fileDiff = signal<FileDiff | null>(null);
  const diffLoading = signal(false);
  const diffError = signal<string | null>(null);

  const gitCommits = signal<GitCommit[]>([]);
  const gitRepo = signal(true);
  const gitBranch = signal("");
  const gitTruncated = signal(false);
  const gitLoading = signal(false);
  const gitLoaded = signal(false);
  const gitError = signal<string | null>(null);

  let treeSeq = 0;
  let fileSeq = 0;
  let gitSeq = 0;

  async function loadProjects(): Promise<void> {
    projectsLoading.set(true);
    projectsError.set(null);
    try {
      const raw = await commands.invoke<{ projects?: ProjectView[] }>("project.list", {});
      projects.set(Array.isArray(raw?.projects) ? raw.projects! : []);
    } catch (e) {
      projectsError.set(describeHostError(e));
      projects.set([]);
    } finally {
      projectsLoading.set(false);
    }
  }

  async function loadProject(id: string): Promise<ProjectView | null> {
    try {
      const raw = await commands.invoke<ProjectView | null>("project.get", { id });
      project.set(raw ?? null);
      return raw ?? null;
    } catch (e) {
      project.set(null);
      throw e;
    }
  }

  async function loadRuns(projectId?: string): Promise<void> {
    runsLoading.set(true);
    try {
      const raw = await commands.invoke<{ runs?: RunView[] }>(
        "run.list",
        projectId === undefined ? {} : { projectId },
      );
      const list = Array.isArray(raw?.runs) ? raw.runs! : [];
      runs.set(list.map((run) => ({ ...run, status: normalizeRunStatus(run.status) })));
    } catch (e) {
      runs.set([]);
      console.error("[BedCode] run.list failed", e);
    } finally {
      runsLoading.set(false);
    }
  }

  async function loadAgents(): Promise<void> {
    try {
      const listed = await commands.invoke<{
        agents?: Array<{ id?: string; displayName?: string; binary?: string }>;
      }>("agent.list-agents", {});
      let clis: Record<string, { status?: string }> = {};
      if (!commands.mobile) {
        try {
          const detection = await commands.invoke<{
            state?: { clis?: Record<string, { status?: string }> };
          }>("agent.get-state", {});
          clis = detection?.state?.clis ?? {};
        } catch {
          clis = {};
        }
      }
      agents.set(
        (listed?.agents ?? [])
          .filter((agent): agent is { id: string; displayName?: string; binary?: string } =>
            typeof agent?.id === "string" && !!agent.id,
          )
          .map((agent) => ({
            id: agent.id,
            displayName: agent.displayName || agent.id,
            binary: agent.binary || agent.id,
            readiness:
              clis[agent.id]?.status === "ok"
                ? "ready"
                : clis[agent.id]?.status === "not-installed"
                  ? "missing"
                  : "unknown",
          })),
      );
    } catch (e) {
      agents.set([]);
      console.error("[BedCode] agent list failed", e);
    }
  }

  async function loadWorkbench(projectId: string): Promise<void> {
    if (commands.mobile) {
      // 移动端项目只读：项目详情来自列表快照（移动命令面没有 project.get）。
      if (projects().length === 0) await loadProjects();
      project.set(projects().find((item) => item.id === projectId) ?? null);
      await Promise.all([loadRuns(projectId), loadAgents()]);
      return;
    }
    await Promise.all([loadProject(projectId), loadRuns(projectId), loadAgents()]);
  }

  async function createProject(draft: ProjectDraft): Promise<CreateProjectResult> {
    const raw = await commands.invoke<CreateProjectResult | null>("project.create", {
      environment: draft.environment,
      workingDir: draft.workingDir,
      name: draft.name || undefined,
      wslDistro: draft.wslDistro || undefined,
    });
    if (!raw?.project) throw new Error("project.create returned no project");
    await loadProjects();
    return raw;
  }

  async function openProject(id: string): Promise<ProjectView> {
    const raw = await commands.invoke<ProjectView | null>("project.open", { id });
    if (!raw?.id) throw new Error("project.open returned no project");
    project.set(raw);
    return raw;
  }

  async function renameProject(id: string, name: string): Promise<ProjectView> {
    const raw = await commands.invoke<ProjectView | null>("project.rename", { id, name });
    if (!raw?.id) throw new Error("project.rename returned no project");
    if (project()?.id === id) project.set(raw);
    await loadProjects();
    return raw;
  }

  async function removeProject(id: string): Promise<{ removed: boolean; runsRemoved: number }> {
    const raw = await commands.invoke<{ removed?: boolean; runsRemoved?: number }>(
      "project.remove",
      { id },
    );
    await loadProjects();
    return { removed: raw?.removed === true, runsRemoved: raw?.runsRemoved ?? 0 };
  }

  async function pickDirectory(): Promise<string | null> {
    try {
      const raw = await commands.invoke<{ picked?: boolean; path?: string }>(
        "project.pick-dir",
        {},
      );
      if (raw?.picked !== true) return null;
      return (raw.path ?? "").trim() || null;
    } catch (e) {
      console.error("[BedCode] pick-dir failed", e);
      return null;
    }
  }

  async function startRun(
    projectId: string,
    agentId: string | null,
  ): Promise<{ runId: string; name: string }> {
    const raw = await commands.invoke<{ runId?: string; name?: string } | null>("run.start", {
      projectId,
      agentId: agentId ?? "",
    });
    if (!raw?.runId) throw new Error("run.start returned no runId");
    if (!commands.mobile) await loadProject(projectId);
    await loadRuns(projectId);
    return { runId: raw.runId, name: raw.name ?? "" };
  }

  async function stopRun(runId: string, projectId: string): Promise<void> {
    await commands.invoke("session.close", { sessionId: runId });
    if (!commands.mobile) await loadProject(projectId);
    await loadRuns(projectId);
  }

  // ==================== 文件树 ====================

  async function requestChildren(projectId: string, dirPath?: string): Promise<ProjectFileNode[]> {
    const raw = await commands.invoke<{ children?: unknown[] }>("project.file-tree", {
      projectId,
      ...(dirPath ? { dirPath } : {}),
      excludeDirs: [...PROJECT_FILE_EXCLUDES],
    });
    return Array.isArray(raw?.children) ? raw.children.map(toProjectFileNode) : [];
  }

  async function loadTree(projectId: string, force = false): Promise<void> {
    if (treeLoading() && !force) return;
    if (treeLoaded() && !force) return;
    const seq = ++treeSeq;
    treeLoading.set(true);
    treeError.set(null);
    try {
      const children = await requestChildren(projectId);
      if (seq !== treeSeq) return;
      tree.set(children);
      treeLoaded.set(true);
    } catch (e) {
      if (seq !== treeSeq) return;
      tree.set([]);
      treeLoaded.set(false);
      treeError.set(describeHostError(e));
    } finally {
      if (seq === treeSeq) treeLoading.set(false);
    }
  }

  async function loadChildren(
    projectId: string,
    node: ProjectFileNode,
  ): Promise<ProjectFileNode[]> {
    if (node.children !== undefined) return node.children;
    node.loading = true;
    try {
      node.children = await requestChildren(projectId, node.path);
      return node.children;
    } catch (e) {
      node.children = undefined;
      treeError.set(describeHostError(e));
      throw e;
    } finally {
      node.loading = false;
    }
  }

  function setExpanded(path: string, open: boolean): void {
    expandedPaths.set({ ...expandedPaths(), [path]: open });
  }

  async function toggleNode(projectId: string, node: ProjectFileNode): Promise<void> {
    if (node.type !== "folder") return;
    const open = expandedPaths()[node.path] !== true;
    setExpanded(node.path, open);
    if (!open) return;
    try {
      await loadChildren(projectId, node);
      tree.set([...tree()]);
    } catch {
      setExpanded(node.path, false);
      throw new Error("load children failed");
    }
  }

  function isExpanded(path: string): boolean {
    return expandedPaths()[path] === true;
  }

  function resetTree(): void {
    treeSeq += 1;
    tree.set([]);
    treeLoading.set(false);
    treeError.set(null);
    treeLoaded.set(false);
    expandedPaths.set({});
  }

  // ==================== 文件内容 ====================

  async function loadFile(projectId: string, path: string): Promise<void> {
    const seq = ++fileSeq;
    fileLoading.set(true);
    fileError.set(null);
    fileContent.set(null);
    try {
      const raw = await commands.invoke<{ content?: unknown; fileName?: unknown } | null>(
        "project.file-content",
        { projectId, filePath: path },
      );
      if (seq !== fileSeq) return;
      if (typeof raw?.content !== "string") throw new Error("project.file-content returned no content");
      fileContent.set({
        content: raw.content,
        fileName:
          typeof raw.fileName === "string" && raw.fileName
            ? raw.fileName
            : path.split("/").pop() || path,
      });
    } catch (e) {
      if (seq !== fileSeq) return;
      fileContent.set(null);
      fileError.set(describeHostError(e));
    } finally {
      if (seq === fileSeq) fileLoading.set(false);
    }
  }

  function closeFile(): void {
    fileSeq += 1;
    fileContent.set(null);
    fileLoading.set(false);
    fileError.set(null);
  }

  async function loadDiff(projectId: string, filePath: string): Promise<void> {
    diffLoading.set(true);
    diffError.set(null);
    fileDiff.set(null);
    try {
      const raw = await commands.invoke<FileDiff | null>("project.file-diff", {
        projectId,
        filePath,
      });
      if (!raw) throw new Error("project.file-diff returned no diff");
      fileDiff.set(raw);
    } catch (e) {
      diffError.set(describeHostError(e));
    } finally {
      diffLoading.set(false);
    }
  }

  function clearDiff(): void {
    fileDiff.set(null);
    diffError.set(null);
  }

  // ==================== Git ====================

  async function loadGit(projectId: string, force = false): Promise<void> {
    if (gitLoading() && !force) return;
    if (gitLoaded() && !force) return;
    const seq = ++gitSeq;
    gitLoading.set(true);
    gitError.set(null);
    try {
      const raw = await commands.invoke<{
        isGitRepo?: unknown;
        currentBranch?: unknown;
        commits?: unknown;
        truncated?: unknown;
      } | null>("project.git-log", { projectId, limit: PROJECT_GIT_LIMIT });
      if (seq !== gitSeq) return;
      gitRepo.set(raw?.isGitRepo !== false);
      gitBranch.set(typeof raw?.currentBranch === "string" ? raw.currentBranch : "");
      gitCommits.set(
        Array.isArray(raw?.commits)
          ? raw.commits.map(toGitCommit).filter((commit): commit is GitCommit => !!commit)
          : [],
      );
      gitTruncated.set(raw?.truncated === true);
      gitLoaded.set(true);
    } catch (e) {
      if (seq !== gitSeq) return;
      gitError.set(describeHostError(e));
      gitCommits.set([]);
    } finally {
      if (seq === gitSeq) gitLoading.set(false);
    }
  }

  function reset(): void {
    project.set(null);
    runs.set([]);
    agents.set([]);
    resetTree();
    closeFile();
    gitCommits.set([]);
    gitLoaded.set(false);
    gitBranch.set("");
    gitRepo.set(true);
    gitError.set(null);
  }

  return {
    bridge,
    t,
    projects,
    project,
    runs,
    agents,
    projectsLoading,
    projectsError,
    runsLoading,
    tree,
    treeLoading,
    treeError,
    treeLoaded,
    fileContent,
    fileLoading,
    fileError,
    fileDiff,
    diffLoading,
    diffError,
    loadDiff,
    clearDiff,
    gitCommits,
    gitRepo,
    gitBranch,
    gitTruncated,
    gitLoading,
    gitLoaded,
    gitError,
    loadProjects,
    loadProject,
    loadRuns,
    loadAgents,
    loadWorkbench,
    createProject,
    openProject,
    renameProject,
    removeProject,
    pickDirectory,
    startRun,
    stopRun,
    loadTree,
    loadChildren,
    setExpanded,
    toggleNode,
    isExpanded,
    resetTree,
    loadFile,
    closeFile,
    loadGit,
    reset,
  };
}

export type ProjectsStore = ReturnType<typeof createProjectsStore>;