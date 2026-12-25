/**
 * Agent Hub 会话日志一级页：日志来源（折叠区：内置 / 自定义目录、扫描计数、增删目录）
 * + 多条件查询 + 按页会话列表；点击会话行进二级页查看对话记录与恢复会话。
 *
 * 列表按页替换（不是追加）；查询条件变化回第一页。
 */
import { signal } from "nsh";
import { Text, View } from "nsh";
import type { BedcodeStore } from "../../store";
import {
  Button,
  Card,
  ChevronGlyph,
  EmptyState,
  Notice,
  SelectField,
  Tag,
  TextField,
} from "../../ui";
import { formatDuration, formatTime } from "../store";
import type { UsageSource } from "../types";

function sourceKind(source: UsageSource): "jsonl" | "sqlite" {
  return source.kind === "sqlite" ? "sqlite" : "jsonl";
}

function suggestSourceName(path: string): string {
  const base = path.split(/[\\/]/).filter(Boolean).pop() ?? "logs";
  const cleaned = base
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 32);
  return cleaned || "logs";
}

function abbreviatePath(path: string, home: string): string {
  if (!path) return "—";
  if (home && (path === home || path.startsWith(`${home}/`))) return `~${path.slice(home.length)}`;
  return path;
}

function sourceErrorText(store: BedcodeStore, code: string | null | undefined): string {
  if (!code) return "";
  const match = code.match(/sources\.error\.([A-Za-z]+)/);
  if (match && match[1]) return store.t(`hub.lg.sources.error.${match[1]}`);
  return code;
}

const SCAN_ERROR_KEYS: Record<string, string> = {
  "scan-timeout": "hub.lg.sources.scanTimeout",
  "scan-output-unreadable": "hub.lg.sources.scanUnreadable",
  "scan-interrupted": "hub.lg.sources.scanInterrupted",
  "scan-failed": "hub.lg.sources.scanFailed",
};

export function LogsTab(props: { store: BedcodeStore }) {
  const store = props.store;
  const agentsMeta = store.agents;
  const sourcesOpen = signal(false);
  const addingSource = signal(false);
  const sourceName = signal("");
  const sourcePath = signal("");
  const sourceError = signal<string | null>(null);
  const sourceBusy = signal(false);
  const removingSource = signal<string | null>(null);
  const addingPathFor = signal<string | null>(null);
  const addPathValue = signal("");
  const removingPath = signal<string | null>(null);

  const state = () => agentsMeta.usage();
  const sessions = () => agentsMeta.logSessionsRows();
  const sources = () => agentsMeta.usageSources();
  const syncing = () => state()?.status === "syncing" || agentsMeta.usageScanning();
  const authRequired = () => state()?.status === "auth-required";
  const scanError = () => {
    const current = state();
    if (!current || current.status !== "error" || !current.error) return "";
    return store.t(SCAN_ERROR_KEYS[current.error] ?? "hub.lg.sources.scanFailed");
  };
  const scanCount = (source: UsageSource): string => {
    const scan = source.scan;
    if (!scan) return store.t("hub.lg.sources.noScan");
    if (sourceKind(source) === "sqlite") {
      return `${scan.parsed} ${store.t("hub.lg.sources.sessions")}`;
    }
    return `${scan.parsed + scan.skipped} ${store.t("hub.lg.sources.files")} · ${scan.sessions} ${store.t(
      "hub.lg.sources.sessions",
    )}`;
  };

  const pathDuplicate = () => {
    const path = sourcePath().trim();
    if (!path) return false;
    return sources().some((source) => source.paths.some((entry) => entry.path === path));
  };

  async function pickPathFor(target: "new" | "append"): Promise<void> {
    if (sourceBusy()) return;
    sourceError.set(null);
    sourceBusy.set(true);
    const picked = await agentsMeta.pickUsageSourceDir();
    sourceBusy.set(false);
    if (!picked.ok) {
      sourceError.set(store.t("hub.lg.sources.pickFailed"));
      return;
    }
    if (!picked.picked || !picked.path) return;
    if (target === "new") {
      sourcePath.set(picked.path);
      if (!sourceName().trim()) sourceName.set(suggestSourceName(picked.path));
    } else {
      addPathValue.set(picked.path);
    }
  }

  function toggleAddSource(): void {
    addingSource.set(!addingSource());
    sourceError.set(null);
    if (!addingSource()) {
      sourceName.set("");
      sourcePath.set("");
    }
  }

  function cancelAddSource(): void {
    addingSource.set(false);
    sourceName.set("");
    sourcePath.set("");
    sourceError.set(null);
  }

  async function addSource(): Promise<void> {
    const name = sourceName().trim();
    const path = sourcePath().trim();
    if (!name || !path) {
      sourceError.set(store.t("hub.lg.sources.required"));
      return;
    }
    if (pathDuplicate()) {
      sourceError.set(store.t("hub.lg.sources.pathDuplicate"));
      return;
    }
    sourceBusy.set(true);
    sourceError.set(null);
    const exists = sources().some((source) => source.name === name);
    const result = exists
      ? await agentsMeta.addUsageSourcePath(name, path)
      : await agentsMeta.addUsageSource(name, path);
    sourceBusy.set(false);
    if (!result.ok) {
      sourceError.set(sourceErrorText(store, result.error) || store.t("hub.lg.sources.addFailed"));
      return;
    }
    cancelAddSource();
  }

  async function removeSource(name: string): Promise<void> {
    removingSource.set(name);
    sourceError.set(null);
    const result = await agentsMeta.removeUsageSource(name);
    removingSource.set(null);
    if (!result.ok) {
      sourceError.set(sourceErrorText(store, result.error) || store.t("hub.lg.sources.removeFailed"));
    }
  }

  function toggleAddPath(sourceNameValue: string): void {
    sourceError.set(null);
    if (addingPathFor() === sourceNameValue) {
      addingPathFor.set(null);
      addPathValue.set("");
      return;
    }
    addingPathFor.set(sourceNameValue);
    addPathValue.set("");
  }

  async function submitAddPath(name: string): Promise<void> {
    const path = addPathValue().trim();
    if (!path) {
      sourceError.set(store.t("hub.lg.sources.addPath"));
      return;
    }
    sourceBusy.set(true);
    sourceError.set(null);
    const result = await agentsMeta.addUsageSourcePath(name, path);
    sourceBusy.set(false);
    if (!result.ok) {
      sourceError.set(sourceErrorText(store, result.error) || store.t("hub.lg.sources.addPathFailed"));
      return;
    }
    addingPathFor.set(null);
    addPathValue.set("");
  }

  async function removeSourcePath(name: string, path: string): Promise<void> {
    const key = `${name}\u0000${path}`;
    removingPath.set(key);
    sourceError.set(null);
    const result = await agentsMeta.removeUsageSourcePath(name, path);
    removingPath.set(null);
    if (!result.ok) {
      sourceError.set(sourceErrorText(store, result.error) || store.t("hub.lg.sources.removePathFailed"));
    }
  }

  return (
    <View testID="panel-logs" class="gap-3">
      <View class="gap-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            testID="logs-sources-toggle"
            onPress={() => sourcesOpen.set(!sourcesOpen())}
          >
            <View class="flex-row items-center gap-1.5">
              <ChevronGlyph direction={sourcesOpen() ? "down" : "right"} />
              <Text class="text-sm font-medium">{store.t("hub.lg.sources.title")}</Text>
              <Tag tone="muted">{String(sources().length)}</Tag>
            </View>
          </Button>
        </View>

        <If when={sourcesOpen()}>
          <Card testID="logs-sources-panel">
            <Each of={sources()} key={(source) => source.name}>
              {(source) => (
                <View class="gap-1.5 border-b border-border pb-2 last:border-b-0">
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Text class="text-sm font-medium text-foreground">{source().name}</Text>
                    <Tag tone="muted">
                      {source().builtin
                        ? store.t("hub.lg.sources.builtin")
                        : store.t("hub.lg.sources.custom")}
                    </Tag>
                    <Tag tone="muted">
                      {store.t(`hub.lg.sources.kind.${sourceKind(source())}`)}
                    </Tag>
                    <Text class="text-xs tabular-nums text-muted-foreground">{scanCount(source())}</Text>
                    <View class="flex-1" />
                    <If when={!source().builtin}>
                      <Button
                        size="sm"
                        variant="ghost"
                        testID={`log-source-remove-${source().name}`}
                        disabled={removingSource() === source().name}
                        onPress={() => void removeSource(source().name)}
                      >
                        {store.t("hub.lg.sources.removeSource")}
                      </Button>
                    </If>
                    <If when={sourceKind(source()) === "jsonl"}>
                      <Button
                        size="sm"
                        variant="ghost"
                        testID={`log-source-adddir-${source().name}`}
                        onPress={() => toggleAddPath(source().name)}
                      >
                        {addingPathFor() === source().name
                          ? store.t("hub.lg.sources.cancel")
                          : store.t("hub.lg.sources.addDir")}
                      </Button>
                    </If>
                  </View>
                  <Each of={source().paths} key={(entry) => entry.path}>
                    {(entry) => (
                      <View class="flex-row flex-wrap items-center gap-2 pl-2">
                        <View class="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                        <Text class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                          {abbreviatePath(entry().path, state()?.home ?? "")}
                        </Text>
                        <If when={!entry().removable}>
                          <Text class="text-xs text-muted-foreground/80">
                            {store.t("hub.lg.sources.builtinPath")}
                          </Text>
                        </If>
                        <If when={entry().removable}>
                          <Button
                            size="sm"
                            variant="ghost"
                            testID={`log-source-path-remove-${source().name}`}
                            disabled={removingPath() === `${source().name}\u0000${entry().path}`}
                            onPress={() => void removeSourcePath(source().name, entry().path)}
                          >
                            {store.t("hub.lg.sources.removePath")}
                          </Button>
                        </If>
                      </View>
                    )}
                  </Each>
                  <If when={addingPathFor() === source().name}>
                    <View class="flex-row flex-wrap items-end gap-2 pl-2">
                      <TextField
                        label={store.t("hub.lg.sources.path")}
                        value={addPathValue()}
                        onChange={(value) => addPathValue.set(value)}
                        testID="log-source-addpath-input"
                        class="min-w-56 flex-1"
                      />
                      <Button
                        size="md"
                        variant="ghost"
                        testID="log-source-addpath-pick"
                        disabled={sourceBusy()}
                        onPress={() => void pickPathFor("append")}
                      >
                        {sourceBusy()
                          ? store.t("hub.lg.sources.picking")
                          : store.t("hub.lg.sources.pick")}
                      </Button>
                      <Button
                        size="md"
                        variant="primary"
                        testID="log-source-addpath-confirm"
                        busy={sourceBusy()}
                        onPress={() => void submitAddPath(source().name)}
                      >
                        {store.t("hub.lg.sources.confirm")}
                      </Button>
                      <Button
                        size="md"
                        variant="ghost"
                        onPress={() => toggleAddPath(source().name)}
                      >
                        {store.t("hub.lg.sources.cancel")}
                      </Button>
                    </View>
                  </If>
                </View>
              )}
            </Each>

            <View class="flex-row flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="primary"
                testID="logs-scan"
                disabled={syncing() || authRequired()}
                onPress={() => void agentsMeta.scanUsage()}
              >
                {syncing() ? store.t("hub.st.scanning") : store.t("hub.lg.sources.scan")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                testID="logs-sources-add-toggle"
                onPress={() => toggleAddSource()}
              >
                {store.t("hub.lg.sources.add")}
              </Button>
            </View>

            <If when={addingSource()}>
              <View class="gap-2 border-t border-border pt-2" testID="logs-sources-add">
                <TextField
                  label={store.t("hub.lg.sources.name")}
                  value={sourceName()}
                  onChange={(value) => sourceName.set(value)}
                  testID="log-source-name"
                />
                <View class="flex-row flex-wrap items-end gap-2">
                  <TextField
                    label={store.t("hub.lg.sources.path")}
                    value={sourcePath()}
                    onChange={(value) => sourcePath.set(value)}
                    testID="log-source-path"
                    class="min-w-56 flex-1"
                  />
                  <Button
                    size="md"
                    variant="ghost"
                    testID="log-source-pick"
                    disabled={sourceBusy()}
                    onPress={() => void pickPathFor("new")}
                  >
                    {sourceBusy()
                      ? store.t("hub.lg.sources.picking")
                      : store.t("hub.lg.sources.pick")}
                  </Button>
                </View>
                <If when={pathDuplicate()}>
                  <Text class="text-xs text-danger-ink" testID="log-source-duplicate">
                    {store.t("hub.lg.sources.pathDuplicate")}
                  </Text>
                </If>
                <View class="flex-row flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    testID="log-sources-add-run"
                    busy={sourceBusy()}
                    disabled={pathDuplicate()}
                    onPress={() => void addSource()}
                  >
                    {store.t("hub.lg.sources.confirm")}
                  </Button>
                  <Button size="sm" variant="ghost" onPress={() => cancelAddSource()}>
                    {store.t("hub.lg.sources.cancel")}
                  </Button>
                </View>
              </View>
            </If>

            <If when={!!sourceError()}>
              <Notice tone="danger">{sourceError() ?? ""}</Notice>
            </If>
          </Card>
        </If>
      </View>

      <If when={authRequired()}>
        <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-warning/40 bg-warning-light px-3 py-2">
          <Text class="min-w-0 flex-1 text-xs leading-5 text-warning-ink">
            {store.t("hub.lg.authRequired")}
          </Text>
          <Button size="sm" testID="logs-auth" onPress={() => void agentsMeta.scanUsage()}>
            {store.t("hub.auth.action")}
          </Button>
        </View>
      </If>
      <If when={!!scanError()}>
        <Notice tone="danger" testID="logs-scan-error">{scanError()}</Notice>
      </If>

      <Card>
        <View class="flex-row flex-wrap items-end gap-2">
          <SelectField
            label={store.t("hub.lg.filter")}
            value={agentsMeta.listFilter()}
            options={[
              { value: "", label: store.t("hub.lg.filterAll") },
              ...sources().map((source) => ({ value: source.name, label: source.name })),
            ]}
            onChange={(value) => {
              agentsMeta.setListFilter(value);
              void agentsMeta.reloadSessions();
            }}
            testID="logs-filter"
          />
          <TextField
            label={store.t("hub.lg.search")}
            value={agentsMeta.searchText()}
            onChange={(value) => agentsMeta.setSearchText(value)}
            onSubmit={() => void agentsMeta.reloadSessions()}
            testID="logs-search"
            class="min-w-56 flex-1"
          />
          <Button size="sm" variant="ghost" testID="logs-reset" onPress={() => void agentsMeta.resetQuery()}>
            {store.t("hub.lg.reset")}
          </Button>
        </View>
      </Card>

      <Card>
        <If when={sessions().length === 0}>
          <EmptyState
            title={authRequired() ? store.t("hub.lg.authRequired") : store.t("hub.lg.empty")}
            hint={state()?.status === "idle" ? store.t("hub.lg.emptyHint") : undefined}
          />
        </If>
        <Each of={sessions()} key={(row) => String(row.id)}>
          {(row) => (
            <View
              testID={`log-row-${row().id}`}
              role="button"
              accessibilityLabel={store.t("hub.lg.row.open")}
              onPress={() => store.navigate(`/agents/logs/${row().id}`)}
              class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-2 py-2 hover:bg-muted last:border-b-0"
            >
              <View class="min-w-0 flex-1 gap-0.5">
                <View class="flex-row flex-wrap items-center gap-2">
                  <Text class="text-sm text-foreground">{row().title || store.t("hub.lg.untitled")}</Text>
                  <Tag tone="muted">{row().adapter}</Tag>
                  <If when={row().active === true}>
                    <Tag tone="ok">{store.t("hub.lg.active")}</Tag>
                  </If>
                </View>
                <Text class="text-xs text-muted-foreground">
                  {row().project ?? store.t("hub.lg.unknownProject")} · {formatTime(row().started_at)} ·{" "}
                  {formatDuration(row().duration_ms ?? 0)}
                </Text>
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  testID={`log-open-${row().id}`}
                  onPress={() => store.navigate(`/agents/logs/${row().id}`)}
                >
                  {store.t("hub.lg.open")}
                </Button>
              </View>
            </View>
          )}
        </Each>
        <If when={agentsMeta.logTotal() > 0}>
          <View class="flex-row flex-wrap items-center justify-between gap-2 pt-2">
            <Text class="text-xs text-muted-foreground">
              {store.t("hub.lg.page", {
                page: agentsMeta.logPage(),
                total: agentsMeta.logTotalPages(),
                count: agentsMeta.logTotal(),
              })}
            </Text>
            <View class="flex-row gap-2">
              <Button
                size="sm"
                variant="ghost"
                testID="logs-prev"
                disabled={agentsMeta.logPage() <= 1 || agentsMeta.logLoading()}
                onPress={() => void agentsMeta.goPage(agentsMeta.logPage() - 1)}
              >
                {store.t("hub.lg.prev")}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                testID="logs-next"
                disabled={agentsMeta.logPage() >= agentsMeta.logTotalPages() || agentsMeta.logLoading()}
                onPress={() => void agentsMeta.goPage(agentsMeta.logPage() + 1)}
              >
                {store.t("hub.lg.next")}
              </Button>
            </View>
          </View>
        </If>
      </Card>
    </View>
  );
}
