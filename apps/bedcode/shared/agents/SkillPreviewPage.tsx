/**
 * Skill 只读预览二级页：整篇 SKILL.md 渲染为 Markdown 阅读视图。
 *
 * 与 SkillEditorPage 分工：列表条目点击进本页（只读 Markdown），行内「编辑」
 * 进编辑器。正文剥离 frontmatter 后交给 NSH 原生 TextView 渲染，避免把 YAML
 * 头重复展示；读取失败显性提示并提供重试，不渲染空白页。
 */
import { Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, Hint, MarkdownText, Notice } from "../ui";
import { stripFrontmatter } from "./skillText";
import type { SkillDetail } from "./types";

export function SkillPreviewPage(props: { store: BedcodeStore; skillDir: string }) {
  const store = props.store;
  const detail = signal<SkillDetail | null>(null);
  const loading = signal(true);
  const loadError = signal(false);

  async function load(): Promise<void> {
    loading.set(true);
    loadError.set(false);
    detail.set(null);
    try {
      const next = await store.agents.readSkill(props.skillDir);
      detail.set(next);
      loadError.set(next === null);
    } catch (e) {
      console.error("[BedCode] read-skill failed", props.skillDir, e);
      loadError.set(true);
    } finally {
      loading.set(false);
    }
  }

  queueMicrotask(() => void load());

  const body = () => stripFrontmatter(detail()?.content ?? "");

  return (
    <Scroll class="flex-1">
      <View testID="skill-preview" class="gap-3 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="min-w-0 flex-1 gap-0.5">
            <Text role="header" class="text-base font-semibold text-foreground">
              {store.t("hub.skill.preview.title")} · {props.skillDir}
            </Text>
          </View>
          <Button size="sm" variant="ghost" testID="skill-preview-close" onPress={() => store.navigate("/agents/skills")}>
            {store.t("hub.skill.preview.back")}
          </Button>
        </View>

        <If when={loading()}>
          <Card>
            <Text class="text-sm text-muted-foreground">{store.t("hub.card.detecting")}</Text>
          </Card>
        </If>

        <If when={!loading() && loadError()}>
          <View testID="skill-preview-load-error" class="gap-2">
            <Notice tone="danger">{store.t("hub.skill.preview.loadFailed")}</Notice>
            <Button size="sm" variant="ghost" testID="skill-preview-retry" onPress={() => void load()}>
              {store.t("hub.skill.preview.retry")}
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
            <If when={!!detail()?.description}>
              <Hint>{detail()?.description ?? ""}</Hint>
            </If>
          </Card>

          <Card class="gap-2">
            <Scroll class="max-h-[38rem] min-h-64" testID="skill-preview-scroll">
              <MarkdownText
                testID="skill-preview-body"
                markdown={body()}
                selectable
                class="min-w-0 text-foreground"
              />
            </Scroll>
          </Card>
        </If>
      </View>
    </Scroll>
  );
}
