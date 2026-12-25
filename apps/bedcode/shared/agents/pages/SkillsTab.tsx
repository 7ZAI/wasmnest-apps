/**
 * Agent Hub Skills：规范库列表、本地过滤 / skills.sh 联网搜索、分页、
 * GitHub 安装、本地导入、分发与删除。点击条目进入只读 Markdown 预览二级页，
 * 行内「编辑」进入编辑二级页；布局与交互对齐 Tauri SkillsTab。
 */
import { signal, Text, View } from "nsh";
import type { BedcodeStore } from "../../store";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Hint,
  Notice,
  Segmented,
  Tag,
  TextField,
} from "../../ui";
import {
  filterLocalSkills,
  formatInstalls,
  installCommand,
  isOfficialSource,
  trustTier,
} from "../skillText";
import type { SkillEntry, SkillSearchHit } from "../types";

const SKILL_PAGE_SIZE = 10;

function pagerRange(page: number, total: number): { from: number; to: number; total: number } {
  const from = total === 0 ? 0 : (page - 1) * SKILL_PAGE_SIZE + 1;
  return { from, to: Math.min(page * SKILL_PAGE_SIZE, total), total };
}

function Pager(props: {
  page: number;
  pageCount: number;
  range: { from: number; to: number; total: number };
  testID: string;
  store: BedcodeStore;
  onPage: (page: number) => void;
}) {
  const store = props.store;
  return (
    <View
      testID={props.testID}
      class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border pt-2"
    >
      <View class="flex-row flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="ghost"
          testID={`${props.testID}-prev`}
          disabled={props.page <= 1}
          onPress={() => props.onPage(props.page - 1)}
        >
          {store.t("hub.skill.pager.prev")}
        </Button>
        <Text class="text-xs tabular-nums text-foreground" testID={`${props.testID}-page`}>
          {props.page} / {props.pageCount}
        </Text>
        <Button
          size="sm"
          variant="ghost"
          testID={`${props.testID}-next`}
          disabled={props.page >= props.pageCount}
          onPress={() => props.onPage(props.page + 1)}
        >
          {store.t("hub.skill.pager.next")}
        </Button>
      </View>
      <Text class="text-xs text-muted-foreground">
        {store.t("hub.skill.pager.range", props.range)}
      </Text>
    </View>
  );
}

export function SkillsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const detection = () => agentsMeta.detection();

  const query = signal("");
  const searchMode = signal<"local" | "remote">("local");
  const searching = signal(false);
  const searchResults = signal<SkillSearchHit[] | null>(null);
  const searchError = signal<string | null>(null);
  const localPage = signal(1);
  const remotePage = signal(1);

  const showGithubForm = signal(false);
  const githubUrl = signal("");
  const githubError = signal<string | null>(null);
  const githubExists = signal<string[] | null>(null);

  const importPending = signal<{ path: string; name: string } | null>(null);
  const importError = signal<string | null>(null);

  const deleteTarget = signal<SkillEntry | null>(null);
  const deleteError = signal<string | null>(null);

  const targetAgents = () => agentsMeta.agents().filter((agent) => agent.capabilities.skills);
  const state = () => agentsMeta.skills();
  const skills = () => state()?.skills ?? [];
  const scanning = () => state()?.status === "scanning";
  const busy = () => scanning() || state()?.importing === true || agentsMeta.skillsGithubBusy();
  const authGranted = () => detection()?.authGranted !== false;

  const localQuery = () => query().trim();
  const visibleRows = () => filterLocalSkills(skills(), query());
  const localPageCount = () => Math.max(1, Math.ceil(visibleRows().length / SKILL_PAGE_SIZE));
  const safeLocalPage = () => Math.min(localPage(), localPageCount());
  const localPageRows = () => {
    const start = (safeLocalPage() - 1) * SKILL_PAGE_SIZE;
    return visibleRows().slice(start, start + SKILL_PAGE_SIZE);
  };
  const remotePageCount = () => Math.max(1, Math.ceil((searchResults() ?? []).length / SKILL_PAGE_SIZE));
  const safeRemotePage = () => Math.min(remotePage(), remotePageCount());
  const remotePageRows = () => {
    const start = (safeRemotePage() - 1) * SKILL_PAGE_SIZE;
    return (searchResults() ?? []).slice(start, start + SKILL_PAGE_SIZE);
  };

  function targetSummary(target: string): { status: "ok" | "warn" | "neutral"; count: number } {
    const all = skills();
    if (all.length === 0) return { status: "neutral", count: 0 };
    let bad = 0;
    for (const entry of all) {
      if (entry.distribution[target]?.status !== "distributed") bad++;
    }
    if (bad === 0) return { status: "ok", count: 0 };
    return { status: "warn", count: bad };
  }

  function skippedNames(): string[] {
    return agentsMeta.agents().filter((agent) => !agent.capabilities.skills).map((agent) => agent.displayName);
  }

  function distributionTags(entry: SkillEntry): Array<{ target: string; status: "distributed" | "stale" }> {
    const out: Array<{ target: string; status: "distributed" | "stale" }> = [];
    for (const agent of targetAgents()) {
      const status = entry.distribution[agent.id]?.status;
      if (status === "distributed" || status === "stale") out.push({ target: agent.id, status });
    }
    return out;
  }

  function openPreview(dir: string): void {
    store.navigate(`/agents/skills/preview/${encodeURIComponent(dir)}`);
  }

  function openEditor(dir: string): void {
    store.navigate(`/agents/skills/edit/${encodeURIComponent(dir)}`);
  }

  async function installGithub(overwrite = false): Promise<void> {
    const url = githubUrl().trim();
    if (!url) return;
    githubExists.set(null);
    githubError.set(null);
    const result = await agentsMeta.installGithubSkill(url, overwrite);
    if (!result) {
      githubError.set(store.t("hub.skill.github.failed"));
      return;
    }
    if (result.exists?.length) {
      githubExists.set(result.exists);
      return;
    }
    if (result.installed) {
      githubUrl.set("");
      showGithubForm.set(false);
      store.showToast(store.t("hub.skills.github.success"), "success");
      await agentsMeta.scanSkills();
      return;
    }
    githubError.set(result.error || store.t("hub.skill.github.unreachable"));
  }

  async function importLocal(force = false, path?: string): Promise<void> {
    importError.set(null);
    const result = await agentsMeta.importLocalSkill(path ? { path, force } : { force });
    if (!result) {
      importError.set(store.t("hub.skill.import.failed"));
      return;
    }
    if (result.picked === false && !result.exists && !result.auth) return;
    if (result.auth === false) {
      importError.set(store.t("hub.skill.import.authDenied"));
      return;
    }
    if (result.exists && result.path) {
      importPending.set({ path: result.path, name: result.name ?? result.path });
      return;
    }
    importPending.set(null);
    store.showToast(store.t("hub.skills.import.success"), "success");
    await agentsMeta.scanSkills();
  }

  async function confirmDelete(): Promise<void> {
    const target = deleteTarget();
    if (!target) return;
    deleteError.set(null);
    const result = await agentsMeta.deleteSkill(target.dir);
    if (!result.started) {
      deleteError.set(result.error ?? store.t("hub.skill.deleteFailed"));
      return;
    }
    deleteTarget.set(null);
    await agentsMeta.scanSkills();
  }

  async function runSearch(): Promise<void> {
    const q = localQuery();
    if (!q || searching()) return;
    searching.set(true);
    searchError.set(null);
    searchResults.set(null);
    remotePage.set(1);
    try {
      const response = await agentsMeta.searchSkills(q);
      if (!response) {
        searchError.set(store.t("hub.skill.search.failed"));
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
      searchError.set(result.exists.join(", "));
    } else {
      searchError.set(store.t("hub.skill.search.installFailed"));
    }
  }

  return (
    <View testID="panel-skills" class="gap-3">
      <If when={!authGranted()}>
        <Notice tone="warning" testID="skills-auth">
          {store.t("hub.auth.banner")}
        </Notice>
      </If>

      <Card>
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t("hub.tab.skills")}
          </Text>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy()}
              onPress={() => void agentsMeta.scanSkills()}
            >
              {scanning() ? store.t("hub.skill.scanning") : store.t("hub.skill.scan")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              testID="import-local"
              disabled={!authGranted() || busy()}
              onPress={() => void importLocal()}
            >
              {store.t("hub.skill.import.action")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="open-github"
              disabled={!authGranted()}
              onPress={() => showGithubForm.set(!showGithubForm())}
            >
              {store.t("hub.skill.github.action")}
            </Button>
          </View>
        </View>

        <View class="gap-1.5" testID="skill-search">
          <View class="flex-row flex-wrap items-end gap-2">
            <TextField
              value={query()}
              onChange={(value) => {
                query.set(value);
                localPage.set(1);
              }}
              placeholder={store.t("hub.skill.search.placeholder")}
              testID="skill-search-input"
              class="min-w-56 flex-1"
            />
            <Segmented
              value={searchMode()}
              items={[
                { value: "local", label: store.t("hub.skill.search.local"), testID: "search-mode-local" },
                { value: "remote", label: store.t("hub.skill.search.remote"), testID: "search-mode-remote" },
              ]}
              onChange={(value) => {
                searchMode.set(value as "local" | "remote");
                searchError.set(null);
              }}
              accessibilityLabel={store.t("hub.skill.search.modeLabel")}
              testID="skill-search-modes"
            />
            <If when={searchMode() === "remote"}>
              <Button
                size="md"
                variant="primary"
                testID="search-remote-go"
                busy={searching()}
                disabled={!localQuery()}
                onPress={() => void runSearch()}
              >
                {searching() ? store.t("hub.skill.search.searching") : store.t("hub.skill.search.action")}
              </Button>
            </If>
          </View>
          <Hint testID="skill-search-hint">
            {searchMode() === "local"
              ? store.t("hub.skill.search.localHint", { n: visibleRows().length, total: skills().length })
              : store.t("hub.skill.search.remoteHint")}
          </Hint>
        </View>

        <View class="flex-row flex-wrap items-center gap-2">
          <Tag tone="muted">
            {store.t("hub.skill.library", { root: state()?.libraryRoot ?? "", n: skills().length })}
          </Tag>
          <Each of={targetAgents()} key={(agent) => agent.id}>
            {(agent) => {
              const summary = targetSummary(agent().id);
              return (
                <Tag tone={summary.status === "ok" ? "ok" : summary.status === "warn" ? "warn" : "muted"}>
                  {summary.status === "ok"
                    ? store.t("hub.skill.targetSync", { name: agent().displayName })
                    : summary.status === "warn"
                      ? store.t("hub.skill.targetStale", { name: agent().displayName, n: summary.count })
                      : store.t("hub.skill.targetIdle", { name: agent().displayName })}
                </Tag>
              );
            }}
          </Each>
          <If when={skippedNames().length > 0}>
            <Tag tone="muted">
              {store.t("hub.skill.targetNoConvention", { names: skippedNames().join(" · ") })}
            </Tag>
          </If>
        </View>

        <If when={state()?.status === "error" && !!state()?.error}>
          <Notice tone="danger">{store.t("hub.skill.scanError")}</Notice>
        </If>

        <If when={showGithubForm()}>
          <Card testID="github-form" class="gap-2">
            <Text class="text-sm font-medium text-foreground">{store.t("hub.skill.github.title")}</Text>
            <View class="flex-row flex-wrap items-end gap-2">
              <TextField
                value={githubUrl()}
                onChange={(value) => githubUrl.set(value)}
                placeholder={store.t("hub.skill.github.urlPlaceholder")}
                testID="github-url"
                class="min-w-56 flex-1"
              />
              <Button
                size="md"
                variant="primary"
                busy={agentsMeta.skillsGithubBusy()}
                disabled={busy() || !githubUrl().trim()}
                onPress={() => void installGithub(false)}
              >
                {agentsMeta.skillsGithubBusy()
                  ? store.t("hub.skill.github.installing")
                  : store.t("hub.skill.github.install")}
              </Button>
            </View>
            <Hint>{store.t("hub.skill.github.hint")}</Hint>
            <If when={!!githubExists()?.length}>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <Text class="text-xs text-warning-ink">
                  {store.t("hub.skill.github.exists", { names: (githubExists() ?? []).join(", ") })}
                </Text>
                <Button size="sm" variant="ghost" testID="github-overwrite" onPress={() => void installGithub(true)}>
                  {store.t("hub.skill.github.overwrite")}
                </Button>
              </View>
            </If>
            <If when={!!githubError()}>
              <Notice tone="danger" testID="github-error">{githubError() ?? ""}</Notice>
            </If>
          </Card>
        </If>

        <If when={!!importPending()}>
          <View testID="import-confirm" class="flex-row flex-wrap items-center justify-between gap-2">
            <Text class="text-xs text-warning-ink">
              {store.t("hub.skill.import.exists", { name: importPending()?.name ?? "" })}
            </Text>
            <Button size="sm" variant="ghost" onPress={() => void importLocal(true, importPending()?.path)}>
              {store.t("hub.skill.import.overwrite")}
            </Button>
          </View>
        </If>
        <If when={!!importError()}>
          <Notice tone="danger">{importError() ?? ""}</Notice>
        </If>
      </Card>

      <If when={searchMode() === "local"}>
        <Card class="gap-2">
          <If when={!scanning() && skills().length === 0}>
            <EmptyState title={store.t("hub.skill.empty")} hint={store.t("hub.skill.emptyHint")} />
          </If>
          <If when={!scanning() && skills().length > 0 && visibleRows().length === 0}>
            <EmptyState
              testID="skill-search-no-match"
              title={store.t("hub.skill.search.noMatch", { q: localQuery() })}
              hint={store.t("hub.skill.search.noMatchHint")}
            />
          </If>
          <Each of={localPageRows()} key={(entry) => entry.dir}>
            {(entry) => {
              const tags = distributionTags(entry());
              return (
                <View
                  testID={`skill-row-${entry().dir}`}
                  class="gap-1.5 border-b border-border py-2 last:border-b-0"
                >
                  <Button
                    size="sm"
                    variant="ghost"
                    justify="start"
                    accessibilityLabel={`${store.t("hub.skill.preview.title")} ${entry().name}`}
                    testID={`skill-open-${entry().dir}`}
                    onPress={() => openPreview(entry().dir)}
                    class="w-full"
                  >
                    <View class="min-w-0 flex-1 gap-0.5">
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Text class="text-sm font-medium text-foreground">{entry().name}</Text>
                        <Text class="font-mono text-xs text-muted-foreground">{entry().dir}</Text>
                      </View>
                      <Text class="text-xs text-muted-foreground">
                        {entry().description ?? store.t("hub.skills.noDescription")}
                      </Text>
                    </View>
                  </Button>
                  <View class="flex-row flex-wrap items-center justify-between gap-2">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <If when={tags.length === 0}>
                        <Tag tone="muted">{store.t("hub.skill.status.libraryOnly")}</Tag>
                      </If>
                      <Each of={tags} key={(tag) => tag.target}>
                        {(tag) => (
                          <Tag tone={tag().status === "distributed" ? "ok" : "warn"}>
                            {tag().status === "distributed"
                              ? store.t("hub.skill.status.synced", { name: tag().target })
                              : store.t("hub.skill.status.stale", { name: tag().target })}
                          </Tag>
                        )}
                      </Each>
                    </View>
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        testID={`edit-${entry().dir}`}
                        onPress={() => openEditor(entry().dir)}
                      >
                        {store.t("hub.skill.edit")}
                      </Button>
                      <Button
                        size="sm"
                        variant={tags.length === 0 || tags.some((tag) => tag.status === "stale") ? "primary" : "ghost"}
                        testID={`distribute-${entry().dir}`}
                        disabled={busy() || agentsMeta.skillsDistributing() !== null || !authGranted()}
                        onPress={() => void agentsMeta.distributeSkill(entry().dir)}
                      >
                        {agentsMeta.skillsDistributing() === entry().dir
                          ? store.t("hub.skill.distributing")
                          : tags.some((tag) => tag.status === "stale")
                            ? store.t("hub.skill.redistribute")
                            : store.t("hub.skill.distribute")}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        testID={`delete-${entry().dir}`}
                        disabled={busy() || !authGranted()}
                        onPress={() => deleteTarget.set(entry())}
                      >
                        {store.t("hub.skill.delete")}
                      </Button>
                    </View>
                  </View>
                  <If when={!!entry().error}>
                    <Notice tone="danger">{entry().error ?? ""}</Notice>
                  </If>
                </View>
              );
            }}
          </Each>
          <If when={localPageCount() > 1}>
            <Pager
              testID="skills-pager"
              store={store}
              page={safeLocalPage()}
              pageCount={localPageCount()}
              range={pagerRange(safeLocalPage(), visibleRows().length)}
              onPage={(page) => localPage.set(page)}
            />
          </If>
        </Card>
      </If>

      <If when={searchMode() === "remote"}>
        <Card class="gap-2" testID="search-results">
          <If when={searching()}>
            <EmptyState title={store.t("hub.skill.search.searching")} hint={store.t("hub.skill.search.remoteHint")} />
          </If>
          <If when={!searching() && !!searchError()}>
            <Notice tone="danger" testID="search-error">{searchError() ?? ""}</Notice>
          </If>
          <If when={!searching() && !searchError() && searchResults() === null}>
            <EmptyState
              testID="search-idle"
              title={store.t("hub.skill.search.remoteIdle")}
              hint={store.t("hub.skill.search.remoteHint")}
            />
          </If>
          <If when={!searching() && !searchError() && (searchResults() ?? []).length === 0}>
            <EmptyState
              testID="search-empty"
              title={store.t("hub.skill.search.remoteEmpty", { q: localQuery() })}
              hint={store.t("hub.skill.search.remoteEmptyHint")}
            />
          </If>
          <If when={!searching() && (searchResults() ?? []).length > 0}>
            <Hint>
              {store.t("hub.skill.search.count", { n: searchResults()?.length ?? 0, q: localQuery() })}
            </Hint>
            <Each of={remotePageRows()} key={(hit) => hit.id}>
              {(hit) => {
                const tier = trustTier(hit().installs);
                return (
                  <View
                    testID={`search-result-${hit().id}`}
                    class="gap-1 border-b border-border py-2 last:border-b-0"
                  >
                    <View class="flex-row flex-wrap items-center justify-between gap-2">
                      <View class="min-w-0 flex-1 gap-0.5">
                        <Text class="text-sm font-medium text-foreground">{hit().name}</Text>
                        <Text class="font-mono text-xs text-muted-foreground">{installCommand(hit())}</Text>
                        <Text class="font-mono text-xs text-muted-foreground">{hit().url}</Text>
                      </View>
                      <Button
                        size="sm"
                        variant="primary"
                        testID={`search-install-${hit().id}`}
                        disabled={!hit().installable || !authGranted()}
                        onPress={() => void installHit(hit())}
                      >
                        {hit().installable
                          ? store.t("hub.skill.search.install")
                          : store.t("hub.skill.search.notInstallable")}
                      </Button>
                    </View>
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Tag tone={tier === "high" ? "ok" : tier === "low" ? "warn" : "muted"}>
                        {tier === "high"
                          ? store.t("hub.skill.search.trustHigh")
                          : tier === "mid"
                            ? store.t("hub.skill.search.trustMid")
                            : store.t("hub.skill.search.trustLow")}
                      </Tag>
                      <Tag tone="muted">
                        {store.t("hub.skill.search.installs", { n: formatInstalls(hit().installs) })}
                      </Tag>
                      <If when={isOfficialSource(hit().source)}>
                        <Tag tone="ok">{store.t("hub.skill.search.official")}</Tag>
                      </If>
                      <If when={hit().installable === false}>
                        <Tag tone="warn">{store.t("hub.skill.search.notGitHub")}</Tag>
                      </If>
                    </View>
                  </View>
                );
              }}
            </Each>
            <If when={remotePageCount() > 1}>
              <Pager
                testID="search-pager"
                store={store}
                page={safeRemotePage()}
                pageCount={remotePageCount()}
                range={pagerRange(safeRemotePage(), searchResults()?.length ?? 0)}
                onPage={(page) => remotePage.set(page)}
              />
            </If>
          </If>
        </Card>
      </If>

      <If when={!!deleteError()}>
        <Notice tone="danger" testID="skill-delete-error">{deleteError() ?? ""}</Notice>
      </If>

      <If when={deleteTarget() !== null}>
        <ConfirmDialog
          title={store.t("hub.skills.deleteTitle")}
          body={store.t("hub.skills.deleteBody", { name: deleteTarget()?.name ?? "" })}
          cancelLabel={store.t("hub.boot.cancel")}
          confirmLabel={store.t("hub.skills.delete")}
          onClose={() => deleteTarget.set(null)}
          onConfirm={() => void confirmDelete()}
          testID="delete-confirm"
        />
      </If>
    </View>
  );
}
