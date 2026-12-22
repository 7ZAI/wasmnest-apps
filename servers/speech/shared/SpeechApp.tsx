import { Canvas, cleanup, effect, Scroll, signal, Text, View, type CanvasRenderingContext2D } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import {
  formatBytes,
  formatElapsed,
  formatTimestamp,
  isNoSpeech,
  jobResultText,
  jobStateLabelKey,
  providerLabelKey,
  readinessLabelKey,
  sessionStateKey,
  shareErrorKey,
} from "./logic";
import { createQrMatrix, planQrCanvas, type QrMatrix } from "./qr";
import type { Provider } from "./form";
import { normalizeLocale } from "./i18n";
import { createSpeechStore, type SpeechStore } from "./store";
import {
  Button,
  Card,
  Choice,
  EmptyState,
  ErrorNotice,
  FieldLabel,
  Hint,
  MetaGrid,
  MetaItem,
  SectionHeader,
  Switch,
  Tag,
  TextField,
} from "./ui";

const LANGUAGES: Array<{ value: "auto" | "zh" | "en"; key: string }> = [
  { value: "auto", key: "languageAuto" },
  { value: "zh", key: "languageZh" },
  { value: "en", key: "languageEn" },
];

const CHOICE_GRID = {
  display: "grid" as const,
  gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
};

function providerLabel(store: SpeechStore, provider?: string | null): string {
  return store.t(providerLabelKey(provider));
}

function errorTitle(store: SpeechStore, kind: string): string {
  const key = `errors.${kind}`;
  const text = store.t(key);
  return text === key ? `${store.t("errors.unknown")} (${kind})` : text;
}

function errorTextOf(store: SpeechStore, kind: string): string {
  return errorTitle(store, kind);
}

function Header(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const desktop = store.desktop;
  const channel = () => store.remoteChannel();
  const channelLabel = () =>
    !channel()
      ? t("channelUnknown")
      : channel()?.available
        ? t("available")
        : t("unavailable");
  return (
    <View
      class={
        desktop
          ? "flex-row flex-wrap items-start justify-between gap-3"
          : "flex-row flex-wrap items-start justify-between gap-3 border-b border-border pb-3"
      }
    >
      <View class="min-w-0 flex-1 gap-1">
        <Text
          role="header"
          testID="speech-title"
          class={
            desktop
              ? "text-xl font-semibold text-foreground"
              : "text-[20px] font-semibold text-foreground"
          }
        >
          {t("title")}
        </Text>
        <Text
          class={
            desktop
              ? "max-w-3xl text-sm text-muted-foreground"
              : "text-[13px] text-muted-foreground"
          }
        >
          {t("subtitle")}
        </Text>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Tag
          tone={channel()?.available ? "ok" : channel() ? "bad" : "muted"}
          testID="speech-channel-remote"
        >
          {`${t("channelRemote")} · ${channelLabel()}`}
        </Tag>
        <Button
          size={desktop ? "sm" : "md"}
          variant="secondary"
          testID="speech-refresh"
          disabled={store.loading()}
          busy={store.loading()}
          class={desktop ? "" : "min-h-[44px]"}
          onPress={() => void store.loadAll()}
        >
          {t("refresh")}
        </Button>
      </View>
    </View>
  );
}

function ShareSection(props: {
  store: SpeechStore;
  confirming: () => boolean;
  setConfirming: (value: boolean) => void;
}) {
  const store = props.store;
  const t = store.t;
  const blocked = () => store.shareBlockedKey();
  const share = () => store.remoteShare();
  const matrix = signal<QrMatrix | null>(null);
  const renderFailed = signal(false);

  effect(() => {
    const current = store.remoteShare();
    if (!current) {
      matrix.set(null);
      renderFailed.set(false);
      return;
    }
    try {
      matrix.set(createQrMatrix(current.uri));
      renderFailed.set(false);
    } catch {
      matrix.set(null);
      renderFailed.set(true);
    }
  });

  const shareErrorLabel = () => {
    const raw = store.shareError();
    if (!raw) return null;
    const info = shareErrorKey(raw);
    return t(info.key, { message: info.message ?? raw });
  };

  const draw = (cx: CanvasRenderingContext2D, size: { width: number; height: number }) => {
    const current = matrix();
    if (!current) return;
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    cx.fillStyle = "#ffffff";
    cx.fillRect(0, 0, width, height);
    const plan = planQrCanvas(current.size, 1);
    const cell = Math.max(1, Math.floor(Math.min(width, height) / plan.totalModules));
    const total = plan.totalModules * cell;
    const originX = Math.floor((width - total) / 2) + 2 * cell;
    const originY = Math.floor((height - total) / 2) + 2 * cell;
    cx.fillStyle = "#000000";
    for (let row = 0; row < current.size; row += 1) {
      for (let col = 0; col < current.size; col += 1) {
        if (current.data[row * current.size + col]) {
          cx.fillRect(originX + col * cell, originY + row * cell, cell, cell);
        }
      }
    }
  };

  const onShareStart = () => {
    if (blocked() || store.shareBusy()) return;
    store.clearShare();
    props.setConfirming(true);
  };

  const onConfirm = async () => {
    const ok = await store.createShare();
    if (ok) props.setConfirming(false);
  };

  return (
    <View testID="speech-share" class="gap-2 border-t border-border pt-3">
      <View class="flex-row flex-wrap items-center justify-end gap-2">
        <Button
          size="sm"
          variant="secondary"
          testID="speech-share-create"
          disabled={!!blocked() || store.shareBusy()}
          onPress={onShareStart}
        >
          {t("shareAction")}
        </Button>
      </View>
      <If when={!!blocked()}>
        <Hint testID="speech-share-blocked">{t(blocked() ?? "")}</Hint>
      </If>

      <If when={props.confirming()}>
        <View
          testID="speech-share-confirm-box"
          class="gap-2 rounded-(--radius-button) border border-warning/40 bg-warning-light p-3"
        >
          <Text class="text-xs text-warning-ink" role="alert">
            {t("shareRisk")}
          </Text>
          <View class="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              testID="speech-share-confirm"
              disabled={store.shareBusy()}
              busy={store.shareBusy()}
              onPress={() => void onConfirm()}
            >
              {store.shareBusy() ? t("saving") : t("shareConfirm")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              testID="speech-share-cancel"
              disabled={store.shareBusy()}
              onPress={() => props.setConfirming(false)}
            >
              {t("shareCancel")}
            </Button>
          </View>
        </View>
      </If>

      <If when={!!shareErrorLabel()}>
        <ErrorNotice testID="speech-share-error" message={shareErrorLabel() ?? ""} />
      </If>
      <If when={renderFailed()}>
        <ErrorNotice testID="speech-share-render-error" message={t("shareRenderFailed")} />
      </If>

      <If when={!!share()}>
        <View testID="speech-share-qr" class="items-start gap-3">
          <View
            role="image"
            accessibilityLabel={t("share.qrLabel")}
            class="h-56 w-56 rounded-(--radius-button) bg-white p-3"
          >
            <Canvas draw={draw} class="h-full w-full" />
          </View>
          <MetaGrid>
            <MetaItem label={t("shareProvider")}>{providerLabel(store, share()?.provider)}</MetaItem>
            <MetaItem label={t("shareEndpoint")}>{share()?.endpoint ?? ""}</MetaItem>
            <MetaItem label={t("shareModel")}>{share()?.model ?? ""}</MetaItem>
            <MetaItem label={t("shareLanguage")}>{share()?.language ?? ""}</MetaItem>
          </MetaGrid>
          <If when={share()?.insecureHttp === true}>
            <Text class="text-xs text-danger-ink">{t("shareInsecure")}</Text>
          </If>
          <Text class="text-xs text-muted-foreground" testID="speech-share-expires">
            {t("shareExpires", { seconds: store.shareSeconds() })}
          </Text>
          <Button
            size="sm"
            variant="secondary"
            testID="speech-share-close"
            onPress={() => store.clearShare()}
          >
            {t("shareClose")}
          </Button>
        </View>
      </If>
    </View>
  );
}

function RemoteCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const desktop = store.desktop;
  const form = () => store.form();
  const xfyun = () => form().provider === "xfyun-rtasr";
  const shareConfirming = signal(false);
  const touch = !desktop;

  const endpointErrorKey = () => {
    const code = store.formError();
    if (code === "endpointRequired" || code === "endpointInvalid" || code === "endpointSchemeInvalid") {
      return code;
    }
    if (
      code === "validation.endpointRequired" ||
      code === "validation.endpointInvalid" ||
      code === "validation.endpointScheme" ||
      code === "validation.xfyunEndpointScheme"
    ) {
      return code;
    }
    return null;
  };

  return (
    <Card testID="speech-remote">
      <SectionHeader
        title={t("remote")}
        aside={
          <Switch
            testID="speech-remote-enabled"
            checked={form().remoteEnabled}
            touch={touch}
            onChange={(checked) => store.updateForm({ remoteEnabled: checked })}
          >
            {t("enabled")}
          </Switch>
        }
      />

      <View class="gap-1">
        <FieldLabel>{t("provider")}</FieldLabel>
        <View role="radiogroup" accessibilityLabel={t("provider")} style={CHOICE_GRID} class="gap-2">
          <Choice
            testID="speech-provider-xfyun"
            touch={touch}
            selected={xfyun()}
            onPress={() => store.setProvider("xfyun-rtasr" as Provider)}
          >
            {t("providerXfyun")}
          </Choice>
          <Choice
            testID="speech-provider-openai"
            touch={touch}
            selected={!xfyun()}
            onPress={() => store.setProvider("openai" as Provider)}
          >
            {t("providerOpenai")}
          </Choice>
        </View>
      </View>

      <TextField
        label={xfyun() ? t("xfyunEndpoint") : t("endpoint")}
        hint={xfyun() ? t("xfyunEndpointHint") : t("endpointHint")}
        value={form().endpoint}
        touch={touch}
        placeholder={xfyun() ? "wss://rtasr.xfyun.cn/v1/ws" : "https://api.example.com/v1/audio/transcriptions"}
        onChange={(value) => store.updateForm({ endpoint: value })}
        testID="speech-endpoint"
      />
      <If when={!!endpointErrorKey()}>
        <ErrorNotice testID="speech-endpoint-error" message={t(endpointErrorKey() ?? "")} />
      </If>

      <TextField
        label={t("remoteModel")}
        value={form().remoteModel}
        touch={touch}
        placeholder={xfyun() ? "rtasr" : "whisper-1"}
        onChange={(value) => store.updateForm({ remoteModel: value })}
        testID="speech-remote-model"
      />

      <If when={!xfyun()}>
        <TextField
          label={t("apiKey")}
          hint={t("apiKeyHint")}
          value={form().apiKey}
          masked
          touch={touch}
          disabled={form().clearKey}
          placeholder={store.view()?.hasKey ? t("apiKeySet") : t("apiKeyHint")}
          onChange={(value) => store.updateForm({ apiKey: value })}
          testID="speech-api-key"
        />
        <If when={store.view()?.hasKey === true}>
          <Switch
            testID="speech-api-key-clear"
            checked={form().clearKey}
            touch={touch}
            onChange={(checked) => store.updateForm({ clearKey: checked })}
          >
            {t("apiKeyClear")}
          </Switch>
        </If>
      </If>

      <If when={xfyun()}>
        <View class="gap-2">
          <Text class="text-sm font-medium text-foreground">{t("xfyun")}</Text>
          <Hint>{t("xfyunHint")}</Hint>
          <TextField
            label={t("xfyunAppId")}
            value={form().xfyunAppId}
            touch={touch}
            disabled={form().clearXfyunAppId}
            placeholder={store.view()?.hasAppId ? t("xfyunAppIdSet") : ""}
            onChange={(value) => store.updateForm({ xfyunAppId: value })}
            testID="speech-xfyun-appid"
          />
          <If when={store.view()?.hasAppId === true}>
            <Switch
              testID="speech-xfyun-appid-clear"
              checked={form().clearXfyunAppId}
              touch={touch}
              onChange={(checked) => store.updateForm({ clearXfyunAppId: checked })}
            >
              {t("credentialClear")}
            </Switch>
          </If>
          <TextField
            label={t("xfyunApiKey")}
            value={form().xfyunApiKey}
            masked
            touch={touch}
            disabled={form().clearXfyunApiKey}
            placeholder={store.view()?.hasApiKey ? t("xfyunApiKeySet") : ""}
            onChange={(value) => store.updateForm({ xfyunApiKey: value })}
            testID="speech-xfyun-apikey"
          />
          <If when={store.view()?.hasApiKey === true}>
            <Switch
              testID="speech-xfyun-apikey-clear"
              checked={form().clearXfyunApiKey}
              touch={touch}
              onChange={(checked) => store.updateForm({ clearXfyunApiKey: checked })}
            >
              {t("credentialClear")}
            </Switch>
          </If>
        </View>
      </If>

      <View class="gap-1">
        <FieldLabel>{xfyun() ? t("xfyunLanguage") : t("language")}</FieldLabel>
        <View role="radiogroup" accessibilityLabel={t("language")} style={CHOICE_GRID} class="gap-2">
          <Each of={LANGUAGES} key={(item) => item.value}>
            {(item) => (
              <Choice
                testID={`speech-${xfyun() ? "xfyun-language" : "language"}-${item().value}`}
                touch={touch}
                selected={(xfyun() ? form().xfyunLanguage : form().remoteLanguage) === item().value}
                onPress={() =>
                  xfyun()
                    ? store.updateForm({ xfyunLanguage: item().value })
                    : store.updateForm({ remoteLanguage: item().value })
                }
              >
                {t(item().key)}
              </Choice>
            )}
          </Each>
        </View>
      </View>

      <If when={!desktop}>
        <View class="gap-2">
          <View class="gap-1">
            <FieldLabel>{t("adapter.title")}</FieldLabel>
            <View style={CHOICE_GRID} class="gap-2">
              <Choice
                testID="speech-adapter-openai-compatible"
                touch={touch}
                selected={form().adapter === "openai-compatible"}
                onPress={() => store.updateForm({ adapter: "openai-compatible" })}
              >
                {t("adapter.openai-compatible")}
              </Choice>
              <Choice
                testID="speech-adapter-custom"
                touch={touch}
                selected={form().adapter === "custom"}
                onPress={() => store.updateForm({ adapter: "custom" })}
              >
                {t("adapter.custom")}
              </Choice>
            </View>
          </View>
          <TextField
            label={t("prompt.label")}
            hint={t("prompt.hint")}
            value={form().contextPrompt}
            multiline
            touch={touch}
            onChange={(value) => store.updateForm({ contextPrompt: value })}
            testID="speech-context-prompt"
          />
          <Switch
            testID="speech-allow-insecure"
            checked={form().allowInsecure}
            touch={touch}
            onChange={(checked) => store.updateForm({ allowInsecure: checked })}
          >
            {t("insecure.label")}
          </Switch>
          <Hint>{t("insecure.hint")}</Hint>
        </View>
      </If>

      <If when={desktop}>
        <ShareSection
          store={store}
          confirming={() => shareConfirming()}
          setConfirming={(value) => shareConfirming.set(value)}
        />
      </If>

      <If when={desktop}>
        <View class="flex-row flex-wrap items-center gap-2" testID="speech-probe-readiness">
          <Text class="text-xs text-muted-foreground">{t("probeReadiness")}</Text>
          <Tag
            tone={store.readiness() === "ready" ? "ok" : store.readiness() === "unknown" ? "muted" : "bad"}
          >
            {t(readinessLabelKey(store.readiness()))}
          </Tag>
        </View>
      </If>
    </Card>
  );
}

function SaveBar(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const desktop = store.desktop;
  return (
    <View class="flex-row flex-wrap items-center gap-3">
      <Button
        variant="primary"
        size={desktop ? "md" : "lg"}
        testID="speech-save"
        disabled={store.busy()}
        busy={store.busy()}
        class={desktop ? "" : "w-full"}
        onPress={() => void store.save()}
      >
        {store.busy() ? t("saving") : t("save")}
      </Button>
      <If when={store.saved()}>
        <Text testID="speech-save-status" accessibilityLiveRegion="polite" class="text-xs text-success-ink">
          {t("saved")}
        </Text>
      </If>
    </View>
  );
}

function CredentialNotices(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  return (
    <View class="gap-2">
      <If when={!!store.credentialInitError()}>
        <ErrorNotice
          testID="speech-credential-init-error"
          message={t("credential.initFailed")}
          detail={store.credentialInitError()}
        />
      </If>
      <If when={store.credentialKeyReplaced()}>
        <Hint tone="warning" testID="speech-credential-replaced">
          {t("credential.unreadableHint")}
        </Hint>
      </If>
      <If when={!store.credentialKeyPersisted()}>
        <Hint tone="warning" testID="speech-key-not-persisted">
          {t("credential.keyNotPersisted")}
        </Hint>
      </If>
    </View>
  );
}

function StatusCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const probing = signal(false);
  const reasons = () => store.view()?.readinessReasons ?? [];
  const readiness = () => store.readiness();
  const onProbe = async () => {
    if (probing()) return;
    probing.set(true);
    try {
      await store.probeChannels();
    } finally {
      probing.set(false);
    }
  };
  return (
    <Card testID="speech-status">
      <View class="flex-row items-center justify-between gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {t("status.title")}
        </Text>
        <Button
          size="md"
          variant="ghost"
          testID="speech-probe"
          disabled={probing()}
          busy={probing()}
          class="min-h-[44px]"
          onPress={() => void onProbe()}
        >
          {probing() ? t("status.probing") : t("status.probe")}
        </Button>
      </View>
      <Tag tone={readiness() === "ready" ? "ok" : "bad"} testID="speech-readiness">
        {t(readinessLabelKey(readiness()))}
      </Tag>
      <If when={reasons().length > 0}>
        <View class="gap-1">
          <Each of={reasons()} key={(reason) => reason}>
            {(reason) => (
              <Text class="text-xs text-muted-foreground">{`• ${t(`reason.${reason()}`)}`}</Text>
            )}
          </Each>
        </View>
      </If>
      <View
        testID="speech-local-unavailable"
        class="gap-1 rounded-(--radius-button) border border-dashed border-warning/50 bg-warning-light px-3 py-2.5"
      >
        <Text class="text-sm font-semibold text-foreground">{t("localUnavailable.title")}</Text>
        <Text class="text-xs leading-5 text-muted-foreground">{t("localUnavailable.note")}</Text>
      </View>
    </Card>
  );
}

function ImportCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const text = signal("");
  const scanUnavailable = signal(false);
  const share = () => store.pendingImport();
  const importErrorText = () => {
    const err = store.importError();
    if (!err) return null;
    if (err.kind === "not-speech-share" || err.kind === "malformed" || err.kind === "invalid") {
      return t("import.scanInvalid");
    }
    if (err.kind === "unsupported-version") return t("import.scanVersion");
    if (err.kind === "network:invalid-settings" || err.kind === "invalid-settings") {
      return t("errors.invalid-settings");
    }
    return errorTextOf(store, err.kind);
  };

  return (
    <Card testID="speech-import">
      <View class="flex-row items-center justify-between gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {t("import.title")}
        </Text>
        <Button
          size="md"
          variant="ghost"
          testID="speech-import-scan"
          class="min-h-[44px]"
          onPress={() => scanUnavailable.set(true)}
        >
          {t("import.scan")}
        </Button>
      </View>
      <Hint>{t("import.hint")}</Hint>
      <If when={scanUnavailable()}>
        <Hint tone="warning" testID="speech-scan-unavailable">
          {t("import.scanUnavailable")}
        </Hint>
      </If>

      <TextField
        label={t("import.inputLabel")}
        value={text()}
        multiline
        touch
        placeholder={t("import.inputPlaceholder")}
        onChange={(value) => text.set(value)}
        testID="speech-import-input"
      />
      <View class="flex-row flex-wrap items-center gap-2">
        <Button
          size="md"
          variant="secondary"
          testID="speech-import-parse"
          disabled={!text().trim()}
          class="min-h-[44px]"
          onPress={() => store.parseImport(text())}
        >
          {t("import.parse")}
        </Button>
        <If when={store.imported()}>
          <Tag tone="ok" testID="speech-imported">
            {t("import.imported")}
          </Tag>
        </If>
      </View>

      <If when={!!importErrorText()}>
        <ErrorNotice testID="speech-import-error" message={importErrorText() ?? ""} />
      </If>

      <If when={!!share()}>
        <View testID="speech-import-preview" class="gap-2 border-t border-border pt-3">
          <Text class="text-sm font-semibold text-foreground">{t("import.previewTitle")}</Text>
          <Hint>{t("import.overwriteHint")}</Hint>
          <View style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }} class="gap-x-3 gap-y-2">
            <MetaItem label={t("import.provider")}>
              {t(share()?.provider === "xfyun-rtasr" ? "providerXfyun" : "providerOpenai")}
            </MetaItem>
            <MetaItem label={t("import.endpoint")}>{share()?.endpoint ?? ""}</MetaItem>
            <MetaItem label={t("import.model")}>{share()?.model ?? ""}</MetaItem>
            <MetaItem label={t("import.language")}>{share()?.language ?? ""}</MetaItem>
            <MetaItem label={t("import.hasKey")}>
              {share()?.apiKey ? t("import.keyIncluded") : t("import.noKey")}
            </MetaItem>
          </View>
          <If when={share()?.allowInsecure === true}>
            <Text class="text-xs text-warning-ink" role="alert">
              {t("import.insecure")}
            </Text>
          </If>
          <View class="flex-row flex-wrap gap-2">
            <Button
              size="md"
              variant="primary"
              testID="speech-import-confirm"
              disabled={store.importing() || store.busy()}
              busy={store.importing()}
              class="min-h-[44px]"
              onPress={() => void store.confirmImport()}
            >
              {store.importing() ? t("import.importing") : t("import.confirm")}
            </Button>
            <Button
              size="md"
              variant="ghost"
              testID="speech-import-cancel"
              disabled={store.importing()}
              class="min-h-[44px]"
              onPress={() => store.cancelImport()}
            >
              {t("import.cancel")}
            </Button>
          </View>
        </View>
      </If>
    </Card>
  );
}

function TestCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  return (
    <Card testID="speech-test">
      <SectionHeader title={t("test.title")} hint={t("test.hint")} />
      <Hint tone="warning" testID="speech-test-unsupported">
        {t("test.unsupported")}
      </Hint>
    </Card>
  );
}

function DiagnosticsCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const cap = () => store.capture();
  const job = () => store.job();
  const jobNoSpeech = () => job()?.noSpeech === true || job()?.error?.kind === "no-speech";
  const jobText = () => jobResultText(job());
  const partialIncomplete = () => job()?.state === "failed" && !!job()?.partialText;
  const committed = () => cap().committedText || cap().partialText;
  const partialFallback = () => cap().partialText;
  const levelPct = () => Math.min(100, Math.round((cap().level ?? 0) * 100));

  return (
    <Card testID="speech-diagnostics">
      <SectionHeader title={t("diagnostics")} />
      <If when={store.form().provider === "xfyun-rtasr" && store.form().remoteEnabled}>
        <Hint>{t("remoteRecordingHint")}</Hint>
      </If>

      <View class="flex-row flex-wrap items-center gap-2">
        <If when={!store.recording()}>
          <Button
            size="sm"
            variant="primary"
            testID="speech-record-start"
            onPress={() => void store.startCapture()}
          >
            {t("recordStart")}
          </Button>
        </If>
        <If when={store.recording()}>
          <Button
            size="sm"
            variant="primary"
            testID="speech-record-stop"
            onPress={() => void store.stopCapture()}
          >
            {t("recordStop")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            testID="speech-record-abort"
            onPress={() => void store.abortCapture()}
          >
            {t("recordAbort")}
          </Button>
          <Tag tone="bad" testID="speech-recording-tag">
            {t("recording")}
          </Tag>
        </If>
      </View>

      <If when={store.recording()}>
        <View class="gap-1.5">
          <Text class="text-xs tabular-nums text-muted-foreground" testID="speech-capture-stats">
            {`${t("captured")}: ${formatBytes(cap().bytes)} · ${t("level")}: ${levelPct()}%`}
          </Text>
          <View class="h-2 overflow-hidden rounded-full bg-border">
            <View class="h-full rounded-full bg-primary" style={{ width: `${levelPct()}%` }} />
          </View>
          <If when={cap().truncated}>
            <Hint tone="warning">{t("partialIncomplete")}</Hint>
          </If>
        </View>
      </If>

      <View class="gap-1">
        <FieldLabel>{t("partialText")}</FieldLabel>
        <View
          testID="speech-partial-text"
          class="min-h-[54px] rounded-(--radius-button) border border-dashed border-border-strong bg-background px-3 py-2.5"
        >
          <If when={!!committed()}>
            <Text testID="speech-committed-text" class="text-sm text-foreground">
              {committed()}
            </Text>
          </If>
          <If when={!!cap().tentativeText}>
            <Text testID="speech-tentative-text" class="text-sm text-muted-foreground">
              {cap().tentativeText}
            </Text>
          </If>
          <If when={!committed() && !cap().tentativeText}>
            <Text testID="speech-partial-text-fallback" class="text-sm text-muted-foreground">
              {partialFallback() || t("noResult")}
            </Text>
          </If>
        </View>
        <Tag testID="speech-session-state">
          {`${t("sessionState")} · ${t(sessionStateKey(cap().sessionState))}`}
        </Tag>
      </View>

      <If when={!!cap().error}>
        <ErrorNotice
          testID="speech-capture-error"
          message={errorTitle(store, cap().error?.kind ?? "internal")}
          detail={cap().error?.message ?? null}
        />
      </If>

      <If when={job()?.state === "failed" && job()?.retryable === false}>
        <Hint testID="speech-replay-unavailable">{t("replayUnavailable")}</Hint>
      </If>

      <If when={!!job()}>
        <View testID="speech-job" class="gap-2 rounded-(--radius-button) border border-border bg-background p-3">
          <View class="flex-row flex-wrap items-center gap-2">
            <Tag
              tone={
                jobNoSpeech()
                  ? "muted"
                  : job()?.state === "completed"
                    ? "ok"
                    : job()?.state === "failed"
                      ? "bad"
                      : "info"
              }
            >
              {t(jobStateLabelKey(job()?.state ?? "running", jobNoSpeech()))}
            </Tag>
            <Tag>{providerLabel(store, job()?.provider)}</Tag>
            <If when={!!job()?.modelId}>
              <Tag>{job()?.modelId ?? ""}</Tag>
            </If>
            <Text class="text-xs tabular-nums text-muted-foreground">
              {`${formatElapsed(job()?.elapsedMs ?? 0)}`}
            </Text>
            <If when={job()?.state === "running"}>
              <Button
                size="sm"
                variant="secondary"
                testID="speech-job-cancel"
                onPress={() => void store.cancelJob()}
              >
                {t("cancelJob")}
              </Button>
            </If>
          </View>
          <If when={!!job()?.error}>
            <If when={jobNoSpeech()}>
              <Text
                class="text-xs text-muted-foreground"
                accessibilityLiveRegion="polite"
                testID="speech-job-no-speech"
              >
                {t("noSpeechHint")}
              </Text>
            </If>
            <If when={!jobNoSpeech()}>
              <ErrorNotice
                testID="speech-job-error"
                message={errorTitle(store, job()?.error?.kind ?? "internal")}
                detail={job()?.error?.message ?? null}
              />
            </If>
          </If>
          <If when={partialIncomplete()}>
            <Hint tone="warning" testID="speech-partial-incomplete">
              {t("partialIncomplete")}
            </Hint>
          </If>
          <View class="rounded-(--radius-button) border border-dashed border-border-strong bg-background px-3 py-2.5">
            <Text testID="speech-result" class="text-sm text-foreground">
              {jobText() || t("noResult")}
            </Text>
          </View>
          <If when={job()?.retryable === true || job()?.replayAvailable === true}>
            <View class="flex-row flex-wrap items-center gap-2">
              <If when={job()?.retryable === true}>
                <Button
                  size="sm"
                  variant="primary"
                  testID="speech-replay-retry"
                  onPress={() => void store.retryJob()}
                >
                  {t("retryRecognition")}
                </Button>
              </If>
              <If when={job()?.replayAvailable === true}>
                <Button
                  size="sm"
                  variant="secondary"
                  testID="speech-replay-clear"
                  onPress={() => void store.clearReplay()}
                >
                  {t("clearAudio")}
                </Button>
              </If>
              <Hint>{t("retrySameProvider")}</Hint>
            </View>
          </If>
        </View>
      </If>
      <If when={!job()}>
        <Hint testID="speech-no-result">{t("noResult")}</Hint>
      </If>
    </Card>
  );
}

function recordErrorLabel(store: SpeechStore, kind?: string | null): string {
  if (!kind) return "—";
  return isNoSpeech(kind) ? store.t("recordNoSpeech") : kind;
}

function DesktopRecords(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  const cols = "1.3fr 1fr 1.4fr 0.9fr 0.8fr 1.2fr";
  const headers = ["recordTime", "recordProvider", "recordModel", "recordBytes", "recordChars", "recordElapsed"];
  return (
    <View>
      <View style={{ display: "grid", gridTemplateColumns: cols }} class="pb-1.5">
        <Each of={headers} key={(key) => key}>
          {(key) => (
            <Text class="px-[9px] text-xs font-semibold text-muted-foreground">{t(key())}</Text>
          )}
        </Each>
      </View>
      <Each of={store.records()} key={(record) => record.id}>
        {(record) => {
          const rec = record();
          const err = rec.errorKind;
          const tone = err ? (isNoSpeech(err) ? "text-muted-foreground" : "text-danger-ink") : "text-foreground";
          return (
            <View
              testID={`speech-record-${rec.id}`}
              style={{ display: "grid", gridTemplateColumns: cols }}
              class="border-t border-border py-[7px]"
            >
              <Text class="px-[9px] text-xs tabular-nums text-muted-foreground">
                {formatTimestamp(rec.createdAt)}
              </Text>
              <Text class="px-[9px] text-xs text-foreground">{providerLabel(store, rec.provider)}</Text>
              <Text class={`px-[9px] text-xs ${tone}`}>{rec.modelId}</Text>
              <Text class="px-[9px] text-xs tabular-nums text-foreground">
                {formatBytes(rec.audioBytes)}
              </Text>
              <Text class="px-[9px] text-xs tabular-nums text-foreground">{rec.textChars}</Text>
              <View class="px-[9px] gap-0.5">
                <Text class={`text-xs tabular-nums ${tone}`}>{formatElapsed(rec.elapsedMs)}</Text>
                {err ? (
                  <Text class={`text-[11px] ${tone}`}>{recordErrorLabel(store, err)}</Text>
                ) : null}
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function MobileRecords(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  return (
    <View class="gap-2">
      <Each of={store.records()} key={(record) => record.id}>
        {(record) => {
          const rec = record();
          const err = rec.errorKind;
          return (
            <View
              testID={`speech-record-${rec.id}`}
              class="gap-1.5 rounded-(--radius-button) border border-border bg-background p-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs tabular-nums text-muted-foreground">
                  {formatTimestamp(rec.createdAt)}
                </Text>
                <Tag tone={!err ? "ok" : isNoSpeech(err) ? "muted" : "bad"}>
                  {!err ? t("records.success") : recordErrorLabel(store, err)}
                </Tag>
              </View>
              <View style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }} class="gap-x-3 gap-y-1.5">
                <MetaItem label={t("recordProvider")}>{providerLabel(store, rec.provider)}</MetaItem>
                <MetaItem label={t("recordModel")}>{rec.modelId}</MetaItem>
                <MetaItem label={t("records.language")}>{rec.language || "—"}</MetaItem>
                <MetaItem label={t("recordBytes")}>{formatBytes(rec.audioBytes)}</MetaItem>
                <MetaItem label={t("recordChars")}>{String(rec.textChars)}</MetaItem>
                <MetaItem label={t("recordElapsed")}>{formatElapsed(rec.elapsedMs)}</MetaItem>
                <MetaItem label={t("records.caller")}>{rec.callerTag || t("records.noCaller")}</MetaItem>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function RecordsCard(props: { store: SpeechStore }) {
  const store = props.store;
  const t = store.t;
  return (
    <Card testID="speech-records">
      <SectionHeader
        title={t("records")}
        hint={t("recordsHint")}
        aside={
          <Button
            size="sm"
            variant="secondary"
            testID="speech-records-refresh"
            class={store.desktop ? "" : "min-h-[44px]"}
            onPress={() => void store.loadRecords()}
          >
            {t("refresh")}
          </Button>
        }
      />
      <If when={!!store.recordsError()}>
        <ErrorNotice
          testID="speech-records-error"
          message={errorTitle(store, store.recordsError()?.kind ?? "internal")}
          detail={store.recordsError()?.message ?? null}
        />
      </If>
      <If when={store.records().length === 0}>
        <EmptyState title={t("emptyRecords")} testID="speech-empty-records" />
      </If>
      <If when={store.records().length > 0 && store.desktop}>
        <DesktopRecords store={store} />
      </If>
      <If when={store.records().length > 0 && !store.desktop}>
        <MobileRecords store={store} />
      </If>
    </Card>
  );
}

/** Root surface shared by the desktop and mobile NSH hosts. */
export function SpeechApp() {
  const bridge = createHostBridge();
  const store = createSpeechStore(bridge);
  const desktop = store.desktop;

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)));
  bridge.onActiveChange((value) => {
    const wasActive = store.active();
    store.active.set(value);
    if (value === wasActive) return;
    if (!value) {
      // 后台暂停采集与任务轮询定时器。
      store.pausePolling();
    } else {
      store.resumePolling();
    }
  });
  bridge.onBackRequest((requestId) => {
    void bridge.backResult(requestId, false);
  });
  bridge.reportRoute("/");
  store.start();
  cleanup(() => store.stop());

  const t = store.t;
  const err = () => store.error();
  const errTitle = () => {
    const current = err();
    if (!current) return "";
    return `${t("error")}: ${errorTitle(store, current.kind)}`;
  };

  return (
    <View class="flex-1 bg-background" testID="speech-page">
      <Scroll class="flex-1" contentClass="items-center">
        <View
          class={
            desktop
              ? "w-full max-w-[1180px] gap-4 px-[22px] pt-[22px] pb-10"
              : "w-full gap-4 px-3 pt-2 pb-6"
          }
        >
          <Header store={store} />

          <If when={store.loading()}>
            <Text class="text-sm text-muted-foreground" testID="speech-loading">
              {t("loading")}
            </Text>
          </If>
          <If when={!!err()}>
            <ErrorNotice
              testID="speech-error"
              message={errTitle()}
              detail={err()?.message ?? null}
              detailTestID="speech-error-detail"
            />
          </If>
          <If when={!!store.formError()}>
            <ErrorNotice testID="speech-form-error" message={t(store.formError() ?? "")} />
          </If>

          <If when={desktop}>
            <View class="gap-4">
              <RemoteCard store={store} />
              <SaveBar store={store} />
              <DiagnosticsCard store={store} />
              <RecordsCard store={store} />
            </View>
          </If>
          <If when={!desktop}>
            <View class="gap-4">
              <CredentialNotices store={store} />
              <StatusCard store={store} />
              <ImportCard store={store} />
              <RemoteCard store={store} />
              <SaveBar store={store} />
              <TestCard store={store} />
              <RecordsCard store={store} />
            </View>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
