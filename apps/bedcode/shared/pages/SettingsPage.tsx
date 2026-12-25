/**
 * 设置页：应用业务设置分组。
 *
 * 归属与旧版一致：宿主平台设置（深浅色 / 语言 / 系统 / 日志 / 授权 / 关于）由
 * 宿主壳持有；本页承载应用业务设置：
 * 外观 / 配对设置 / 链路加密 / 语音输入 / 会话默认值 / 应用更新。
 *
 * 设置值写入宿主 KV 或插件命令；写入失败必须可见（toast + 分组内提示），
 * 移动端没有对应宿主能力的分组显性说明，不渲染假开关。
 */
import { appInfo, Scroll, signal, Text, View } from "nsh";
import type { JSX } from "nsh";
import type { BedcodeStore } from "../store";
import { APP_PALETTES, type AppPalette } from "../types";
import { PALETTE_META } from "../theme/palettes";
import {
  Button,
  Card,
  Notice,
  NumberField,
  Segmented,
  SettingsGlyph,
  SwatchButton,
  Switch,
  Tag,
  TextField,
} from "../ui";

const TTL_MIN = 60;
const TTL_MAX = 3600;
const FORM_DEFAULTS_KEY = "session.formDefaults";
const VOICE_ENABLED_KEY = "voice.terminalEnabled";
const VOICE_AUTO_INSERT_KEY = "voice.autoInsert";

interface FormDefaults {
  environment?: string;
  wslDistro?: string;
  workingDir?: string;
  command?: string;
}

function clampTtl(raw: number): number {
  if (!Number.isFinite(raw)) return TTL_MIN;
  return Math.min(TTL_MAX, Math.max(TTL_MIN, Math.round(raw)));
}

function SettingsSection(props: { title: string; testID?: string; children?: JSX.Element }) {
  return (
    <View class="gap-2" testID={props.testID}>
      <Text class="px-0.5 text-xs font-medium text-muted-foreground">{props.title}</Text>
      <Card baseClass="gap-0 rounded-(--radius) border border-border bg-card p-0">
        {props.children}
      </Card>
    </View>
  );
}

function SettingRow(props: { children?: JSX.Element; first?: boolean; class?: string }) {
  return (
    <View
      class={`flex-row items-center justify-between gap-4 px-4 py-3.5 ${
        props.first ? "" : "border-t border-border"
      } ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

function PaletteOption(props: {
  store: BedcodeStore;
  value: AppPalette;
  onSelect: (value: AppPalette) => void;
}) {
  const meta = PALETTE_META[props.value];
  const label = () => props.store.t(meta.labelKey);
  const selected = () => props.store.palette() === props.value;
  return (
    <SwatchButton
      selected={selected()}
      accessibilityLabel={label()}
      testID={`settings-palette-${props.value}`}
      onPress={() => props.onSelect(props.value)}
      class="w-[84px]"
    >
      <View class="flex-row gap-1">
        <View
          testID={`settings-palette-${props.value}-swatch-page`}
          class="h-4 w-4 rounded-sm border border-border"
          style={{ backgroundColor: meta.swatches.page }}
        />
        <View
          testID={`settings-palette-${props.value}-swatch-card`}
          class="h-4 w-4 rounded-sm border border-border"
          style={{ backgroundColor: meta.swatches.card }}
        />
        <View
          testID={`settings-palette-${props.value}-swatch-primary`}
          class="h-4 w-4 rounded-sm border border-border"
          style={{ backgroundColor: meta.swatches.primary }}
        />
      </View>
      <Text class="mt-1.5 text-center text-xs text-muted-foreground">{label()}</Text>
    </SwatchButton>
  );
}

function AppearanceSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const saveError = signal<string | null>(null);
  async function select(value: AppPalette): Promise<void> {
    saveError.set(null);
    try {
      await store.setPalette(value);
      store.showToast(store.t("appearance.saved"), "success");
    } catch (e) {
      console.error("[BedCode] palette save failed", e);
      saveError.set(store.t("appearance.saveFailed"));
      store.showToast(store.t("appearance.saveFailed"), "error");
    }
  }
  return (
    <SettingsSection title={store.t("appearance.settings.title")} testID="settings-section-appearance">
      <SettingRow first class="items-start gap-6">
        <Text class="shrink-0 pt-0.5 text-sm text-foreground">
          {store.t("appearance.palette")}
        </Text>
        <View
          class="flex-row flex-wrap items-start justify-end gap-2"
          testID="settings-palette-options"
        >
          <Each of={[...APP_PALETTES]} key={(value) => value}>
            {(value) => (
              <PaletteOption store={store} value={value()} onSelect={(next) => void select(next)} />
            )}
          </Each>
        </View>
      </SettingRow>
      <If when={saveError() !== null}>
        <View class="border-t border-border px-4 py-3">
          <Notice tone="danger" testID="settings-palette-error">
            {saveError() ?? ""}
          </Notice>
        </View>
      </If>
    </SettingsSection>
  );
}

function PairingSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const supported = store.commands.supports("session.settings.ttl.get");
  const qrTtl = signal(300);
  const codeTtl = signal(60);

  if (supported) {
    queueMicrotask(async () => {
      try {
        const raw = await store.commands.invoke<{ qrTokenTtl?: number; pairingCodeTtl?: number }>(
          "session.settings.ttl.get",
          {},
        );
        if (typeof raw?.qrTokenTtl === "number") qrTtl.set(raw.qrTokenTtl);
        if (typeof raw?.pairingCodeTtl === "number") codeTtl.set(raw.pairingCodeTtl);
      } catch (e) {
        console.error("[BedCode] pairing ttl load failed", e);
        store.showToast(store.t("pairing.settings.saveFailed"), "error");
      }
    });
  }

  async function save(key: "qrTokenTtl" | "pairingCodeTtl", value: number): Promise<void> {
    if (!supported) return;
    const clamped = clampTtl(value);
    if (key === "qrTokenTtl") qrTtl.set(clamped);
    else codeTtl.set(clamped);
    try {
      await store.commands.invoke("session.settings.ttl.set", { key, value: clamped });
      store.showToast(store.t("pairing.settings.saved"), "success");
    } catch (e) {
      console.error("[BedCode] pairing ttl save failed", e);
      store.showToast(store.t("pairing.settings.saveFailed"), "error");
    }
  }

  function onTtlChange(key: "qrTokenTtl" | "pairingCodeTtl", value: number): void {
    if (key === "qrTokenTtl") qrTtl.set(value);
    else codeTtl.set(value);
    if (value >= TTL_MIN && value <= TTL_MAX) void save(key, value);
  }

  return (
    <SettingsSection title={store.t("pairing.settings.title")} testID="settings-section-pairing">
      <If when={!supported}>
        <View class="px-4 py-3.5">
          <Notice testID="settings-pairing-unavailable">
            {store.t("app.mobileFeatureUnavailable")}
          </Notice>
        </View>
      </If>
      <If when={supported}>
        <SettingRow first>
          <Text class="text-sm text-foreground">{store.t("pairing.settings.qrValidity")}</Text>
          <NumberField
            value={qrTtl()}
            min={TTL_MIN}
            max={TTL_MAX}
            onChange={(value) => onTtlChange("qrTokenTtl", value)}
            accessibilityLabel={store.t("pairing.settings.qrValidity")}
            testID="settings-qr-ttl"
            class="w-[132px]"
          />
        </SettingRow>
        <SettingRow>
          <Text class="text-sm text-foreground">
            {store.t("pairing.settings.pairingCodeTtl")}
          </Text>
          <NumberField
            value={codeTtl()}
            min={TTL_MIN}
            max={TTL_MAX}
            onChange={(value) => onTtlChange("pairingCodeTtl", value)}
            accessibilityLabel={store.t("pairing.settings.pairingCodeTtl")}
            testID="settings-pairing-ttl"
            class="w-[132px]"
          />
        </SettingRow>
      </If>
    </SettingsSection>
  );
}

function LinkCryptoSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const policy = () => store.linkCrypto();
  const forced = () => policy()?.mode === "required";
  const policyLabel = () =>
    forced()
      ? store.t("linkCrypto.forced")
      : policy()?.mode === "preferred"
        ? store.t("linkCrypto.currentPreferred")
        : store.t("linkCrypto.currentOff");
  return (
    <SettingsSection title={store.t("linkCrypto.title")} testID="settings-section-link-crypto">
      <SettingRow first>
        <Text class="text-sm text-foreground">{store.t("linkCrypto.policy")}</Text>
        <Tag tone={forced() ? "ok" : "warn"} testID="link-crypto-policy">
          {policyLabel()}
        </Tag>
      </SettingRow>
      <If when={store.linkCryptoError() !== ""}>
        <View class="border-t border-border px-4 py-3">
          <Notice tone="warning">{store.linkCryptoError()}</Notice>
        </View>
      </If>
      <If when={policy() !== null && !forced()}>
        <View class="flex-row justify-end border-t border-border px-4 py-3">
          <Button
            variant="primary"
            size="sm"
            testID="link-crypto-enforce"
            onPress={() => {
              void store.setLinkCryptoRequired().then(
                () => store.showToast(store.t("linkCrypto.enforced"), "success"),
                () => store.showToast(store.t("linkCrypto.writeFailed"), "error"),
              );
            }}
          >
            {store.t("linkCrypto.enforce")}
          </Button>
        </View>
      </If>
    </SettingsSection>
  );
}

function VoiceSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const enabled = signal(false);
  const autoInsert = signal(true);
  const serviceReady = signal<boolean | null>(null);
  const error = signal<string | null>(null);
  queueMicrotask(async () => {
    try {
      enabled.set((await store.bridge.storageGet<boolean>(VOICE_ENABLED_KEY)) === true);
      const storedAuto = await store.bridge.storageGet<boolean>(VOICE_AUTO_INSERT_KEY);
      autoInsert.set(storedAuto !== false);
    } catch (e) {
      console.warn("[BedCode] voice settings load failed", e);
    }
    if (store.commands.supports("session.voice.probe")) {
      try {
        const probe = await store.commands.invoke<{ available?: boolean; registered?: boolean }>(
          "session.voice.probe",
          {},
        );
        serviceReady.set(probe?.available === true || probe?.registered === true);
      } catch (e) {
        console.warn("[BedCode] voice probe failed", e);
        serviceReady.set(false);
      }
    }
  });

  async function persist(key: string, value: boolean): Promise<void> {
    error.set(null);
    try {
      await store.bridge.storageSet(key, value);
    } catch (e) {
      console.error("[BedCode] voice settings save failed", e);
      error.set(store.t("voice.settings.saveFailed"));
      store.showToast(store.t("voice.settings.saveFailed"), "error");
    }
  }

  return (
    <SettingsSection title={store.t("voice.settings.title")} testID="settings-section-voice">
      <SettingRow first>
        <Text class="text-sm text-foreground">{store.t("voice.settings.enable")}</Text>
        <Switch
          checked={enabled() && serviceReady() !== false}
          disabled={serviceReady() === false}
          onChange={(value) => {
            enabled.set(value);
            void persist(VOICE_ENABLED_KEY, value);
          }}
          testID="settings-voice-toggle"
        />
      </SettingRow>
      <SettingRow>
        <Text class="text-sm text-foreground">{store.t("voice.settings.autoInsert")}</Text>
        <Switch
          checked={autoInsert()}
          onChange={(value) => {
            autoInsert.set(value);
            void persist(VOICE_AUTO_INSERT_KEY, value);
          }}
          testID="settings-voice-auto-insert"
        />
      </SettingRow>
      <If when={error() !== null}>
        <View class="border-t border-border px-4 py-3">
          <Notice tone="danger" testID="settings-voice-error">
            {error() ?? ""}
          </Notice>
        </View>
      </If>
    </SettingsSection>
  );
}

function SessionSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const supported = store.commands.supports("session.get");
  const platform = () => (store.bridge.params.platform || "linux").toLowerCase();
  const availableEnvs = (): string[] => {
    if (platform() === "windows") return ["windows", "wsl2"];
    return ["linux"];
  };
  const environment = signal("linux");
  const command = signal("");
  const savedCommand = signal("");
  const error = signal<string | null>(null);

  if (supported) {
    queueMicrotask(async () => {
      try {
        const raw = (await store.bridge.storageGet<FormDefaults>(FORM_DEFAULTS_KEY)) ?? {};
        const envs = availableEnvs();
        const stored = raw.environment && envs.includes(raw.environment) ? raw.environment : envs[0];
        environment.set(stored ?? "linux");
        const saved = raw.command ?? "";
        command.set(saved);
        savedCommand.set(saved);
      } catch (e) {
        console.warn("[BedCode] session settings load failed", e);
      }
    });
  }

  async function persist(patch: Partial<FormDefaults>): Promise<boolean> {
    if (!supported) return false;
    error.set(null);
    try {
      const current = (await store.bridge.storageGet<FormDefaults>(FORM_DEFAULTS_KEY)) ?? {};
      await store.bridge.storageSet(FORM_DEFAULTS_KEY, { ...current, ...patch });
      store.showToast(store.t("session.settings.saved"), "success");
      return true;
    } catch (e) {
      console.error("[BedCode] session settings save failed", e);
      error.set(store.t("session.settings.saveFailed"));
      store.showToast(store.t("session.settings.saveFailed"), "error");
      return false;
    }
  }

  function envOptions(): Array<{ value: string; label: string }> {
    return availableEnvs().map((value) => ({
      value,
      label:
        value === "windows"
          ? store.t("session.form.windowsNative")
          : value === "wsl2"
            ? "WSL2"
            : store.t("session.form.linuxNative"),
    }));
  }

  function selectEnvironment(value: string): void {
    if (value === environment()) return;
    environment.set(value);
    void persist({ environment: value });
  }

  function commitCommand(): void {
    const next = command().trim();
    if (next === savedCommand()) return;
    void persist({ command: next }).then((ok) => {
      if (ok) savedCommand.set(next);
    });
  }

  return (
    <SettingsSection title={store.t("session.settings.title")} testID="settings-section-session">
      <If when={!supported}>
        <View class="px-4 py-3.5">
          <Notice testID="settings-session-unavailable">
            {store.t("app.mobileFeatureUnavailable")}
          </Notice>
        </View>
      </If>
      <If when={supported}>
        <SettingRow first>
          <Text class="text-sm text-foreground">
            {store.t("session.settings.defaultEnvironment")}
          </Text>
          <Segmented
            value={environment()}
            items={envOptions()}
            onChange={selectEnvironment}
            accessibilityLabel={store.t("session.settings.defaultEnvironment")}
            touch={store.isMobile}
            testID="settings-session-environment"
          />
        </SettingRow>
        <SettingRow>
          <Text class="text-sm text-foreground">{store.t("session.settings.defaultCommand")}</Text>
          <TextField
            value={command()}
            onChange={command.set}
            onSubmit={commitCommand}
            onBlur={commitCommand}
            placeholder="claude"
            accessibilityLabel={store.t("session.settings.defaultCommand")}
            testID="settings-session-command"
            class="w-56"
          />
        </SettingRow>
      </If>
      <If when={error() !== null}>
        <View class="border-t border-border px-4 py-3">
          <Notice tone="danger" testID="settings-session-error">
            {error() ?? ""}
          </Notice>
        </View>
      </If>
    </SettingsSection>
  );
}

function UpdateSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const version = () => store.updateCurrentVersion() ?? appInfo().version ?? "—";
  const statusText = () => {
    switch (store.updateStatus()) {
      case "checking":
        return store.t("settings.appUpdate.checking");
      case "ok":
        return store.t("settings.appUpdate.upToDate");
      case "available":
        return store.t("settings.appUpdate.available", { version: store.updateVersion() ?? "" });
      case "error":
        return store.t("settings.appUpdate.checkFailed");
      default:
        return "";
    }
  };
  const statusTone = () => {
    switch (store.updateStatus()) {
      case "available":
        return "text-info-ink";
      case "error":
        return "text-danger-ink";
      case "ok":
        return "text-success-ink";
      default:
        return "text-muted-foreground";
    }
  };
  return (
    <SettingsSection title={store.t("settings.appUpdate.title")} testID="settings-section-update">
      <SettingRow first>
        <View class="flex-row items-center gap-2">
          <Text class="text-sm text-foreground">{store.t("settings.appUpdate.currentVersion")}</Text>
          <Text class="text-sm text-muted-foreground" testID="settings-current-version">
            {version()}
          </Text>
        </View>
        <Button
          size="sm"
          testID="settings-check-update"
          busy={store.updateStatus() === "checking"}
          onPress={() => void store.checkForUpdate()}
        >
          {store.t("settings.appUpdate.check")}
        </Button>
      </SettingRow>
      <If when={statusText() !== ""}>
        <View class="border-t border-border px-4 py-3">
          <Text class={`text-xs leading-5 ${statusTone()}`} testID="settings-update-status">
            {statusText()}
          </Text>
        </View>
      </If>
    </SettingsSection>
  );
}

export function SettingsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  return (
    <Scroll class="flex-1">
      <View testID="bedcode-settings" class="mx-auto w-full max-w-3xl gap-6 p-5">
        <View class="flex-row items-center gap-2">
          <SettingsGlyph />
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t("settings.title")}
          </Text>
        </View>
        <AppearanceSection store={store} />
        <PairingSettingsSection store={store} />
        <LinkCryptoSettingsSection store={store} />
        <VoiceSettingsSection store={store} />
        <SessionSettingsSection store={store} />
        <UpdateSection store={store} />
      </View>
    </Scroll>
  );
}
