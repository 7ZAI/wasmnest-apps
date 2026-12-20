/**
 * 项目列表：目录 / 执行环境 / 最近活动与活跃运行；新建、重命名、移除与打开工作台。
 *
 * 目录选择走 `project.pick-dir`（宿主文件选择器），前端不直接读文件系统。
 */
import { signal } from "nsh";
import { Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, ConfirmDialog, EmptyState, Hint, Modal, Notice, SectionHeader, SelectField, Tag, TextField } from "../ui";
import { envBadge, relativeTimeSpec } from "./store";
import type { ProjectView } from "./types";

export function ProjectsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const domain = store.projects;
  const createOpen = signal(false);
  const createEnv = signal("linux");
  const createDir = signal("");
  const createName = signal("");
  const createError = signal<string | null>(null);
  const createBusy = signal(false);
  const renameTarget = signal<ProjectView | null>(null);
  const renameName = signal("");
  const renameError = signal<string | null>(null);
  const removeTarget = signal<ProjectView | null>(null);
  const removeError = signal<string | null>(null);

  queueMicrotask(() => {
    void domain.loadProjects();
  });

  function relative(iso: string | null | undefined): string {
    const spec = relativeTimeSpec(iso, Date.now());
    return spec ? store.t(spec.key, spec.params) : store.t("project.card.noActivity");
  }

  async function pickDir(): Promise<void> {
    const picked = await domain.pickDirectory();
    if (picked) createDir.set(picked);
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
      });
      createOpen.set(false);
      createDir.set("");
      createName.set("");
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

  return (
    <View testID="bedcode-projects" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("project.sidebar.title")}
          hint={store.t("project.empty.noProjectsHint")}
          aside={
            <View class="flex-row flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" testID="projects-refresh" onPress={() => void domain.loadProjects()}>
                {store.t("project.button.refresh")}
              </Button>
              <If when={!store.isMobile}>
                <Button size="sm" variant="primary" testID="projects-create" onPress={() => createOpen.set(true)}>
                  {store.t("project.button.new")}
                </Button>
              </If>
            </View>
          }
        />
        <If when={!!domain.projectsError()}>
          <Notice tone="danger" testID="projects-error">{domain.projectsError() ?? ""}</Notice>
        </If>
        <If when={domain.projects().length === 0 && !domain.projectsLoading()}>
          <EmptyState title={store.t("project.empty.noProjects")} hint={store.t("project.empty.noProjectsHint")} />
        </If>
        <View class="gap-2">
          <Each of={domain.projects()} key={(project) => project.id}>
            {(project) => (
              <View
                testID={`project-card-${project().id}`}
                class="gap-2 rounded-(--radius) border border-border bg-background p-3"
              >
                <View class="flex-row flex-wrap items-start justify-between gap-2">
                  <View class="min-w-0 flex-1 gap-0.5">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-sm font-semibold text-foreground">{project().name}</Text>
                      <Tag tone="muted">{envBadge(project().environment)}</Tag>
                      <If when={(project().activeRuns ?? 0) > 0}>
                        <Tag tone="ok">
                          {store.t("project.card.activeRuns", { count: project().activeRuns })}
                        </Tag>
                      </If>
                    </View>
                    <Text class="text-xs text-muted-foreground">{project().workingDir}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t("project.card.runCount", { count: project().runCount })} ·{" "}
                      {store.t("project.card.lastActivity")}: {relative(project().lastActivityAt)}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Button size="sm" variant="primary" testID={`project-open-${project().id}`} onPress={() => void openProject(project())}>
                      {store.t("project.button.open")}
                    </Button>
                    <If when={!store.isMobile}>
                      <Button size="sm" variant="ghost" testID={`project-rename-${project().id}`} onPress={() => openRename(project())}>
                        {store.t("project.button.rename")}
                      </Button>
                      <Button size="sm" variant="danger" testID={`project-remove-${project().id}`} onPress={() => removeTarget.set(project())}>
                        {store.t("project.button.remove")}
                      </Button>
                    </If>
                  </View>
                </View>
              </View>
            )}
          </Each>
        </View>
      </Card>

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
              options={[
                { value: "linux", label: store.t("project.form.env.linux") },
                { value: "wsl2", label: store.t("project.form.env.wsl2") },
                { value: "windows", label: store.t("project.form.env.windows") },
              ]}
              onChange={(value) => createEnv.set(value)}
              testID="project-form-env"
            />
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