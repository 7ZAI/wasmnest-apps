/**
 * 源 / 圈子 / 凭据表单弹层（新增与编辑共用）。
 */
import { signal, Text, View } from "nsh";
import type { CircleDraft, CredentialDraft, NewsStore, SourceDraft } from "../store";
import { EXPERIMENTAL_KINDS, SELECTABLE_KINDS, UNGROUPED_CIRCLE_ID } from "../types";
import { Button, Modal, Notice, NumberField, SelectField, TextField } from "../ui";
import {
  validateCircleForm,
  validateCredentialForm,
  validateSourceForm,
} from "../validation";

function firstError(store: NewsStore): string {
  return store.lastErrorText() || store.settingsError() || store.t("news.error.unknown");
}

export function SourceFormModal(props: {
  store: NewsStore;
  draft: SourceDraft;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const store = props.store;
  const draft = props.draft;
  const name = signal(draft.name);
  const kind = signal(draft.kind);
  const url = signal(draft.url);
  const weight = signal(draft.weight);
  const circleId = signal(draft.circleId ?? "");
  const authId = signal(draft.authId ?? "");
  const error = signal("");

  const needsCredential = () => (EXPERIMENTAL_KINDS as readonly string[]).includes(kind());
  const kindOptions = () =>
    SELECTABLE_KINDS.map((option) => ({
      value: option,
      label: store.t(`news.settings.sources.kind.${option}`),
    }));
  const circleOptions = () =>
    [{ value: "", label: store.t("news.view.ungrouped") }].concat(
      store.circles().map((circle) => ({ value: circle.id, label: circle.name })),
    );
  const credentialOptions = () =>
    [{ value: "", label: store.t("news.settings.sources.credentialMissing") }].concat(
      store.credentials().map((credential) => ({
        value: credential.id,
        label: `${credential.label} · ···${credential.tail}`,
      })),
    );

  async function submit(): Promise<void> {
    error.set("");
    const next: SourceDraft = {
      id: draft.id,
      name: name().trim(),
      kind: kind(),
      url: url().trim(),
      circleId: circleId() || null,
      weight: weight(),
      enabled: draft.enabled ?? true,
      authId: authId() || null,
    };
    const validation = validateSourceForm(
      next,
      store.sources().map((source) => source.url),
      draft.id ? draft.url : undefined,
    );
    if (validation) {
      error.set(store.t(validation));
      return;
    }
    const ok = draft.id ? await store.updateSource(next) : await store.addSource(next);
    if (ok) props.onSaved();
    else error.set(firstError(store));
  }

  return (
    <Modal
      title={store.t(draft.id ? "news.settings.sourceForm.titleEdit" : "news.settings.sourceForm.titleNew")}
      onClose={props.onCancel}
      testID="news-source-form"
      footer={
        <View class="flex-row gap-2">
          <Button size="sm" variant="secondary" testID="news-source-cancel" onPress={props.onCancel}>
            {store.t("news.settings.sourceForm.cancel")}
          </Button>
          <Button size="sm" variant="primary" testID="news-source-save" busy={store.settingsBusy()} onPress={() => void submit()}>
            {store.t("news.settings.sourceForm.save")}
          </Button>
        </View>
      }
    >
      <View class="gap-3">
        <TextField
          label={store.t("news.settings.sourceForm.name")}
          value={name()}
          onChange={name.set}
          testID="news-source-name"
        />
        <SelectField
          label={store.t("news.settings.sourceForm.kind")}
          value={kind()}
          options={kindOptions()}
          onChange={kind.set}
          testID="news-source-kind"
        />
        <TextField
          label={store.t("news.settings.sourceForm.url")}
          value={url()}
          onChange={url.set}
          testID="news-source-url"
          hint={
            kind() === "youtube-rss"
              ? store.t("news.settings.sourceForm.youtubeHint")
              : kind() === "reddit"
                ? store.t("news.settings.sourceForm.redditHint")
                : undefined
          }
        />
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{store.t("news.settings.sourceForm.weight")}</Text>
          <NumberField
            value={weight()}
            min={0.5}
            max={2}
            step={0.1}
            accessibilityLabel={store.t("news.settings.sourceForm.weight")}
            onChange={weight.set}
            testID="news-source-weight"
          />
        </View>
        <SelectField
          label={store.t("news.settings.sourceForm.circle")}
          value={circleId()}
          options={circleOptions()}
          onChange={circleId.set}
          testID="news-source-circle"
        />
        <SelectField
          label={store.t("news.settings.sourceForm.credential")}
          value={authId()}
          options={credentialOptions()}
          onChange={authId.set}
          testID="news-source-credential"
        />
        <If when={needsCredential() && !authId()}>
          <Text class="text-xs text-warning-ink" testID="news-source-auth-hint">
            {store.t("news.settings.sourceForm.authRequired")}
          </Text>
        </If>
        <If when={error().length > 0}>
          <Notice tone="danger" testID="news-source-form-error">
            {error()}
          </Notice>
        </If>
      </View>
    </Modal>
  );
}

export function CircleFormModal(props: {
  store: NewsStore;
  draft: CircleDraft;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const store = props.store;
  const draft = props.draft;
  const name = signal(draft.name);
  const weight = signal(draft.weight);
  const error = signal("");

  async function submit(): Promise<void> {
    error.set("");
    const validation = validateCircleForm(
      name(),
      store.circles().map((circle) => circle.name),
      draft.id ? draft.name : undefined,
    );
    if (validation) {
      error.set(store.t(validation));
      return;
    }
    const ok = draft.id
      ? await store.updateCircle(draft.id, name(), weight())
      : await store.addCircle(name(), weight());
    if (ok) props.onSaved();
    else error.set(firstError(store));
  }

  return (
    <Modal
      title={store.t(draft.id ? "news.settings.circles.titleEdit" : "news.settings.circles.titleNew")}
      onClose={props.onCancel}
      testID="news-circle-form"
      footer={
        <View class="flex-row gap-2">
          <Button size="sm" variant="secondary" testID="news-circle-cancel" onPress={props.onCancel}>
            {store.t("news.settings.sourceForm.cancel")}
          </Button>
          <Button size="sm" variant="primary" testID="news-circle-save" busy={store.settingsBusy()} onPress={() => void submit()}>
            {store.t("news.settings.sourceForm.save")}
          </Button>
        </View>
      }
    >
      <View class="gap-3">
        <TextField
          label={store.t("news.settings.circles.name")}
          value={name()}
          onChange={name.set}
          testID="news-circle-name"
        />
        <View class="gap-1">
          <Text class="text-xs text-muted-foreground">{store.t("news.settings.circles.weight")}</Text>
          <NumberField
            value={weight()}
            min={0.5}
            max={2}
            step={0.1}
            accessibilityLabel={store.t("news.settings.circles.weight")}
            onChange={weight.set}
            testID="news-circle-weight"
          />
        </View>
        <If when={error().length > 0}>
          <Notice tone="danger" testID="news-circle-form-error">
            {error()}
          </Notice>
        </If>
      </View>
    </Modal>
  );
}

export function CredentialFormModal(props: {
  store: NewsStore;
  draft: CredentialDraft;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const store = props.store;
  const draft = props.draft;
  const label = signal(draft.label ?? "");
  const kind = signal(draft.kind ?? "x-graphql");
  const cookie = signal("");
  const bearer = signal("");
  const csrfToken = signal("");
  const error = signal("");

  const kindOptions = () => [
    { value: "weibo", label: store.t("news.settings.sources.kind.weibo") },
    { value: "douyin", label: store.t("news.settings.sources.kind.douyin") },
    { value: "xiaohongshu", label: store.t("news.settings.sources.kind.xiaohongshu") },
    { value: "youtube", label: store.t("news.settings.sources.kind.youtube") },
    { value: "x-graphql", label: store.t("news.settings.sources.kind.x-graphql") },
    { value: "ig-graphql", label: store.t("news.settings.sources.kind.ig-graphql") },
  ];

  async function submit(): Promise<void> {
    error.set("");
    const next: CredentialDraft = {
      id: draft.id,
      kind: kind(),
      label: label().trim(),
      cookie: cookie(),
      bearer: bearer(),
      csrfToken: csrfToken(),
    };
    const validation = validateCredentialForm(next);
    if (validation) {
      error.set(store.t(validation));
      return;
    }
    const ok = await store.saveCredential(next);
    if (ok) props.onSaved();
    else error.set(firstError(store));
  }

  return (
    <Modal
      title={store.t(draft.id ? "news.settings.credentials.edit" : "news.settings.credentials.add")}
      onClose={props.onCancel}
      testID="news-credential-form"
      footer={
        <View class="flex-row gap-2">
          <Button size="sm" variant="secondary" testID="news-credential-cancel" onPress={props.onCancel}>
            {store.t("news.settings.sourceForm.cancel")}
          </Button>
          <Button size="sm" variant="primary" testID="news-credential-save" busy={store.settingsBusy()} onPress={() => void submit()}>
            {store.t("news.settings.sourceForm.save")}
          </Button>
        </View>
      }
    >
      <View class="gap-3">
        <SelectField
          label={store.t("news.settings.sourceForm.kind")}
          value={kind()}
          options={kindOptions()}
          onChange={kind.set}
          testID="news-credential-kind"
        />
        <TextField
          label={store.t("news.settings.credentials.label")}
          value={label()}
          onChange={label.set}
          testID="news-credential-label"
        />
        <TextField
          label={store.t("news.settings.credentials.cookie")}
          value={cookie()}
          onChange={cookie.set}
          masked
          testID="news-credential-cookie"
        />
        <TextField
          label={store.t("news.settings.credentials.bearer")}
          value={bearer()}
          onChange={bearer.set}
          masked
          testID="news-credential-bearer"
        />
        <TextField
          label={store.t("news.settings.credentials.csrf")}
          value={csrfToken()}
          onChange={csrfToken.set}
          masked
          testID="news-credential-csrf"
        />
        <Text class="text-xs text-muted-foreground">{store.t("news.settings.credentials.hint")}</Text>
        <Text class="text-xs text-muted-foreground">{store.t("news.settings.credentials.plaintext")}</Text>
        <If when={error().length > 0}>
          <Notice tone="danger" testID="news-credential-form-error">
            {error()}
          </Notice>
        </If>
      </View>
    </Modal>
  );
}

export { UNGROUPED_CIRCLE_ID };
