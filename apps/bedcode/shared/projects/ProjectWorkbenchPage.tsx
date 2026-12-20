/**
 * 项目工作台：运行控制、文件树与只读代码 / Markdown 查看器、Git 提交列表。
 *
 * 文件树单层懒加载；文件内容只读且由后端做 2 MB / 二进制校验。代码语言按
 * 文件名注册表识别并交给 NSH `Editor`；Markdown 用 `TextView` 渲染。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import { Editor, TextView } from "nsh/base";
import type { BedcodeStore } from "../store";
import { Button, Card, EmptyState, Hint, Notice, SectionHeader, Segmented, SelectField, Tag } from "../ui";
import { isLiveRun, isMarkdownPath, languageForPath, relativeTimeSpec } from "./store";
import type { ProjectFileNode } from "./types";

function runStatusTone(status: string): "ok" | "warn" | "bad" | "muted" {
  if (status === "running") return "ok";
  if (status === "starting" || status === "waitingInput" || status === "stopping") return "warn";
  if (status === "error") return "bad";
  return "muted";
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
        class={`w-full ${props.depth > 0 ? "pl-2" : ""}`}
      >
        <View class="flex-row items-center gap-1.5">
          <Text class="text-xs text-muted-foreground">
            {props.node.type === "folder" ? (open() ? "▾" : "▸") : "·"}
          </Text>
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

export function ProjectWorkbenchPage(props: { store: BedcodeStore; projectId: string }) {
  const store = props.store;
  const domain = store.projects;
  const tab = signal<"files" | "git">("files");
  const selectedAgent = signal("");
  const startError = signal<string | null>(null);
  const startBusy = signal(false);
  const preview = signal(true);
  const diffVisible = signal(false);
  const mobile = store.isMobile;
  const WORKBENCH_STATE_KEY = `project.workbench.${props.projectId}`;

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
    if (!mobile) void domain.loadTree(props.projectId, true);
    try {
      const saved = await store.bridge.storageGet<WorkbenchState>(WORKBENCH_STATE_KEY);
      if (saved?.tab === "git" && !mobile) {
        tab.set("git");
        void domain.loadGit(props.projectId);
      }
      if (saved?.filePath) {
        await openFile({ name: saved.filePath, type: "file", path: saved.filePath });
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
    domain.clearDiff();
    await domain.loadFile(props.projectId, node.path);
    await saveWorkbenchState({ filePath: node.path });
  }

  async function toggleDiff(): Promise<void> {
    const file = domain.fileContent();
    if (!file) return;
    const next = !diffVisible();
    diffVisible.set(next);
    if (next) await domain.loadDiff(props.projectId, file.fileName);
    else domain.clearDiff();
  }

  async function startRun(): Promise<void> {
    startBusy.set(true);
    startError.set(null);
    try {
      const result = await domain.startRun(props.projectId, selectedAgent() || null);
      store.showToast(
        store.t("project.run.started", { name: result.name || result.runId }),
        "success",
      );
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

  const project = () => domain.project();
  const liveRuns = () => domain.runs().filter((run) => isLiveRun(run.status));

  return (
    <View testID="bedcode-workbench" class="gap-3">
      <Card>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <View class="flex-row flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" testID="workbench-back" onPress={() => store.navigate("/projects")}>
                {store.t("project.workbench.back")}
              </Button>
              <Text class="text-base font-semibold text-foreground">
                {project()?.name ?? store.t("project.error.notFound")}
              </Text>
              <Tag tone="muted">{project()?.environment ?? "linux"}</Tag>
            </View>
            <Text class="text-xs text-muted-foreground">{project()?.workingDir ?? ""}</Text>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              testID="workbench-refresh"
              onPress={() => {
                void domain.loadWorkbench(props.projectId);
                if (!mobile) void domain.loadTree(props.projectId, true);
              }}
            >
              {store.t("project.button.refresh")}
            </Button>
          </View>
        </View>
        <If when={!!domain.projectsError()}>
          <Notice tone="danger">{domain.projectsError() ?? ""}</Notice>
        </If>
      </Card>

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
                size="sm"
                testID="run-agent-select"
              />
              <Button size="sm" variant="primary" testID="run-start" busy={startBusy()} onPress={() => void startRun()}>
                {startBusy() ? store.t("project.run.starting") : store.t("project.run.new")}
              </Button>
            </View>
          }
        />
        <If when={!!startError()}>
          <Notice tone="danger">{startError() ?? ""}</Notice>
        </If>
        <If when={liveRuns().length === 0}>
          <EmptyState title={store.t("project.run.empty")} hint={store.t("project.run.emptyHint")} />
        </If>
        <View class="gap-1">
          <Each of={liveRuns()} key={(run) => run.id}>
            {(run) => (
              <View
                testID={`run-card-${run().id}`}
                class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border px-3 py-2"
              >
                <View class="min-w-0 flex-1 gap-0.5">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm text-foreground">{run().name}</Text>
                    <Tag tone={runStatusTone(run().status)}>{run().status}</Tag>
                    <If when={!!run().agentId}>
                      <Tag tone="muted">{run().agentId ?? ""}</Tag>
                    </If>
                  </View>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("project.run.agentTerminal")} · {relative(run().updatedAt)}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`run-open-${run().id}`}
                    onPress={() => store.navigate(`/terminal-window/${run().id}`)}
                  >
                    {store.t("project.run.openWindow")}
                  </Button>
                  <Button size="sm" variant="danger" testID={`run-stop-${run().id}`} onPress={() => void stopRun(run().id)}>
                    {store.t("project.run.stop")}
                  </Button>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Card>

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
          />
          <If when={tab() === "files"}>
            <View class="flex-row items-center gap-2">
              <If when={isMarkdownPath(domain.fileContent()?.fileName ?? "")}>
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
              <Button
                size="sm"
                variant="ghost"
                testID="files-refresh"
                onPress={() => void domain.loadTree(props.projectId, true)}
              >
                {store.t("project.files.refresh")}
              </Button>
              <If when={!!domain.fileContent()}>
                <Button
                  size="sm"
                  variant="ghost"
                  selected={diffVisible()}
                  testID="file-toggle-diff"
                  onPress={() => void toggleDiff()}
                >
                  {store.t("project.files.diff")}
                </Button>
              </If>
            </View>
          </If>
        </View>

        <If when={tab() === "files"}>
          <View class="flex-row gap-3" style={{ minHeight: 420 }}>
            <Scroll class="w-64 shrink-0 rounded-(--radius) border border-border bg-background p-2" testID="file-tree">
              <If when={!!domain.treeError()}>
                <Notice tone="danger">{domain.treeError() ?? ""}</Notice>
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
              <If when={!!domain.fileError()}>
                <Notice tone="danger" testID="file-error">{domain.fileError() ?? ""}</Notice>
              </If>
              <If when={domain.fileLoading()}>
                <Text class="text-xs text-muted-foreground">{store.t("project.fileViewer.loading")}</Text>
              </If>
              <If when={!domain.fileContent() && !domain.fileLoading()}>
                <EmptyState
                  title={store.t("project.files.paneEmpty")}
                  hint={store.t("project.files.paneEmptyHint")}
                />
              </If>
              <If when={diffVisible()}>
                <View class="gap-2" testID="file-diff">
                  <If when={domain.diffLoading()}>
                    <Text class="text-xs text-muted-foreground">{store.t("project.fileViewer.loading")}</Text>
                  </If>
                  <If when={!!domain.diffError()}>
                    <Notice tone="danger" testID="file-diff-error">{domain.diffError() ?? ""}</Notice>
                  </If>
                  <If when={!!domain.fileDiff()}>
                    <Text class="text-xs text-muted-foreground">
                      {domain.fileDiff()?.fileName ?? ""} · {domain.fileDiff()?.lines.length ?? 0}
                    </Text>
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
                      <Hint>{store.t("project.git.truncated")}</Hint>
                    </If>
                  </If>
                </View>
              </If>

              <If when={!!domain.fileContent()}>
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <Text class="text-sm font-medium text-foreground">
                    {domain.fileContent()?.fileName ?? ""}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("project.fileViewer.lines", {
                      n: (domain.fileContent()?.content ?? "").split("\n").length,
                    })}
                  </Text>
                </View>
                <If when={isMarkdownPath(domain.fileContent()?.fileName ?? "") && preview()}>
                  <Scroll class="max-h-[32rem] rounded-(--radius) border border-border bg-background p-3" testID="markdown-preview">
                    <TextView markdown={domain.fileContent()?.content ?? ""} selectable />
                  </Scroll>
                </If>
                <If when={!isMarkdownPath(domain.fileContent()?.fileName ?? "") || !preview()}>
                  <View class="min-h-96 flex-1 overflow-hidden rounded-(--radius) border border-border" testID="code-viewer">
                    <Editor
                      readOnly
                      value={domain.fileContent()?.content ?? ""}
                      language={languageForPath(domain.fileContent()?.fileName ?? "")}
                      lineNumbers
                      softWrap
                      accessibilityLabel={domain.fileContent()?.fileName ?? ""}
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
              <Text class="text-xs text-muted-foreground">
                {store.t("project.git.title")} · {store.t("project.git.commitCount", { count: domain.gitCommits().length })}
                {domain.gitBranch() ? ` · ${domain.gitBranch()}` : ""}
              </Text>
              <Button size="sm" variant="ghost" testID="git-refresh" onPress={() => void domain.loadGit(props.projectId, true)}>
                {store.t("project.git.refresh")}
              </Button>
            </View>
            <If when={!!domain.gitError()}>
              <Notice tone="danger">{domain.gitError() ?? ""}</Notice>
            </If>
            <If when={!domain.gitRepo()}>
              <EmptyState title={store.t("project.git.notRepo")} hint={store.t("project.git.notRepoHint")} />
            </If>
            <If when={domain.gitRepo() && domain.gitCommits().length === 0 && !domain.gitLoading()}>
              <EmptyState title={store.t("project.git.empty")} hint={store.t("project.git.emptyHint")} />
            </If>
            <Scroll class="max-h-[32rem]" testID="git-log">
              <Each of={domain.gitCommits()} key={(commit) => commit.hash}>
                {(commit) => (
                  <View class="gap-0.5 border-b border-border py-1.5 last:border-b-0">
                    <Text class="text-xs text-foreground">
                      {commit().shortHash} · {commit().subject || store.t("project.git.noSubject")}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {commit().author} · {commit().date}
                    </Text>
                    <If when={commit().refs.length > 0}>
                      <View class="flex-row flex-wrap gap-1">
                        <Each of={commit().refs} key={(ref) => ref}>
                          {(ref) => <Tag tone="info">{ref()}</Tag>}
                        </Each>
                      </View>
                    </If>
                  </View>
                )}
              </Each>
            </Scroll>
            <If when={domain.gitTruncated()}>
              <Hint>{store.t("project.git.truncated")}</Hint>
            </If>
          </View>
        </If>
      </Card>
      </If>

      <If when={!mobile}>
        <Card testID="workbench-unmigrated">
          <SectionHeader title={store.t("project.workbench.unmigratedTitle")} />
          <Text class="text-xs text-muted-foreground">{store.t("project.workbench.unmigratedBody")}</Text>
        </Card>
      </If>
    </View>
  );
}