/**
 * 项目工作台：运行控制、多标签文件区（文件树 + 代码 / Markdown）、Git 提交图。
 *
 * 文件树单层懒加载；文件内容只读且由后端做 2 MB / 二进制校验。代码语言按文件名
 * 注册表识别并交给 NSH `Editor`；Markdown 用 `TextView` 渲染。查找、大纲、跳定义、
 * 代码查看设置与 Git 图都基于已有命令 / 纯前端计算，缺失能力显式说明不伪造。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { EditorRef } from "../ui";
import type { BedcodeStore } from "../store";
import {
  BackGlyph,
  Button,
  Card,
  ChevronGlyph,
  CodeEditor,
  DefinitionGlyph,
  DiffGlyph,
  EmptyState,
  FileTypeIcon,
  FolderGlyph,
  GitBranchGlyph,
  Hint,
  MarkdownText,
  Modal,
  Notice,
  OutlineGlyph,
  PlusGlyph,
  RefreshGlyph,
  SearchGlyph,
  SectionHeader,
  Segmented,
  SelectField,
  SettingsGlyph,
  StatusDot,
  Tag,
  TerminalGlyph,
  TextField,
  Switch,
  NumberField,
} from "../ui";
import { parseGotoLine, searchLines } from "./codeSearch";
import { layoutGitGraph } from "./gitGraph";
import { isLiveRun, isMarkdownPath, languageForPath, relativeTimeSpec } from "./store";
import type { ProjectFileNode, RunView } from "./types";

function runStatusTone(status: string): "ok" | "warn" | "bad" | "muted" {
  if (status === "running") return "ok";
  if (status === "starting" || status === "waitingInput" || status === "stopping") return "warn";
  if (status === "error") return "bad";
  return "muted";
}

function runDotTone(status: string): "ok" | "warn" | "bad" | "idle" {
  const tone = runStatusTone(status);
  return tone === "muted" ? "idle" : tone;
}

function FileTreeNode(props: {
  store: BedcodeStore;
  projectId: string;
  node: ProjectFileNode;
  depth: number;
  onOpen: (node: ProjectFileNode) => void;
}) {
  const domain = props.store.projects;
  const open = signal(domain.isExpanded(props.node.path));
  const children = signal<ProjectFileNode[]>(props.node.children ?? []);
  const loading = signal(false);

  async function toggle(): Promise<void> {
    const next = !open();
    open.set(next);
    domain.setExpanded(props.node.path, next);
    if (!next || children().length > 0) return;
    loading.set(true);
    try {
      children.set(await domain.loadChildren(props.projectId, props.node));
    } catch {
      open.set(false);
      domain.setExpanded(props.node.path, false);
    } finally {
      loading.set(false);
    }
  }

  return (
    <View>
      <Button
        size="sm"
        variant="ghost"
        justify="start"
        testID={`file-node-${props.node.path}`}
        onPress={() => {
          if (props.node.type === "folder") void toggle();
          else props.onOpen(props.node);
        }}
        class="w-full"
      >
        <View class="flex-row items-center gap-1.5" style={{ paddingLeft: props.depth * 10 }}>
          <If when={props.node.type === "folder"}>
            <ChevronGlyph direction={open() ? "down" : "right"} class="mr-0.5" />
            <FolderGlyph open={open()} class="text-muted-foreground" />
          </If>
          <If when={props.node.type === "file"}>
            <FileTypeIcon name={props.node.name} />
          </If>
          <Text class="text-xs text-foreground">{props.node.name}</Text>
          <If when={loading()}>
            <Text class="text-xs text-muted-foreground">…</Text>
          </If>
        </View>
      </Button>
      <If when={props.node.type === "folder" && open() && children().length > 0}>
        <Each of={children()} key={(child) => child.path}>
          {(child) => (
            <FileTreeNode
              store={props.store}
              projectId={props.projectId}
              node={child()}
              depth={props.depth + 1}
              onOpen={props.onOpen}
            />
          )}
        </Each>
      </If>
    </View>
  );
}

const LANE_COLORS = [
  "bg-info",
  "bg-warning",
  "bg-success",
  "bg-destructive",
  "bg-primary",
  "bg-muted-foreground",
] as const;

export function ProjectWorkbenchPage(props: { store: BedcodeStore; projectId: string }) {
  const store = props.store;
  const domain = store.projects;
  const tab = signal<"files" | "git">("files");
  const selectedAgent = signal("");
  const startError = signal<string | null>(null);
  const startBusy = signal(false);
  const preview = signal(true);
  const diffVisible = signal(false);
  const findOpen = signal(false);
  const findQuery = signal("");
  const findIndex = signal(0);
  const gotoValue = signal("");
  const outlineOpen = signal(false);
  const definitionOpen = signal(false);
  const settingsOpen = signal(false);
  const structuredRun = signal<RunView | null>(null);
  const mobile = store.isMobile;
  const WORKBENCH_STATE_KEY = `project.workbench.${props.projectId}`;

  let editor: EditorRef | null = null;

  interface WorkbenchState {
    tab?: "files" | "git";
    filePath?: string;
  }

  async function saveWorkbenchState(patch: WorkbenchState): Promise<void> {
    try {
      const current = (await store.bridge.storageGet<WorkbenchState>(WORKBENCH_STATE_KEY)) ?? {};
      await store.bridge.storageSet(WORKBENCH_STATE_KEY, { ...current, ...patch });
    } catch (e) {
      console.warn("[BedCode] workbench state save failed", e);
    }
  }

  queueMicrotask(async () => {
    void domain.loadWorkbench(props.projectId);
    if (!mobile) {
      void domain.loadTree(props.projectId, true);
      void domain.loadCodeSettings();
    }
    try {
      const saved = await store.bridge.storageGet<WorkbenchState>(WORKBENCH_STATE_KEY);
      if (saved?.tab === "git" && !mobile) {
        tab.set("git");
        void domain.loadGit(props.projectId);
      }
      if (saved?.filePath) {
        await domain.openFile(props.projectId, saved.filePath);
      }
    } catch (e) {
      console.warn("[BedCode] workbench state restore failed", e);
    }
  });

  function relative(iso: string | null | undefined): string {
    const spec = relativeTimeSpec(iso, Date.now());
    return spec ? store.t(spec.key, spec.params) : store.t("project.card.noActivity");
  }

  async function openFile(node: ProjectFileNode): Promise<void> {
    preview.set(true);
    diffVisible.set(false);
    findOpen.set(false);
    outlineOpen.set(false);
    definitionOpen.set(false);
    domain.clearDiff();
    domain.clearOutline();
    domain.clearDefinition();
    await domain.openFile(props.projectId, node.path);
    await saveWorkbenchState({ filePath: node.path });
  }

  async function switchTab(path: string): Promise<void> {
    preview.set(true);
    findOpen.set(false);
    domain.clearDiff();
    domain.clearOutline();
    domain.clearDefinition();
    await domain.activateTab(props.projectId, path);
    await saveWorkbenchState({ filePath: path });
  }

  async function closeTab(path: string): Promise<void> {
    domain.closeTab(props.projectId, path);
    const next = domain.activeTabPath();
    if (next) await saveWorkbenchState({ filePath: next });
  }

  async function toggleDiff(): Promise<void> {
    const path = domain.activeTabPath();
    if (!path) return;
    const next = !diffVisible();
    diffVisible.set(next);
    if (next) await domain.loadDiff(props.projectId, path);
    else domain.clearDiff();
  }

  async function startRun(): Promise<void> {
    startBusy.set(true);
    startError.set(null);
    try {
      const result = await domain.startRun(props.projectId, selectedAgent() || null);
      store.showToast(store.t("project.run.started", { name: result.name || result.runId }), "success");
    } catch (e) {
      console.error("[BedCode] run.start failed", e);
      startError.set(store.t("project.run.startFailed"));
    } finally {
      startBusy.set(false);
    }
  }

  async function stopRun(runId: string): Promise<void> {
    try {
      await domain.stopRun(runId, props.projectId);
    } catch (e) {
      console.error("[BedCode] run stop failed", e);
      store.showToast(store.t("project.run.stopFailed"), "error");
    }
  }

  async function openStructured(run: RunView): Promise<void> {
    structuredRun.set(run);
    await domain.loadDiagnostics(run.id);
  }

  function closeStructured(): void {
    structuredRun.set(null);
    domain.clearDiagnostics();
  }

  // ==================== 查找 / 跳行 ====================

  function findMatches() {
    return searchLines(domain.fileContent()?.content ?? "", findQuery());
  }

  function jumpToHits(resetIndex: number): void {
    const result = findMatches();
    if (result.total === 0) return;
    const index = ((resetIndex % result.total) + result.total) % result.total;
    findIndex.set(index);
    editor?.goToLine(result.hits[index]!.line);
  }

  function onFindQuery(value: string): void {
    findQuery.set(value);
    findIndex.set(0);
  }

  function submitGoto(): void {
    const lineCount = (domain.fileContent()?.content ?? "").split("\n").length;
    const line = parseGotoLine(gotoValue(), lineCount);
    if (line === null) return;
    editor?.goToLine(line - 1);
  }

  // ==================== 大纲 / 跳定义 ====================

  async function toggleOutline(): Promise<void> {
    const next = !outlineOpen();
    outlineOpen.set(next);
    definitionOpen.set(false);
    if (next) {
      const path = domain.activeTabPath();
      if (path) await domain.loadOutline(props.projectId, path);
    } else {
      domain.clearOutline();
    }
  }

  async function toggleDefinition(): Promise<void> {
    const next = !definitionOpen();
    definitionOpen.set(next);
    outlineOpen.set(false);
    if (!next) {
      domain.clearDefinition();
      return;
    }
    const path = domain.activeTabPath();
    if (!path) {
      store.showToast(store.t("project.definition.noCursor"), "error");
      definitionOpen.set(false);
      return;
    }
    const selections = editor ? await editor.selections() : [];
    const primary = selections[selections.length - 1];
    const line = primary ? primary.head.line + 1 : 1;
    const column = primary ? primary.head.column + 1 : 1;
    await domain.loadDefinition(props.projectId, path, line, column);
  }

  async function jumpToCandidate(path: string, line: number): Promise<void> {
    definitionOpen.set(false);
    if (path !== domain.activeTabPath()) {
      if (!domain.tabs().some((item) => item.path === path)) {
        await domain.openFile(props.projectId, path);
      } else {
        await domain.activateTab(props.projectId, path);
      }
      await saveWorkbenchState({ filePath: path });
    }
    editor?.goToLine(Math.max(0, line - 1));
  }

  const project = () => domain.project();
  const liveRuns = () => domain.runs().filter((run) => isLiveRun(run.status));
  const activeContent = () => domain.fileContent();
  const activePath = () => domain.activeTabPath();
  const lineCount = () => (activeContent()?.content ?? "").split("\n").length;
  const gitLayout = () => layoutGitGraph(domain.gitCommits());

  const gitRefClass = (raw: string): string => {
    if (raw.startsWith("HEAD -> ") || raw === "HEAD") return "border-primary/50 bg-primary/10 text-primary";
    if (raw.startsWith("tag: ")) return "border-warning/50 bg-warning-light text-warning-ink";
    return "border-border text-muted-foreground";
  };
  const refName = (raw: string): string => {
    if (raw.startsWith("tag: ")) return raw.slice(5);
    if (raw.startsWith("HEAD -> ")) return raw.slice(8);
    return raw;
  };

  return (
    <View testID="bedcode-workbench" class="gap-3">
      <Card>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row min-w-0 flex-1 items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              testID="workbench-back"
              accessibilityLabel={store.t("project.workbench.back")}
              onPress={() => store.navigate("/projects")}
            >
              <BackGlyph />
            </Button>
            <Text class="min-w-0 truncate text-base font-semibold text-foreground">
              {project()?.name ?? store.t("project.error.notFound")}
            </Text>
            <Tag tone="muted">{(project()?.environment ?? "linux").toUpperCase()}</Tag>
            <Text class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{project()?.workingDir ?? ""}</Text>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={liveRuns().length > 0}>
              <View class="flex-row items-center gap-1.5">
                <View class="h-1.5 w-1.5 rounded-full bg-success" />
                <Text class="text-xs text-success-ink">{store.t("project.workbench.activeRuns", { n: liveRuns().length })}</Text>
              </View>
            </If>
            <Button
              size="sm"
              variant="ghost"
              testID="workbench-refresh"
              onPress={() => {
                void domain.loadWorkbench(props.projectId);
                if (!mobile) void domain.loadTree(props.projectId, true);
              }}
            >
              <RefreshGlyph />
            </Button>
          </View>
        </View>
        <If when={!!domain.projectsError()}>
          <Notice tone="danger">{domain.projectsError() ?? ""}</Notice>
        </If>
      </Card>

      {/* ==================== 运行区 ==================== */}
      <Card>
        <SectionHeader
          title={store.t("project.run.title")}
          hint={store.t("project.run.emptyHint")}
          aside={
            <View class="flex-row flex-wrap items-end gap-2">
              <SelectField
                value={selectedAgent()}
                options={[
                  { value: "", label: store.t("project.run.terminalHint") },
                  ...domain.agents().map((agent) => ({
                    value: agent.id,
                    label: `${agent.displayName}${
                      agent.readiness === "missing" ? ` · ${store.t("project.run.agentMissing")}` : ""
                    }`,
                  })),
                ]}
                onChange={(value) => selectedAgent.set(value)}
                size={mobile ? "md" : "sm"}
                testID="run-agent-select"
              />
              <Button
                size={mobile ? "md" : "sm"}
                variant="primary"
                testID="run-start"
                busy={startBusy()}
                onPress={() => void startRun()}
              >
                <PlusGlyph class="[&_*]:bg-primary-foreground" />
                <Text class="text-sm font-medium">{startBusy() ? store.t("project.run.starting") : store.t("project.run.new")}</Text>
              </Button>
            </View>
          }
        />
        <If when={!!startError()}>
          <Notice tone="danger">{startError() ?? ""}</Notice>
        </If>
        <If when={liveRuns().length === 0}>
          <EmptyState testID="run-empty" title={store.t("project.run.empty")} hint={store.t("project.run.emptyHint")} />
        </If>
        <View class={mobile ? "gap-2" : "flex-row flex-wrap gap-2"}>
          <Each of={liveRuns()} key={(run) => run.id}>
            {(run) => (
              <View
                testID={`run-card-${run().id}`}
                class={`gap-1.5 rounded-(--radius) border border-border bg-background p-3 ${
                  mobile ? "w-full" : "min-w-64 flex-1"
                }`}
              >
                <View class="flex-row items-center gap-2">
                  <If when={!!run().agentId}>
                    <TerminalGlyph class="text-muted-foreground" />
                  </If>
                  <If when={!run().agentId}>
                    <TerminalGlyph class="text-muted-foreground" />
                  </If>
                  <StatusDot tone={runDotTone(run().status)} />
                  <Text class="min-w-0 flex-1 truncate text-sm text-foreground">{run().title || run().name}</Text>
                  <If when={run().launchMode === "structured"}>
                    <Tag tone="info">ACP</Tag>
                  </If>
                </View>
                <View class="flex-row flex-wrap items-center gap-2 pl-1">
                  <Tag tone={runStatusTone(run().status)}>{run().status}</Tag>
                  <Text class="text-xs text-muted-foreground">{relative(run().updatedAt)}</Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-2 border-t border-border pt-1.5">
                  <If when={run().launchMode === "structured"}>
                    <Button
                      size={mobile ? "md" : "sm"}
                      variant="ghost"
                      testID={`run-diagnostics-${run().id}`}
                      onPress={() => void openStructured(run())}
                    >
                      {store.t("project.structured.diagnostics")}
                    </Button>
                  </If>
                  <If when={run().launchMode !== "structured"}>
                    <Button
                      size={mobile ? "md" : "sm"}
                      variant="ghost"
                      testID={`run-open-${run().id}`}
                      onPress={() => store.navigate(`/terminal-window/${run().id}`)}
                    >
                      {store.t("project.run.openWindow")}
                    </Button>
                  </If>
                  <View class="flex-1" />
                  <Button
                    size={mobile ? "md" : "sm"}
                    variant="danger"
                    testID={`run-stop-${run().id}`}
                    onPress={() => void stopRun(run().id)}
                  >
                    {store.t("project.run.stop")}
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Card>

      {/* ==================== 文件 / Git（桌面） ==================== */}
      <If when={!mobile}>
        <Card class="min-h-96">
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Segmented
              value={tab()}
              items={[
                { value: "files", label: store.t("project.mainView.files"), testID: "workbench-tab-files" },
                { value: "git", label: store.t("project.git.title"), testID: "workbench-tab-git" },
              ]}
              onChange={(value) => {
                const next = value as "files" | "git";
                tab.set(next);
                void saveWorkbenchState({ tab: next });
                if (next === "git") void domain.loadGit(props.projectId);
              }}
              accessibilityLabel={store.t("project.mainView.switch")}
              testID="workbench-main-tabs"
            />
            <If when={tab() === "files"}>
              <View class="flex-row flex-wrap items-center gap-1">
                <If when={isMarkdownPath(activeContent()?.fileName ?? activePath())}>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID="file-toggle-preview"
                    selected={preview()}
                    onPress={() => preview.set(!preview())}
                  >
                    {preview() ? store.t("project.files.markdownSource") : store.t("project.files.markdownPreview")}
                  </Button>
                </If>
                <Button size="sm" variant="ghost" testID="file-find-toggle" onPress={() => findOpen.set(!findOpen())}>
                  <SearchGlyph />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="file-outline-toggle"
                  selected={outlineOpen()}
                  onPress={() => void toggleOutline()}
                >
                  <OutlineGlyph />
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="file-definition-toggle"
                  selected={definitionOpen()}
                  onPress={() => void toggleDefinition()}
                >
                  <DefinitionGlyph />
                </Button>
                <If when={!!activeContent()}>
                  <Button
                    size="sm"
                    variant="ghost"
                    selected={diffVisible()}
                    testID="file-toggle-diff"
                    onPress={() => void toggleDiff()}
                  >
                    <DiffGlyph />
                    <Text class="text-xs">{store.t("project.files.diff")}</Text>
                  </Button>
                </If>
                <Button size="sm" variant="ghost" testID="files-settings-toggle" onPress={() => settingsOpen.set(true)}>
                  <SettingsGlyph />
                </Button>
                <Button size="sm" variant="ghost" testID="files-refresh" onPress={() => void domain.loadTree(props.projectId, true)}>
                  <RefreshGlyph />
                </Button>
              </View>
            </If>
          </View>

          <If when={tab() === "files"}>
            <View class="flex-row gap-3" style={{ minHeight: 460 }}>
              <Scroll class="w-64 shrink-0 rounded-(--radius) border border-border bg-background p-2" testID="file-tree">
                <If when={!!domain.treeError()}>
                  <Notice tone="danger">{domain.treeError() ?? ""}</Notice>
                </If>
                <If when={domain.treeLoading() && domain.tree().length === 0}>
                  <Text class="text-xs text-muted-foreground">{store.t("project.files.loading")}</Text>
                </If>
                <If when={domain.tree().length === 0 && !domain.treeLoading()}>
                  <Text class="text-xs text-muted-foreground">{store.t("project.files.empty")}</Text>
                </If>
                <Each of={domain.tree()} key={(node) => node.path}>
                  {(node) => (
                    <FileTreeNode
                      store={store}
                      projectId={props.projectId}
                      node={node()}
                      depth={0}
                      onOpen={(file) => void openFile(file)}
                    />
                  )}
                </Each>
              </Scroll>

              <View class="min-w-0 flex-1 gap-2">
                {/* 多标签栏 */}
                <If when={domain.tabs().length > 0}>
                  <View class="flex-row flex-wrap items-center gap-1" testID="file-tabs">
                    <Each of={domain.tabs()} key={(item) => item.path}>
                      {(item) => (
                        <View
                          class={`flex-row items-center gap-1 rounded-(--radius) border px-2 py-1 ${
                            activePath() === item().path
                              ? "border-border-strong bg-card"
                              : "border-transparent bg-muted"
                          }`}
                        >
                          <Button
                            size="sm"
                            variant="ghost"
                            testID={`file-tab-${item().path}`}
                            selected={activePath() === item().path}
                            onPress={() => void switchTab(item().path)}
                          >
                            <FileTypeIcon name={item().name} />
                            <Text class="text-xs">{item().name}</Text>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            testID={`file-tab-close-${item().path}`}
                            accessibilityLabel={store.t("project.files.closeTab")}
                            onPress={() => void closeTab(item().path)}
                          >
                            <ChevronGlyph direction="down" class="rotate-45" />
                          </Button>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>

                <If when={!!domain.fileError()}>
                  <Notice tone="danger" testID="file-error">{domain.fileError() ?? ""}</Notice>
                </If>
                <If when={domain.fileLoading()}>
                  <Text class="text-xs text-muted-foreground">{store.t("project.fileViewer.loading")}</Text>
                </If>
                <If when={!activeContent() && !domain.fileLoading()}>
                  <EmptyState testID="project-files-empty" title={store.t("project.files.paneEmpty")} hint={store.t("project.files.paneEmptyHint")} />
                </If>

                <If when={!!activeContent()}>
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <Text class="min-w-0 flex-1 truncate text-sm font-medium text-foreground" testID="file-breadcrumb">
                      {activePath()}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t("project.fileViewer.lines", { n: lineCount() })}
                    </Text>
                  </View>

                  {/* 查找 / 跳行 */}
                  <If when={findOpen()}>
                    <View testID="file-find" class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-card px-2 py-1.5">
                      <SearchGlyph />
                      <TextField
                        value={findQuery()}
                        onChange={onFindQuery}
                        placeholder={store.t("project.fileFind.placeholder")}
                        testID="file-find-input"
                        class="min-w-40 flex-1"
                      />
                      <Text class="text-xs tabular-nums text-muted-foreground" testID="file-find-count">
                        {findMatches().total > 0 ? `${findIndex() + 1}/${findMatches().total}` : store.t("project.fileFind.noResults")}
                      </Text>
                      <Button size="sm" variant="ghost" testID="file-find-prev" onPress={() => jumpToHits(findIndex() - 1)}>
                        <ChevronGlyph direction="up" />
                      </Button>
                      <Button size="sm" variant="ghost" testID="file-find-next" onPress={() => jumpToHits(findIndex() + 1)}>
                        <ChevronGlyph direction="down" />
                      </Button>
                      <TextField
                        value={gotoValue()}
                        onChange={(value) => gotoValue.set(value)}
                        placeholder={store.t("project.fileFind.gotoPlaceholder")}
                        testID="file-find-goto"
                        class="w-24"
                      />
                      <Button size="sm" variant="ghost" testID="file-find-goto-submit" onPress={() => submitGoto()}>
                        {store.t("project.fileFind.next")}
                      </Button>
                      <Button size="sm" variant="ghost" testID="file-find-close" onPress={() => findOpen.set(false)}>
                        {store.t("project.fileFind.close")}
                      </Button>
                    </View>
                  </If>

                  {/* 大纲 */}
                  <If when={outlineOpen()}>
                    <View testID="file-outline" class="gap-1 rounded-(--radius) border border-border bg-card p-2">
                      <View class="flex-row items-center justify-between">
                        <Text class="text-xs font-medium text-foreground">{store.t("project.outline.title")}</Text>
                        <Button size="sm" variant="ghost" testID="file-outline-close" onPress={() => void toggleOutline()}>
                          <ChevronGlyph direction="up" />
                        </Button>
                      </View>
                      <If when={domain.outlineLoading()}>
                        <Text class="text-xs text-muted-foreground">{store.t("project.outline.loading")}</Text>
                      </If>
                      <If when={!!domain.outlineError()}>
                        <Notice tone="danger">{domain.outlineError() ?? ""}</Notice>
                      </If>
                      <If when={!!domain.outline() && domain.outline()?.supported === false}>
                        <Hint>
                          {domain.outline()?.reason === "too-large"
                            ? store.t("project.outline.tooLarge")
                            : domain.outline()?.reason === "parse-failed"
                              ? store.t("project.outline.parseFailed")
                              : store.t("project.outline.unsupportedLanguage")}
                        </Hint>
                      </If>
                      <If when={!!domain.outline() && domain.outline()?.supported === true && (domain.outline()?.symbols.length ?? 0) === 0}>
                        <Hint>{store.t("project.outline.empty")}</Hint>
                      </If>
                      <Scroll class="max-h-64">
                        <Each of={domain.outline()?.symbols ?? []} key={(sym, index) => `${index}-${sym.name}`}>
                          {(sym, index) => (
                            <Button
                              size="sm"
                              variant="ghost"
                              justify="start"
                              testID={`file-outline-symbol-${index()}`}
                              onPress={() => editor?.goToLine(Math.max(0, sym().startLine - 1))}
                              class="w-full"
                            >
                              <View class="flex-row items-center gap-1" style={{ paddingLeft: sym().depth * 10 }}>
                                <Text class="text-xs text-foreground">{sym().name}</Text>
                                <Text class="text-xs text-muted-foreground">{sym().kind}</Text>
                              </View>
                            </Button>
                          )}
                        </Each>
                      </Scroll>
                    </View>
                  </If>

                  {/* 跳定义 */}
                  <If when={definitionOpen()}>
                    <View testID="file-definition" class="gap-1 rounded-(--radius) border border-border bg-card p-2">
                      <View class="flex-row items-center justify-between">
                        <Text class="text-xs font-medium text-foreground">{store.t("project.definition.title")}</Text>
                        <Button size="sm" variant="ghost" testID="file-definition-close" onPress={() => void toggleDefinition()}>
                          <ChevronGlyph direction="up" />
                        </Button>
                      </View>
                      <If when={domain.definitionLoading()}>
                        <Text class="text-xs text-muted-foreground">{store.t("project.definition.loading")}</Text>
                      </If>
                      <If when={!!domain.definitionError()}>
                        <Notice tone="danger">{domain.definitionError() ?? ""}</Notice>
                      </If>
                      <If when={!!domain.definition() && domain.definition()?.status === "not-found"}>
                        <Hint>{store.t("project.definition.notFound")}</Hint>
                      </If>
                      <Each of={domain.definition()?.candidates ?? []} key={(c, index) => `${index}-${c.path}`}>
                        {(candidate, index) => (
                          <Button
                            size="sm"
                            variant="ghost"
                            justify="start"
                            testID={`file-definition-candidate-${index()}`}
                            onPress={() => void jumpToCandidate(candidate().path, candidate().line)}
                            class="w-full"
                          >
                            <View class="flex-col items-start gap-0.5">
                              <Text class="text-xs text-foreground">
                                {candidate().name} · {candidate().kind}
                              </Text>
                              <Text class="text-xs text-muted-foreground">
                                {candidate().path}:{candidate().line}
                              </Text>
                            </View>
                          </Button>
                        )}
                      </Each>
                    </View>
                  </If>

                  <If when={isMarkdownPath(activeContent()?.fileName ?? activePath()) && preview()}>
                    <Scroll class="max-h-[32rem] rounded-(--radius) border border-border bg-background p-3" testID="markdown-preview">
                      <MarkdownText markdown={activeContent()?.content ?? ""} selectable />
                    </Scroll>
                  </If>
                  <If when={!isMarkdownPath(activeContent()?.fileName ?? activePath()) || !preview()}>
                    <View class="min-h-96 flex-1 overflow-hidden rounded-(--radius) border border-border" testID="code-viewer">
                      <CodeEditor
                        editorRef={(ref) => {
                          editor = ref;
                        }}
                        readOnly
                        value={activeContent()?.content ?? ""}
                        language={languageForPath(activeContent()?.fileName ?? activePath())}
                        lineNumbers={domain.codeSettings().lineNumbers}
                        softWrap={domain.codeSettings().wordWrap}
                        tabSize={domain.codeSettings().tabSize}
                        fontSize={domain.codeSettings().fontSize}
                        fontFamily={domain.codeSettings().fontFamily === "system" ? "ui-monospace, monospace" : null}
                        accessibilityLabel={activeContent()?.fileName ?? activePath()}
                      />
                    </View>
                  </If>
                </If>
              </View>
            </View>
          </If>

          <If when={tab() === "git"}>
            <View class="gap-2">
              <View class="flex-row flex-wrap items-center gap-2">
                <GitBranchGlyph class="text-muted-foreground" />
                <Text class="min-w-0 truncate text-xs text-muted-foreground" testID="git-branch">
                  {domain.gitBranch() || store.t("project.git.detached")}
                </Text>
                <Text class="text-xs text-muted-foreground" testID="git-commit-count">
                  {store.t("project.git.commitCount", { n: domain.gitCommits().length })}
                </Text>
                <View class="flex-1" />
                <Button size="sm" variant="ghost" testID="git-refresh" onPress={() => void domain.loadGit(props.projectId, true)}>
                  <RefreshGlyph />
                </Button>
              </View>
              <If when={!!domain.gitError()}>
                <Notice tone="danger" testID="git-error">{domain.gitError() ?? ""}</Notice>
              </If>
              <If when={!domain.gitRepo()}>
                <EmptyState testID="git-not-repo" title={store.t("project.git.notRepo")} hint={store.t("project.git.notRepoHint")} />
              </If>
              <If when={domain.gitRepo() && domain.gitCommits().length === 0 && !domain.gitLoading()}>
                <EmptyState testID="git-empty" title={store.t("project.git.empty")} hint={store.t("project.git.emptyHint")} />
              </If>
              <Scroll class="max-h-[32rem]" testID="git-log">
                <Each of={gitLayout().rows} key={(row) => row.commit.hash}>
                  {(row) => (
                    <View
                      testID="git-commit-row"
                      class="flex-row items-stretch gap-2 border-b border-border py-1.5 last:border-b-0"
                    >
                      <View class="flex-row items-center gap-0.5" style={{ width: 16 * gitLayout().laneCount }}>
                        <View
                          style={{ marginLeft: row().lane * 14 }}
                          class={`h-2.5 w-2.5 rounded-full ${LANE_COLORS[row().color % LANE_COLORS.length]}`}
                        />
                      </View>
                      <View class="min-w-0 flex-1 flex-col gap-0.5">
                        <View class="flex-row flex-wrap items-center gap-1">
                          <Each of={row().commit.refs} key={(ref) => ref}>
                            {(ref) => (
                              <View class={`rounded-sm border px-1 ${gitRefClass(ref())}`}>
                                <Text class="text-xs">{refName(ref())}</Text>
                              </View>
                            )}
                          </Each>
                          <Text class="min-w-0 flex-1 truncate text-xs text-foreground">
                            {row().commit.subject || store.t("project.git.noSubject")}
                          </Text>
                        </View>
                        <View class="flex-row flex-wrap items-center gap-2">
                          <Text class="text-xs text-muted-foreground">{row().commit.shortHash}</Text>
                          <Text class="min-w-0 truncate text-xs text-muted-foreground">{row().commit.author}</Text>
                          <Text class="text-xs text-muted-foreground">{relative(row().commit.date)}</Text>
                        </View>
                      </View>
                    </View>
                  )}
                </Each>
              </Scroll>
              <If when={domain.gitTruncated()}>
                <Hint testID="git-truncated">{store.t("project.git.truncated", { n: domain.gitCommits().length })}</Hint>
              </If>
            </View>
          </If>
        </Card>
      </If>

      {/* ==================== 代码查看设置 ==================== */}
      <If when={settingsOpen()}>
        <Modal title={store.t("project.codeSettings.title")} onClose={() => settingsOpen.set(false)} testID="code-settings">
          <View class="gap-3">
            <NumberField
              label={store.t("project.codeSettings.fontSize")}
              value={domain.codeSettings().fontSize}
              min={11}
              max={22}
              onChange={(value) => void domain.setCodeSettings({ fontSize: value })}
              testID="code-settings-fontsize"
              touch={mobile}
            />
            <View class="gap-1">
              <Text class="text-xs text-muted-foreground">{store.t("project.codeSettings.tabSize")}</Text>
              <Segmented
                value={String(domain.codeSettings().tabSize)}
                items={[
                  { value: "2", label: "2" },
                  { value: "4", label: "4" },
                  { value: "8", label: "8" },
                ]}
                onChange={(value) => void domain.setCodeSettings({ tabSize: Number(value) })}
                accessibilityLabel={store.t("project.codeSettings.tabSize")}
                testID="code-settings-tabsize"
              />
            </View>
            <Switch
              checked={domain.codeSettings().wordWrap}
              onChange={(checked) => void domain.setCodeSettings({ wordWrap: checked })}
              testID="code-settings-wordwrap"
            >
              {store.t("project.codeSettings.wordWrap")}
            </Switch>
            <Switch
              checked={domain.codeSettings().lineNumbers}
              onChange={(checked) => void domain.setCodeSettings({ lineNumbers: checked })}
              testID="code-settings-linenumbers"
            >
              {store.t("project.codeSettings.lineNumbers")}
            </Switch>
            <View class="gap-1">
              <Text class="text-xs text-muted-foreground">{store.t("project.codeSettings.fontFamily")}</Text>
              <Segmented
                value={domain.codeSettings().fontFamily}
                items={[
                  { value: "editor", label: store.t("project.codeSettings.fontFamilyVscode") },
                  { value: "system", label: store.t("project.codeSettings.fontFamilySystem") },
                ]}
                onChange={(value) => void domain.setCodeSettings({ fontFamily: value === "system" ? "system" : "editor" })}
                accessibilityLabel={store.t("project.codeSettings.fontFamily")}
                testID="code-settings-font"
              />
            </View>
            <Hint>{store.t("project.codeSettings.themeUnavailable")}</Hint>
          </View>
        </Modal>
      </If>

      {/* ==================== 文件 Diff 弹窗 ==================== */}
      <If when={diffVisible()}>
        <Modal title={`${activeContent()?.fileName ?? ""} · ${store.t("project.files.diff")}`} onClose={() => void toggleDiff()} testID="file-diff">
          <View class="gap-2">
            <If when={domain.diffLoading()}>
              <Text class="text-xs text-muted-foreground">{store.t("project.fileDiff.loading")}</Text>
            </If>
            <If when={!!domain.diffError()}>
              <Notice tone="danger" testID="file-diff-error">{domain.diffError() ?? ""}</Notice>
            </If>
            <If when={!!domain.fileDiff()}>
              <If when={domain.fileDiff()?.binary === true}>
                <Notice tone="info">{store.t("project.files.diffBinary")}</Notice>
              </If>
              <If when={domain.fileDiff()?.empty === true}>
                <Notice tone="info">{store.t("project.files.diffEmpty")}</Notice>
              </If>
              <Scroll class="max-h-[30rem] rounded-(--radius) border border-border bg-background p-2">
                <Each of={domain.fileDiff()?.lines ?? []} key={(line, index) => `${index}-${line.type}`}>
                  {(line) => (
                    <Text
                      class={`text-xs font-mono ${
                        line().type === "added"
                          ? "text-success-ink"
                          : line().type === "removed"
                            ? "text-danger-ink"
                            : "text-muted-foreground"
                      }`}
                    >
                      {`${line().oldLineNo ?? ""} ${line().newLineNo ?? ""} ${line().content}`}
                    </Text>
                  )}
                </Each>
              </Scroll>
              <If when={domain.fileDiff()?.truncated === true}>
                <Hint>{store.t("project.git.truncated", { n: domain.fileDiff()?.lines.length ?? 0 })}</Hint>
              </If>
            </If>
          </View>
        </Modal>
      </If>

      {/* ==================== 结构化运行诊断 ==================== */}
      <If when={!!structuredRun()}>
        <Modal
          title={store.t("project.structured.eyebrow")}
          onClose={closeStructured}
          testID="structured-run-panel"
          footer={
            <Button size="sm" variant="ghost" testID="structured-run-refresh" onPress={() => void domain.loadDiagnostics(structuredRun()?.id ?? "")}>
              {domain.diagnosticsLoading() ? store.t("project.structured.refreshing") : store.t("project.structured.refresh")}
            </Button>
          }
        >
          <View class="gap-3">
            <Text class="text-base font-medium text-foreground" testID="structured-run-title">
              {structuredRun()?.title || structuredRun()?.name || ""}
            </Text>
            <View class="flex-row flex-wrap gap-4">
              <View class="gap-0.5">
                <Text class="text-xs text-muted-foreground">{store.t("project.structured.adapter")}</Text>
                <Text class="text-xs text-foreground">{structuredRun()?.adapterName || store.t("project.structured.unknown")}</Text>
              </View>
              <View class="gap-0.5">
                <Text class="text-xs text-muted-foreground">{store.t("project.structured.adapterVersion")}</Text>
                <Text class="text-xs text-foreground">{structuredRun()?.adapterVersion || store.t("project.structured.unknown")}</Text>
              </View>
              <View class="gap-0.5">
                <Text class="text-xs text-muted-foreground">{store.t("project.structured.agentSession")}</Text>
                <Text class="text-xs text-foreground">{structuredRun()?.agentSessionId || store.t("project.structured.notEstablished")}</Text>
              </View>
              <View class="gap-0.5">
                <Text class="text-xs text-muted-foreground">{store.t("project.structured.sidecar")}</Text>
                <Text class="text-xs text-foreground">{domain.diagnostics()?.sidecarRunId || store.t("project.structured.released")}</Text>
              </View>
            </View>
            <If when={!!structuredRun()?.failureCode || !!structuredRun()?.failureSummary}>
              <View class="gap-1 rounded-(--radius) border border-destructive/40 bg-danger-light px-3 py-2" testID="structured-run-failure">
                <Text class="text-xs font-medium text-danger-ink">{store.t("project.structured.failureTitle")}</Text>
                <Text class="text-xs text-danger-ink">{structuredRun()?.failureCode || store.t("project.structured.unknown")}</Text>
                <If when={!!structuredRun()?.failureSummary}>
                  <Text class="text-xs text-muted-foreground">{structuredRun()?.failureSummary ?? ""}</Text>
                </If>
              </View>
            </If>
            <If when={!!domain.diagnosticsError()}>
              <Notice tone="danger" testID="structured-run-error">{domain.diagnosticsError() ?? ""}</Notice>
            </If>
            <View class="gap-1 rounded-(--radius) border border-border bg-card p-2" testID="structured-run-diagnostics">
              <Text class="text-xs font-medium text-foreground">{store.t("project.structured.diagnostics")}</Text>
              <If when={!!domain.diagnostics()?.logPath}>
                <Text class="text-xs text-muted-foreground" testID="structured-run-log-path">{domain.diagnostics()?.logPath ?? ""}</Text>
              </If>
              <Scroll class="max-h-64 rounded-(--radius) bg-background p-2">
                <Text class="text-xs font-mono text-muted-foreground" testID="structured-run-log">
                  {domain.diagnostics()?.logTail || store.t("project.structured.emptyLog")}
                </Text>
              </Scroll>
            </View>
            <Hint>{store.t("project.structured.constraintNote")}</Hint>
          </View>
        </Modal>
      </If>
    </View>
  );
}