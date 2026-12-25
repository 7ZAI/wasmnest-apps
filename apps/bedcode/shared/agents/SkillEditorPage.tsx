/**
 * Skill 编辑二级页：SKILL.md 编辑 + 保存前 diff 预览 + 冲突处理。
 *
 * 对齐 Tauri SkillEditor：装载记录磁盘基线 → 编辑产生草稿 →「保存」展示
 * 行级 diff 预览，二次确认才落盘；保存前后端重读做冲突检测，冲突时展示
 * 磁盘现状 ↔ 草稿的 diff，由用户选择以我的版本覆盖或从磁盘重读。
 */
import { cleanup, Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, CodeEditor, Hint, Notice, Tag } from "../ui";
import { diffLines, diffStats } from "./diff";
import type { SkillDetail } from "./types";

export function SkillEditorPage(props: { store: BedcodeStore; skillDir: string }) {
  const store = props.store;
  const agentsMeta = store.agents;

  const detail = signal<SkillDetail | null>(null);
  const draft = signal("");
  const loading = signal(true);
  const loadError = signal(false);
  const saving = signal(false);
  const previewing = signal(false);
  const conflictCurrent = signal<string | null>(null);
  const savedFlash = signal(false);
  const saveError = signal<string | null>(null);
  let savedTimer: number | null = null;

  cleanup(() => {
    if (savedTimer !== null) clearTimeout(savedTimer);
  });

  async function load(): Promise<void> {
    loading.set(true);
    loadError.set(false);
    previewing.set(false);
    conflictCurrent.set(null);
    saveError.set(null);
    detail.set(null);
    try {
      const next = await agentsMeta.readSkill(props.skillDir);
      detail.set(next);
      draft.set(next?.content ?? "");
      loadError.set(next === null);
    } catch (e) {
      console.error("[BedCode] read-skill failed", props.skillDir, e);
      loadError.set(true);
    } finally {
      loading.set(false);
    }
  }

  function flashSaved(): void {
    savedFlash.set(true);
    if (savedTimer !== null) clearTimeout(savedTimer);
    savedTimer = setTimeout(() => savedFlash.set(false), 2500) as unknown as number;
  }

  const dirty = () => detail() !== null && draft() !== detail()?.content;
  const previewLines = () =>
    previewing() && detail() !== null ? diffLines(detail()?.content ?? "", draft()) : [];
  const previewStats = () => diffStats(previewLines());
  const hasPreviewChanges = () => previewStats().added + previewStats().removed > 0;
  const conflictLines = () =>
    conflictCurrent() !== null ? diffLines(conflictCurrent() ?? "", draft()) : [];
  const conflictStats = () => diffStats(conflictLines());

  async function confirmSave(force = false): Promise<void> {
    const current = detail();
    if (!current) return;
    saving.set(true);
    saveError.set(null);
    try {
      const base = force ? (conflictCurrent() ?? "") : current.content;
      const result = await agentsMeta.saveSkill(current.dir, base, draft(), force);
      if (result.conflict && typeof result.current === "string") {
        previewing.set(false);
        conflictCurrent.set(result.current);
        return;
      }
      if (result.saved) {
        detail.set({ ...current, content: draft() });
        previewing.set(false);
        conflictCurrent.set(null);
        flashSaved();
        void agentsMeta.scanSkills();
        return;
      }
      saveError.set(store.t("hub.skills.editor.saveFailed"));
    } finally {
      saving.set(false);
    }
  }

  queueMicrotask(() => void load());

  return (
    <Scroll class="flex-1">
      <View testID="skill-editor" class="gap-3 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <Text role="header" class="text-base font-semibold text-foreground">
              {store.t("hub.skill.editor.title")} · {props.skillDir}
            </Text>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={savedFlash()}>
              <Tag tone="ok">{store.t("hub.skill.editor.saved")}</Tag>
            </If>
            <Button
              size="sm"
              variant="ghost"
              testID="skill-editor-close"
              disabled={saving()}
              onPress={() => store.navigate("/agents/skills")}
            >
              {store.t("hub.skill.editor.back")}
            </Button>
          </View>
        </View>

        <If when={loading()}>
          <Card>
            <Text class="text-sm text-muted-foreground">{store.t("hub.card.detecting")}</Text>
          </Card>
        </If>

        <If when={!loading() && loadError()}>
          <View testID="skill-load-error" class="gap-2">
            <Notice tone="danger">{store.t("hub.skill.editor.loadFailed")}</Notice>
            <Button size="sm" variant="ghost" testID="skill-load-retry" onPress={() => void load()}>
              {store.t("hub.skill.editor.retry")}
            </Button>
          </View>
        </If>

        <If when={!loading() && !loadError() && detail() !== null}>
          <Card class="gap-1.5">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-xs text-muted-foreground">name</Text>
              <Text class="font-mono text-xs text-foreground">{detail()?.name ?? ""}</Text>
            </View>
            <If when={!!detail()?.allowedTools}>
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-xs text-muted-foreground">allowed-tools</Text>
                <Text class="font-mono text-xs text-foreground">{detail()?.allowedTools ?? ""}</Text>
              </View>
            </If>
          </Card>

          <If when={!!saveError()}>
            <Notice tone="danger">{saveError() ?? ""}</Notice>
          </If>

          <If when={conflictCurrent() !== null}>
            <Card class="gap-2">
              <Notice tone="warning">{store.t("hub.skill.editor.conflict")}</Notice>
              <Scroll class="max-h-72 rounded-(--radius) bg-muted p-2" testID="conflict-diff">
                <Each of={conflictLines()} key={(_line, index) => String(index)}>
                  {(line) => (
                    <Text class="font-mono text-xs text-foreground">
                      {line().type === "add" ? "+" : line().type === "del" ? "-" : " "} {line().text}
                    </Text>
                  )}
                </Each>
              </Scroll>
              <View class="flex-row flex-wrap items-center justify-between gap-2">
                <Hint>{`+${conflictStats().added} / −${conflictStats().removed}`}</Hint>
                <View class="flex-row flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="danger"
                    testID="skills-editor-force"
                    busy={saving()}
                    onPress={() => void confirmSave(true)}
                  >
                    {store.t("hub.skill.editor.overwriteMine")}
                  </Button>
                  <Button size="sm" variant="ghost" testID="skills-editor-reload" onPress={() => void load()}>
                    {store.t("hub.skill.editor.reload")}
                  </Button>
                </View>
              </View>
            </Card>
          </If>

          <If when={conflictCurrent() === null}>
            <Card class="gap-2">
              <View class="h-80 overflow-hidden rounded-(--radius) border border-border">
                <CodeEditor
                  value={draft()}
                  language="markdown"
                  softWrap
                  lineNumbers
                  testID="skills-editor-content"
                  accessibilityLabel={store.t("hub.skills.editor.content")}
                  class="h-full"
                  onChange={(event) => draft.set(event.value)}
                />
              </View>

              <If when={previewing()}>
                <Text class="text-sm font-medium text-foreground">
                  {store.t("hub.skill.editor.previewTitle")}
                </Text>
                <Scroll class="max-h-72 rounded-(--radius) bg-muted p-2" testID="preview-diff">
                  <Each of={previewLines()} key={(_line, index) => String(index)}>
                    {(line) => (
                      <Text class="font-mono text-xs text-foreground">
                        {line().type === "add" ? "+" : line().type === "del" ? "-" : " "} {line().text}
                      </Text>
                    )}
                  </Each>
                </Scroll>
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <Hint>{`+${previewStats().added} / −${previewStats().removed}`}</Hint>
                  <View class="flex-row flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      testID="skills-editor-save"
                      busy={saving()}
                      disabled={!hasPreviewChanges()}
                      onPress={() => void confirmSave(false)}
                    >
                      {store.t("hub.skill.editor.confirmSave")}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      testID="skills-editor-cancel"
                      disabled={saving()}
                      onPress={() => previewing.set(false)}
                    >
                      {store.t("hub.skill.editor.continueEdit")}
                    </Button>
                  </View>
                </View>
              </If>

              <If when={!previewing()}>
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <If when={!dirty()}>
                    <Hint>{store.t("hub.skill.editor.clean")}</Hint>
                  </If>
                  <Button
                    size="sm"
                    variant="primary"
                    testID="skill-save"
                    disabled={!dirty() || saving()}
                    onPress={() => previewing.set(true)}
                  >
                    {store.t("hub.skill.editor.save")}
                  </Button>
                </View>
              </If>
            </Card>
          </If>
        </If>
      </View>
    </Scroll>
  );
}
