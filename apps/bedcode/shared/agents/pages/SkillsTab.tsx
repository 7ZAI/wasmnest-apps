/**
 * Agent Hub Skills：规范库扫描、编辑、分发、删除、本地导入、GitHub 安装与
 * 联网搜索。所有动作结果经 `plugin:bedcode:skills` 回流；扫描在途由 store
 * 的对账看门狗兜底，避免界面永久停在「扫描中」。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../../store";
import { Button, Card, ConfirmDialog, EmptyState, Hint, Modal, Notice, SectionHeader, Tag, TextField } from "../../ui";
import type { SkillEntry, SkillSearchHit } from "../types";

function distributionTone(status: string): "ok" | "warn" | "muted" {
  if (status === "distributed") return "ok";
  if (status === "stale") return "warn";
  return "muted";
}

export function SkillsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const githubUrl = signal("");
  const githubError = signal<string | null>(null);
  const githubExists = signal<string[] | null>(null);
  const searchQuery = signal("");
  const searchResults = signal<SkillSearchHit[] | null>(null);
  const searchError = signal<string | null>(null);
  const searching = signal(false);
  const deleteTarget = signal<SkillEntry | null>(null);
  const deleteError = signal<string | null>(null);

  const editorDir = signal<string | null>(null);
  const editorName = signal("");
  const editorContent = signal("");
  const editorBase = signal("");
  const editorError = signal<string | null>(null);
  const editorSaving = signal(false);
  const editorConflict = signal<string | null>(null);

  const state = () => agentsMeta.skills();
  const skills = () => state()?.skills ?? [];
  const targets = () => Object.keys(state()?.targets ?? {});

  function distributionLabel(entry: SkillEntry): string {
    const values = Object.values(entry.distribution ?? {});
    if (values.length === 0) return store.t("hub.skills.dist.none");
    if (values.every((value) => value.status === "distributed")) {
      return store.t("hub.skills.dist.distributed");
    }
    if (values.some((value) => value.status === "stale")) return store.t("hub.skills.dist.stale");
    return store.t("hub.skills.dist.partial");
  }

  async function openEditor(entry: SkillEntry): Promise<void> {
    editorError.set(null);
    editorConflict.set(null);
    const detail = await agentsMeta.readSkill(entry.dir);
    if (!detail) {
      editorError.set(store.t("hub.skills.editor.readFailed"));
      return;
    }
    editorDir.set(entry.dir);
    editorName.set(detail.name);
    editorContent.set(detail.content);
    editorBase.set(detail.content);
  }

  async function saveEditor(force = false): Promise<void> {
    const dir = editorDir();
    if (!dir) return;
    editorSaving.set(true);
    editorError.set(null);
    try {
      const result = await agentsMeta.saveSkill(dir, editorBase(), editorContent(), force);
      if (result.saved) {
        editorDir.set(null);
        editorConflict.set(null);
        await agentsMeta.scanSkills();
        return;
      }
      if (result.conflict && typeof result.current === "string") {
        editorConflict.set(result.current);
        return;
      }
      editorError.set(store.t("hub.skills.editor.saveFailed"));
    } finally {
      editorSaving.set(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget();
    if (!target) return;
    deleteError.set(null);
    const result = await agentsMeta.deleteSkill(target.dir);
    if (!result.started) {
      deleteError.set(result.error ?? store.t("hub.skills.deleteFailed"));
      return;
    }
    deleteTarget.set(null);
    await agentsMeta.scanSkills();
  }

  async function installGithub(overwrite = false): Promise<void> {
    const url = githubUrl().trim();
    if (!url) return;
    githubError.set(null);
    const result = await agentsMeta.installGithubSkill(url, overwrite);
    if (!result) {
      githubError.set(store.t("hub.skills.github.failed"));
      return;
    }
    if (result.exists?.length) {
      githubExists.set(result.exists);
      return;
    }
    githubExists.set(null);
    if (!result.installed) {
      githubError.set(result.error || store.t("hub.skills.github.failed"));
      return;
    }
    githubUrl.set("");
    store.showToast(store.t("hub.skills.github.success"), "success");
    await agentsMeta.scanSkills();
  }

  async function importLocal(force = false, path?: string): Promise<void> {
    const result = await agentsMeta.importLocalSkill(path ? { path, force } : { force });
    if (!result) {
      githubError.set(store.t("hub.skills.import.failed"));
      return;
    }
    if (result.picked === false && !result.exists && !result.auth) return;
    if (result.exists && result.path) {
      await importLocal(true, result.path);
      return;
    }
    if (result.auth) {
      githubError.set(store.t("hub.skills.import.auth"));
      return;
    }
    store.showToast(store.t("hub.skills.import.success"), "success");
    await agentsMeta.scanSkills();
  }

  async function runSearch(): Promise<void> {
    const query = searchQuery().trim();
    if (!query) return;
    searching.set(true);
    searchError.set(null);
    try {
      const response = await agentsMeta.searchSkills(query);
      if (!response) {
        searchError.set(store.t("hub.skills.search.failed"));
        searchResults.set(null);
        return;
      }
      if (response.error) searchError.set(response.error);
      searchResults.set(response.results ?? []);
    } finally {
      searching.set(false);
    }
  }

  async function installHit(hit: SkillSearchHit): Promise<void> {
    if (!hit.installable) return;
    const result = await agentsMeta.installGithubSkill(hit.url, false, hit.skillId);
    if (result?.installed) {
      store.showToast(store.t("hub.skills.github.success"), "success");
      await agentsMeta.scanSkills();
    } else if (result?.exists?.length) {
      store.showToast(store.t("hub.skills.github.exists", { names: result.exists.join(", ") }), "error");
    } else {
      store.showToast(store.t("hub.skills.github.failed"), "error");
    }
  }

  return (
    <View testID="panel-skills" class="gap-3">
      <Card>
        <SectionHeader
          title={store.t("hub.skills.title")}
          hint={store.t("hub.skills.hint")}
          aside={
            <Button
              size="sm"
              testID="skills-scan"
              disabled={state()?.status === "scanning"}
              onPress={() => void agentsMeta.scanSkills()}
            >
              {state()?.status === "scanning" ? store.t("hub.skills.scanning") : store.t("hub.skills.scan")}
            </Button>
          }
        />
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-muted-foreground">
            {store.t("hub.skills.library", { root: state()?.libraryRoot ?? "—" })}
          </Text>
          <If when={state()?.status === "error"}>
            <Tag tone="bad">{store.t("hub.skills.scanFailed")}</Tag>
          </If>
          <If when={!!state()?.error && state()?.error !== "scan-interrupted"}>
            <Text class="text-xs text-danger-ink">{state()?.error}</Text>
          </If>
        </View>

        <View class="flex-row flex-wrap items-end gap-2">
          <TextField
            label={store.t("hub.skills.github.label")}
            value={githubUrl()}
            onChange={(value) => githubUrl.set(value)}
            placeholder={store.t("hub.skills.github.placeholder")}
            testID="skills-github-url"
            class="min-w-56 flex-1"
          />
          <Button size="sm" testID="skills-github-install" busy={agentsMeta.skillsGithubBusy()} onPress={() => void installGithub()}>
            {store.t("hub.skills.github.install")}
          </Button>
          <Button size="sm" variant="ghost" testID="skills-import-local" onPress={() => void importLocal()}>
            {store.t("hub.skills.import.action")}
          </Button>
        </View>
        <If when={!!githubError()}>
          <Notice tone="danger" testID="skills-github-error">{githubError() ?? ""}</Notice>
        </If>
        <If when={!!githubExists()?.length}>
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-xs text-warning-ink">
              {store.t("hub.skills.github.exists", { names: (githubExists() ?? []).join(", ") })}
            </Text>
            <Button size="sm" variant="danger" testID="skills-github-overwrite" onPress={() => void installGithub(true)}>
              {store.t("hub.skills.github.overwrite")}
            </Button>
          </View>
        </If>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.skills.search.title")} hint={store.t("hub.skills.search.hint")} />
        <View class="flex-row flex-wrap items-end gap-2">
          <TextField
            value={searchQuery()}
            onChange={(value) => searchQuery.set(value)}
            placeholder={store.t("hub.skills.search.placeholder")}
            testID="skills-search-input"
            class="min-w-56 flex-1"
          />
          <Button size="sm" testID="skills-search-run" busy={searching()} onPress={() => void runSearch()}>
            {searching() ? store.t("hub.skills.search.searching") : store.t("hub.skills.search.action")}
          </Button>
        </View>
        <If when={!!searchError()}>
          <Notice tone="danger">{searchError() ?? ""}</Notice>
        </If>
        <Each of={searchResults() ?? []} key={(hit) => hit.id}>
          {(hit) => (
            <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border py-1.5 last:border-b-0">
              <View class="min-w-0 flex-1">
                <Text class="text-sm text-foreground">{hit().name}</Text>
                <Text class="text-xs text-muted-foreground">
                  {hit().source} · {store.t("hub.skills.search.installs", { count: hit().installs })}
                </Text>
              </View>
              <Button
                size="sm"
                variant="ghost"
                disabled={!hit().installable}
                onPress={() => void installHit(hit())}
              >
                {hit().installable ? store.t("hub.skills.search.install") : store.t("hub.skills.search.notInstallable")}
              </Button>
            </View>
          )}
        </Each>
      </Card>

      <Card>
        <SectionHeader title={store.t("hub.skills.listTitle")} />
        <If when={skills().length === 0}>
          <EmptyState title={store.t("hub.skills.empty")} hint={store.t("hub.skills.emptyHint")} />
        </If>
        <Each of={skills()} key={(entry) => entry.dir}>
          {(entry) => (
            <View
              testID={`skill-row-${entry().dir}`}
              class="gap-1.5 border-b border-border py-2 last:border-b-0"
            >
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <View class="min-w-0 flex-1">
                  <View class="flex-row items-center gap-2">
                    <Text class="text-sm font-medium text-foreground">{entry().name}</Text>
                    <Tag tone={distributionTone(entry().distribution ? Object.values(entry().distribution)[0]?.status ?? "none" : "none")}>
                      {distributionLabel(entry())}
                    </Tag>
                  </View>
                  <Text class="text-xs text-muted-foreground">
                    {entry().description ?? store.t("hub.skills.noDescription")}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("hub.skills.fileCount", { count: entry().files?.length ?? 0 })}
                  </Text>
                </View>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Button size="sm" variant="ghost" testID={`skill-edit-${entry().dir}`} onPress={() => void openEditor(entry())}>
                    {store.t("hub.skills.edit")}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={agentsMeta.skillsDistributing() === entry().dir}
                    onPress={() => void agentsMeta.distributeSkill(entry().dir)}
                  >
                    {store.t("hub.skills.distribute")}
                  </Button>
                  <Button size="sm" variant="danger" testID={`skill-delete-${entry().dir}`} onPress={() => deleteTarget.set(entry())}>
                    {store.t("hub.skills.delete")}
                  </Button>
                </View>
              </View>
              <If when={!!entry().error}>
                <Notice tone="danger">{entry().error ?? ""}</Notice>
              </If>
              <View class="flex-row flex-wrap gap-2">
                <Each of={targets()} key={(target) => target}>
                  {(target) => {
                    const dist = entry().distribution?.[target()];
                    return (
                      <Tag
                        tone={
                          dist?.status === "distributed"
                            ? "ok"
                            : dist?.status === "stale"
                              ? "warn"
                              : "muted"
                        }
                      >
                        {target()}
                        {dist?.status === "stale" ? ` (${dist.missingFiles.length + dist.staleFiles.length})` : ""}
                      </Tag>
                    );
                  }}
                </Each>
              </View>
            </View>
          )}
        </Each>
      </Card>

      <If when={!!deleteError()}>
        <Notice tone="danger">{deleteError() ?? ""}</Notice>
      </If>

      <If when={deleteTarget() !== null}>
        <ConfirmDialog
          title={store.t("hub.skills.deleteTitle")}
          body={store.t("hub.skills.deleteBody", { name: deleteTarget()?.name ?? "" })}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.skills.delete")}
          onClose={() => deleteTarget.set(null)}
          onConfirm={() => void confirmDelete()}
          testID="skills-delete-confirm"
        />
      </If>

      <If when={!!editorDir()}>
        <Modal
          title={store.t("hub.skills.editor.title", { name: editorName() })}
          onClose={() => editorDir.set(null)}
          testID="skills-editor"
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="secondary" onPress={() => editorDir.set(null)}>
                {store.t("hub.boot.close")}
              </Button>
              <Button size="sm" variant="primary" testID="skills-editor-save" busy={editorSaving()} onPress={() => void saveEditor()}>
                {store.t("hub.skills.editor.save")}
              </Button>
            </View>
          }
        >
          <View class="gap-2">
            <If when={!!editorError()}>
              <Notice tone="danger">{editorError() ?? ""}</Notice>
            </If>
            <If when={!!editorConflict()}>
              <Notice tone="warning">
                {store.t("hub.skills.editor.conflict")}
              </Notice>
              <Scroll class="max-h-40 rounded-(--radius) bg-muted p-2">
                <Each of={(editorConflict() ?? "").split("\n")} key={(_line, index) => String(index)}>
                  {(line) => <Text class="font-mono text-xs">{line()}</Text>}
                </Each>
              </Scroll>
              <Button size="sm" variant="danger" testID="skills-editor-force" onPress={() => void saveEditor(true)}>
                {store.t("hub.skills.editor.overwrite")}
              </Button>
            </If>
            <Scroll class="max-h-96">
              <TextField
                value={editorContent()}
                onChange={(value) => editorContent.set(value)}
                multiline
                testID="skills-editor-content"
                accessibilityLabel={store.t("hub.skills.editor.content")}
                class="min-h-72"
              />
            </Scroll>
          </View>
        </Modal>
      </If>
    </View>
  );
}