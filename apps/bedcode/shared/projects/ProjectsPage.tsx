/**
 * 项目列表：目录 / 执行环境 / 最近活动与活跃运行；新建、重命名、移除与打开工作台。
 *
 * 目录选择走 `project.pick-dir`（宿主文件选择器），前端不直接读文件系统。
 * 列表支持本地的排序与执行环境筛选，纯前端求解，不改命令面。
 */
import { signal } from "nsh";
import { Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FolderGlyph,
  Hint,
  Modal,
  Notice,
  PlusGlyph,
  RefreshGlyph,
  Segmented,
  SelectField,
  Tag,
  TextField,
} from "../ui";
import { envBadge, relativeTimeSpec } from "./store";
import type { ProjectView } from "./types";

type SortKey = "recent" | "name" | "runs";

export function ProjectsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const domain = store.projects;
  const createOpen = signal(false);
  const createEnv = signal("linux");
  const createDir = signal("");
  const createName = signal("");
  const createDistro = signal("");
  const createError = signal<string | null>(null);
  const createBusy = signal(false);
  const wslDistros = signal<string[]>([]);
  const wslLoading = signal(false);
  const wslError = signal<string | null>(null);
  const renameTarget = signal<ProjectView | null>(null);
  const renameName = signal("");
  const renameError = signal<string | null>(null);
  const removeTarget = signal<ProjectView | null>(null);
  const removeError = signal<string | null>(null);
  const sortKey = signal<SortKey>("recent");
  const envFilter = signal<string>("all");

  queueMicrotask(() => {
    void domain.loadProjects();
  });

  const platform = () => (store.bridge.params.platform || "linux").toLowerCase();

  /** 当前宿主平台可用的执行环境（与会话「新建配置」同口径）。 */
  function availableEnvs(): string[] {
    if (platform() === "windows") return ["windows", "wsl2"];
    if (platform() === "linux") return ["linux"];
    return ["linux"];
  }

  function relative(iso: string | null | undefined): string {
    const spec = relativeTimeSpec(iso, Date.now());
    return spec ? store.t(spec.key, spec.params) : store.t("project.card.noActivity");
  }

  /** 排序 + 筛选后的可见项目（纯前端）；返回新数组不改 store 状态。 */
  function visibleProjects(): ProjectView[] {
    const filter = envFilter();
    let list = domain.projects();
    if (filter !== "all") {
      list = list.filter((item) => (item.environment ?? "").toLowerCase() === filter);
    }
    const sorted = [...list];
    const key = sortKey();
    sorted.sort((a, b) => {
      if (key === "name") return a.name.localeCompare(b.name);
      if (key === "runs") return (b.runCount ?? 0) - (a.runCount ?? 0);
      const at = new Date(b.lastActivityAt ?? b.updatedAt).getTime();
      const bt = new Date(a.lastActivityAt ?? a.updatedAt).getTime();
      return (Number.isFinite(at) ? at : 0) - (Number.isFinite(bt) ? bt : 0);
    });
    return sorted;
  }

  async function pickDir(): Promise<void> {
    const picked = await domain.pickDirectory();
    if (picked) createDir.set(picked);
  }

  async function loadWslDistros(): Promise<void> {
    if (store.isMobile) return;
    wslLoading.set(true);
    wslError.set(null);
    try {
      const raw = await store.commands.invoke<{ distros?: unknown }>(
        "session.environment.wsl-distros",
        {},
      );
      wslDistros.set(
        Array.isArray(raw?.distros)
          ? raw.distros.filter((value): value is string => typeof value === "string")
          : [],
      );
    } catch (e) {
      console.warn("[BedCode] wsl distros failed", e);
      wslDistros.set([]);
      wslError.set(store.t("project.form.wslNotDetected"));
    } finally {
      wslLoading.set(false);
    }
  }

  function onEnvChange(value: string): void {
    createEnv.set(value);
    if (value === "wsl2" && wslDistros().length === 0 && !wslError()) void loadWslDistros();
  }

  async function submitCreate(): Promise<void> {
    const workingDir = createDir().trim();
    if (!workingDir) {
      createError.set(store.t("project.form.required"));
      return;
    }
    createBusy.set(true);
    createError.set(null);
    try {
      const result = await domain.createProject({
        environment: createEnv(),
        workingDir,
        name: createName().trim() || undefined,
        wslDistro: createEnv() === "wsl2" ? createDistro() || undefined : undefined,
      });
      createOpen.set(false);
      createDir.set("");
      createName.set("");
      createDistro.set("");
      store.showToast(
        result.created ? store.t("project.toast.created") : store.t("project.toast.existed"),
        "success",
      );
      store.navigate(`/projects/${result.project.id}`);
    } catch (e) {
      console.error("[BedCode] project.create failed", e);
      createError.set(store.t("project.error.createFailed"));
    } finally {
      createBusy.set(false);
    }
  }

  async function openProject(project: ProjectView): Promise<void> {
    try {
      if (!store.isMobile) await domain.openProject(project.id);
      store.navigate(`/projects/${project.id}`);
    } catch (e) {
      console.error("[BedCode] project.open failed", e);
      store.showToast(store.t("project.error.openFailed"), "error");
    }
  }

  function openRename(project: ProjectView): void {
    renameTarget.set(project);
    renameName.set(project.name);
    renameError.set(null);
  }

  async function submitRename(): Promise<void> {
    const target = renameTarget();
    const name = renameName().trim();
    if (!target) return;
    if (!name) {
      renameError.set(store.t("project.form.required"));
      return;
    }
    try {
      await domain.renameProject(target.id, name);
      renameTarget.set(null);
      store.showToast(store.t("project.toast.renamed"), "success");
    } catch (e) {
      console.error("[BedCode] project.rename failed", e);
      renameError.set(store.t("project.error.renameFailed"));
    }
  }

  async function confirmRemove(): Promise<void> {
    const target = removeTarget();
    if (!target) return;
    removeError.set(null);
    try {
      await domain.removeProject(target.id);
      removeTarget.set(null);
      store.showToast(store.t("project.toast.removed"), "success");
    } catch (e) {
      console.error("[BedCode] project.remove failed", e);
      removeError.set(store.t("project.error.removeFailed"));
    }
  }

  const envOptions = () => availableEnvs().map((value) => ({ value, label: value }));
  const sortOptions = () => [
    { value: "recent", label: store.t("project.sort.recent") },
    { value: "name", label: store.t("project.sort.name") },
    { value: "runs", label: store.t("project.sort.runs") },
  ];
  const filterItems = () => [
    { value: "all", label: store.t("project.filter.all") },
    { value: "linux", label: "linux" },
    { value: "wsl2", label: "wsl2" },
    { value: "windows", label: "win" },
  ];

  return (
    <View testID="bedcode-projects" class="gap-3">
      <Card>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row min-w-0 flex-1 items-center gap-2">
            <FolderGlyph class="text-muted-foreground" />
            <Text role="header" class="text-base font-semibold text-foreground">
              {store.t("project.sidebar.title")}
            </Text>
            <If when={domain.projects().length > 0}>
              <Text testID="projects-count" class="text-xs tabular-nums text-muted-foreground">
                {String(domain.projects().length)}
              </Text>
            </If>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" testID="projects-refresh" onPress={() => void domain.loadProjects()}>
              <RefreshGlyph />
              <Text class="text-sm font-medium">{store.t("project.button.refresh")}</Text>
            </Button>
            <If when={!store.isMobile}>
              <Button size="sm" variant="primary" testID="projects-create" onPress={() => createOpen.set(true)}>
                <PlusGlyph class="[&_*]:bg-primary-foreground" />
                <Text class="text-sm font-medium">{store.t("project.button.new")}</Text>
              </Button>
            </If>
          </View>
        </View>
      </Card>

      <If when={!!domain.projectsError()}>
        <Notice tone="danger" testID="projects-error">{domain.projectsError() ?? ""}</Notice>
      </If>

      <If when={!store.isMobile && domain.projects().length > 0}>
        <View class="flex-row flex-wrap items-center gap-2">
          <SelectField
            value={sortKey()}
            options={sortOptions()}
            onChange={(value) => sortKey.set(value as SortKey)}
            size="sm"
            placeholder={store.t("project.sort.label")}
            accessibilityLabel={store.t("project.sort.label")}
            testID="projects-sort"
          />
          <Segmented
            value={envFilter()}
            items={filterItems()}
            onChange={(value) => envFilter.set(value)}
            accessibilityLabel={store.t("project.filter.all")}
            testID="projects-filter"
          />
        </View>
      </If>

      <If when={domain.projectsLoading()}>
        <Card testID="projects-loading">
          <Text class="text-xs text-muted-foreground">{store.t("session.operating.processing")}</Text>
        </Card>
      </If>

      <If when={domain.projects().length === 0 && !domain.projectsLoading()}>
        <EmptyState testID="projects-empty" title={store.t("project.empty.noProjects")} hint={store.t("project.empty.noProjectsHint")}>
          <If when={!store.isMobile}>
            <Button size="sm" variant="primary" onPress={() => createOpen.set(true)}>
              {store.t("project.button.new")}
            </Button>
          </If>
        </EmptyState>
      </If>

      <If when={domain.projects().length > 0 && visibleProjects().length === 0 && !domain.projectsLoading()}>
        <EmptyState testID="projects-filter-empty" title={store.t("project.empty.noProjects")} />
      </If>

      <View class={store.isMobile ? "gap-3" : "flex-row flex-wrap gap-3"}>
        <Each of={visibleProjects()} key={(project) => project.id}>
          {(project) => (
            <View
              testID={`project-card-${project().id}`}
              class={`gap-2 rounded-(--radius) border border-border bg-card p-4 ${
                store.isMobile ? "w-full" : "min-w-80 flex-1"
              }`}
            >
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                  {project().name}
                </Text>
                <If when={(project().activeRuns ?? 0) > 0}>
                  <View class="flex-row items-center gap-1 rounded-full bg-success-light px-2 py-0.5">
                    <View class="h-1.5 w-1.5 rounded-full bg-success" />
                    <Text class="text-xs text-success-ink">
                      {store.t("project.card.activeRuns", { n: project().activeRuns })}
                    </Text>
                  </View>
                </If>
                <Tag tone="muted">{envBadge(project().environment).toUpperCase()}</Tag>
              </View>

              <View class="flex-row items-center gap-2">
                <FolderGlyph class="text-muted-foreground" />
                <Text class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{project().workingDir}</Text>
              </View>

              <View class="flex-row flex-wrap items-center gap-3">
                <Text class="text-xs text-muted-foreground">
                  {store.t("project.card.lastActivity")}
                  <Text class="text-foreground">{relative(project().lastActivityAt)}</Text>
                </Text>
                <If when={!!project().lastAgentId}>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("project.card.lastAgent")}
                    <Text class="text-foreground">{project().lastAgentId ?? ""}</Text>
                  </Text>
                </If>
                <Text class="text-xs text-muted-foreground">
                  {store.t("project.card.runCount", { n: project().runCount })}
                </Text>
              </View>

              <View class="flex-row flex-wrap items-center gap-2 border-t border-border pt-2">
                <Button size="sm" variant="primary" testID={`project-open-${project().id}`} onPress={() => void openProject(project())}>
                  {store.t("project.button.open")}
                </Button>
                <If when={!store.isMobile}>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`project-open-code-${project().id}`}
                    onPress={() => void openProject(project())}
                  >
                    {store.t("project.button.openCode")}
                  </Button>
                  <View class="flex-1" />
                  <Button size="sm" variant="ghost" testID={`project-rename-${project().id}`} onPress={() => openRename(project())}>
                    {store.t("project.button.rename")}
                  </Button>
                  <Button size="sm" variant="danger" testID={`project-remove-${project().id}`} onPress={() => removeTarget.set(project())}>
                    {store.t("project.button.remove")}
                  </Button>
                </If>
              </View>
            </View>
          )}
        </Each>
      </View>

      <If when={createOpen()}>
        <Modal
          title={store.t("project.form.title.new")}
          onClose={() => createOpen.set(false)}
          testID="project-form"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => createOpen.set(false)}>
                {store.t("project.button.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="project-form-submit" busy={createBusy()} onPress={() => void submitCreate()}>
                {store.t("project.button.create")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!createError()}>
              <Notice tone="danger">{createError() ?? ""}</Notice>
            </If>
            <SelectField
              label={store.t("project.form.environment")}
              value={createEnv()}
              options={envOptions()}
              onChange={onEnvChange}
              testID="project-form-env"
            />
            <If when={createEnv() === "wsl2"}>
              <If when={wslLoading()}>
                <Hint>{store.t("project.form.wslInitializing")}</Hint>
              </If>
              <If when={!wslLoading() && wslDistros().length > 0}>
                <SelectField
                  label={store.t("project.form.wslDistro")}
                  value={createDistro()}
                  options={wslDistros().map((name) => ({ value: name, label: name }))}
                  onChange={(value) => createDistro.set(value)}
                  placeholder={store.t("project.form.wslDistroPlaceholder")}
                  testID="project-form-distro"
                />
              </If>
              <If when={!wslLoading() && !!wslError()}>
                <Hint tone="warning">{wslError() ?? ""}</Hint>
              </If>
            </If>
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                label={store.t("project.form.workingDir")}
                value={createDir()}
                onChange={(value) => createDir.set(value)}
                placeholder={store.t("project.form.workingDirPlaceholder")}
                testID="project-form-dir"
                class="min-w-56 flex-1"
              />
              <Button size="sm" variant="ghost" testID="project-form-browse" onPress={() => void pickDir()}>
                {store.t("project.button.browse")}
              </Button>
            </View>
            <TextField
              label={store.t("project.form.name")}
              value={createName()}
              onChange={(value) => createName.set(value)}
              placeholder={store.t("project.form.namePlaceholder")}
              testID="project-form-name"
            />
          </View>
        </Modal>
      </If>

      <If when={!!renameTarget()}>
        <Modal
          title={store.t("project.form.title.rename")}
          onClose={() => renameTarget.set(null)}
          testID="project-rename"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => renameTarget.set(null)}>
                {store.t("project.button.cancel")}
              </Button>
              <Button size="sm" variant="primary" testID="project-rename-save" onPress={() => void submitRename()}>
                {store.t("project.button.save")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={!!renameError()}>
              <Notice tone="danger">{renameError() ?? ""}</Notice>
            </If>
            <TextField
              label={store.t("project.form.name")}
              value={renameName()}
              onChange={(value) => renameName.set(value)}
              testID="project-rename-input"
            />
          </View>
        </Modal>
      </If>

      <If when={!!removeTarget()}>
        <ConfirmDialog
          title={store.t("project.confirm.removeTitle")}
          body={store.t("project.confirm.removeMsg", { name: removeTarget()?.name ?? "" })}
          cancelLabel={store.t("project.button.cancel")}
          confirmLabel={store.t("project.button.remove")}
          onClose={() => removeTarget.set(null)}
          onConfirm={() => void confirmRemove()}
          testID="project-remove-confirm"
        />
      </If>
      <If when={!!removeError()}>
        <Notice tone="danger">{removeError() ?? ""}</Notice>
      </If>
    </View>
  );
}