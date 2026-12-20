/**
 * 设置页：应用业务设置七组。
 *
 * 归属与旧版一致：宿主平台设置（深浅色 / 语言 / 系统 / 日志 / 授权 / 关于）由
 * 宿主壳持有；本页承载应用业务设置：
 * 外观 / 配对 / 中转服务器 / 链路加密 / 语音输入 / 会话默认值 / 应用更新。
 *
 * 设置值写入宿主 KV 或插件命令；写入失败必须可见（toast + 分组内提示），
 * 移动端没有对应宿主能力的分组显性说明，不渲染假开关。
 */
import { appInfo, Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { AppPalette } from "../types";
import { Button, Card, Notice, SectionHeader, SelectField, Switch, TextField } from "../ui";

const PALETTE_OPTIONS: readonly AppPalette[] = [
  "warm",
  "cool",
  "forest",
  "ocean",
  "sunset",
  "violet",
];
const PALETTE_KEYS: Record<string, string> = {
  warm: "appearance.paletteWarm",
  cool: "appearance.paletteCool",
  forest: "appearance.paletteForest",
  ocean: "appearance.paletteOcean",
  sunset: "appearance.paletteSunset",
  violet: "appearance.paletteViolet",
};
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
  port?: number;
}

function clampTtl(raw: number): number {
  if (!Number.isFinite(raw)) return TTL_MIN;
  return Math.min(TTL_MAX, Math.max(TTL_MIN, Math.round(raw)));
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
    <Card testID="settings-section-appearance">
      <SectionHeader title={store.t("appearance.settings.title")} />
      <View class="flex-row flex-wrap gap-1.5" testID="settings-palette-options">
        <Each of={[...PALETTE_OPTIONS]} key={(value) => value}>
          {(value) => (
            <Button
              size="sm"
              variant={store.palette() === value() ? "primary" : "secondary"}
              selected={store.palette() === value()}
              testID={`settings-palette-${value()}`}
              onPress={() => void select(value())}
            >
              {store.t(PALETTE_KEYS[value()] ?? "appearance.palette")}
            </Button>
          )}
        </Each>
      </View>
      <If when={saveError() !== null}>
        <Notice tone="danger" testID="settings-palette-error">
          {saveError() ?? ""}
        </Notice>
      </If>
    </Card>
  );
}

function PairingSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const supported = store.commands.supports("session.settings.ttl.get");
  const qrTtl = signal("60");
  const codeTtl = signal("60");
  const error = signal<string | null>(null);
  const saved = signal<string | null>(null);

  if (supported) {
    queueMicrotask(async () => {
      try {
        const raw = await store.commands.invoke<{ qrTokenTtl?: number; pairingCodeTtl?: number }>(
          "session.settings.ttl.get",
          {},
        );
        if (typeof raw?.qrTokenTtl === "number") qrTtl.set(String(raw.qrTokenTtl));
        if (typeof raw?.pairingCodeTtl === "number") codeTtl.set(String(raw.pairingCodeTtl));
      } catch (e) {
        console.error("[BedCode] pairing ttl load failed", e);
        error.set(store.t("pairing.settings.saveFailed"));
      }
    });
  }

  async function save(key: "qrTokenTtl" | "pairingCodeTtl", value: string): Promise<void> {
    if (!supported) return;
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < TTL_MIN || parsed > TTL_MAX) {
      error.set(store.t("pairing.settings.invalidRange", { min: TTL_MIN, max: TTL_MAX }));
      return;
    }
    error.set(null);
    saved.set(null);
    try {
      await store.commands.invoke("session.settings.ttl.set", { key, value: clampTtl(parsed) });
      saved.set(store.t("pairing.settings.saved"));
    } catch (e) {
      console.error("[BedCode] pairing ttl save failed", e);
      error.set(store.t("pairing.settings.saveFailed"));
      store.showToast(store.t("pairing.settings.saveFailed"), "error");
    }
  }

  return (
    <Card testID="settings-section-pairing">
      <SectionHeader title={store.t("pairing.settings.title")} />
      <If when={!supported}>
        <Notice testID="settings-pairing-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={supported}>
        <View class="flex-row flex-wrap gap-2">
          <TextField
            label={store.t("pairing.settings.qrValidity")}
            value={qrTtl()}
            onChange={qrTtl.set}
            onSubmit={() => void save("qrTokenTtl", qrTtl())}
            testID="settings-qr-ttl"
            class="w-40"
          />
          <TextField
            label={store.t("pairing.settings.pairingCodeTtl")}
            value={codeTtl()}
            onChange={codeTtl.set}
            onSubmit={() => void save("pairingCodeTtl", codeTtl())}
            testID="settings-pairing-ttl"
            class="w-40"
          />
          <View class="items-end justify-end">
            <Button
              size="sm"
              variant="primary"
              testID="settings-pairing-save"
              onPress={() => {
                void save("qrTokenTtl", qrTtl());
                void save("pairingCodeTtl", codeTtl());
              }}
            >
              {store.t("pairing.settings.save")}
            </Button>
          </View>
        </View>
        <If when={error() !== null}>
          <Notice tone="danger" testID="settings-pairing-error">{error() ?? ""}</Notice>
        </If>
        <If when={saved() !== null}>
          <Notice tone="success" testID="settings-pairing-saved">{saved() ?? ""}</Notice>
        </If>
      </If>
    </Card>
  );
}

function RelaySection(props: { store: BedcodeStore }) {
  const store = props.store;
  const supported = store.commands.supports("session.relay.config");
  const detail = signal<string | null>(null);
  const error = signal<string | null>(null);
  if (supported) {
    queueMicrotask(async () => {
      try {
        const raw = await store.commands.invoke<{
          addresses?: unknown[];
          source?: string;
        }>("session.relay.config", {});
        const count = Array.isArray(raw?.addresses) ? raw.addresses.length : 0;
        detail.set(
          count > 0
            ? store.t("relay.moved.configured", {
                count,
                source: store.t("relay.moved.sourceCenter"),
              })
            : store.t("relay.moved.empty"),
        );
      } catch (e) {
        console.error("[BedCode] relay config failed", e);
        error.set(store.t("relay.moved.loadFailed", { message: String(e) }));
      }
    });
  }
  return (
    <Card testID="settings-section-relay">
      <SectionHeader title={store.t("relay.title")} hint={store.t("relay.moved.desc")} />
      <If when={!supported}>
        <Notice testID="settings-relay-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={supported}>
        <If when={detail() !== null}>
          <Text class="text-sm text-foreground" testID="settings-relay-detail">
            {detail() ?? ""}
          </Text>
        </If>
        <If when={error() !== null}>
          <Notice tone="warning" testID="settings-relay-error">{error() ?? ""}</Notice>
        </If>
        <Text class="text-xs text-muted-foreground">{store.t("relay.moved.openUnavailable")}</Text>
      </If>
    </Card>
  );
}

function LinkCryptoSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const policy = () => store.linkCrypto();
  return (
    <Card testID="settings-section-link-crypto">
      <SectionHeader title={store.t("linkCrypto.title")} hint={store.t("linkCrypto.policyDesc")} />
      <If when={store.linkCryptoError() !== ""}>
        <Notice tone="warning">{store.linkCryptoError()}</Notice>
      </If>
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm text-foreground">{store.t("linkCrypto.policy")}</Text>
        <Text class="text-sm text-muted-foreground">
          {policy()?.mode === "required"
            ? store.t("linkCrypto.forced")
            : policy()?.mode === "preferred"
              ? store.t("linkCrypto.currentPreferred")
              : store.t("linkCrypto.currentOff")}
        </Text>
      </View>
      <If when={policy() !== null && policy()?.mode !== "required"}>
        <View class="flex-row justify-end">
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
    </Card>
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
    <Card testID="settings-section-voice">
      <SectionHeader
        title={store.t("voice.settings.title")}
        hint={
          serviceReady() === false
            ? store.t("voice.settings.notRegisteredHint")
            : store.t("voice.settings.hint")
        }
      />
      <View class="flex-row items-center justify-between gap-2">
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
      </View>
      <View class="flex-row items-center justify-between gap-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <Text class="text-sm text-foreground">{store.t("voice.settings.autoInsert")}</Text>
          <Text class="text-xs text-muted-foreground">{store.t("voice.settings.autoInsertHint")}</Text>
        </View>
        <Switch
          checked={autoInsert()}
          onChange={(value) => {
            autoInsert.set(value);
            void persist(VOICE_AUTO_INSERT_KEY, value);
          }}
          testID="settings-voice-auto-insert"
        />
      </View>
      <If when={error() !== null}>
        <Notice tone="danger" testID="settings-voice-error">{error() ?? ""}</Notice>
      </If>
    </Card>
  );
}

function SessionSettingsSection(props: { store: BedcodeStore }) {
  const store = props.store;
  const supported = store.commands.supports("session.get");
  const environment = signal("linux");
  const command = signal("");
  const port = signal("8765");
  const error = signal<string | null>(null);
  const saved = signal<string | null>(null);

  if (supported) {
    queueMicrotask(async () => {
      try {
        const raw = (await store.bridge.storageGet<FormDefaults>(FORM_DEFAULTS_KEY)) ?? {};
        environment.set(raw.environment === "wsl2" ? "wsl2" : "linux");
        command.set(raw.command ?? "");
        if (typeof raw.port === "number") port.set(String(raw.port));
      } catch (e) {
        console.warn("[BedCode] session settings load failed", e);
      }
    });
  }

  async function save(): Promise<void> {
    if (!supported) return;
    const parsedPort = Number(port());
    if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
      error.set(store.t("session.settings.portInvalid"));
      return;
    }
    error.set(null);
    saved.set(null);
    try {
      const current = (await store.bridge.storageGet<FormDefaults>(FORM_DEFAULTS_KEY)) ?? {};
      await store.bridge.storageSet(FORM_DEFAULTS_KEY, {
        ...current,
        environment: environment(),
        command: command().trim(),
        port: parsedPort,
      });
      saved.set(store.t("session.settings.saved"));
    } catch (e) {
      console.error("[BedCode] session settings save failed", e);
      error.set(store.t("session.settings.saveFailed"));
      store.showToast(store.t("session.settings.saveFailed"), "error");
    }
  }

  return (
    <Card testID="settings-section-session">
      <SectionHeader title={store.t("session.settings.title")} />
      <If when={!supported}>
        <Notice testID="settings-session-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={supported}>
        <View class="flex-row flex-wrap items-end gap-2">
          <SelectField
            label={store.t("session.settings.defaultEnvironment")}
            value={environment()}
            options={[
              { value: "linux", label: store.t("session.form.linuxNative") },
              { value: "wsl2", label: "WSL2" },
            ]}
            onChange={(value) => environment.set(value)}
            size="sm"
            testID="settings-session-environment"
            class="w-40"
          />
          <TextField
            label={store.t("session.settings.defaultCommand")}
            value={command()}
            onChange={command.set}
            testID="settings-session-command"
            class="min-w-48 flex-1"
          />
          <TextField
            label={store.t("session.settings.defaultPort")}
            value={port()}
            onChange={port.set}
            testID="settings-session-port"
            class="w-32"
          />
        </View>
        <View class="flex-row justify-end">
          <Button size="sm" variant="primary" testID="settings-session-save" onPress={() => void save()}>
            {store.t("session.settings.save")}
          </Button>
        </View>
        <If when={error() !== null}>
          <Notice tone="danger" testID="settings-session-error">{error() ?? ""}</Notice>
        </If>
        <If when={saved() !== null}>
          <Notice tone="success" testID="settings-session-saved">{saved() ?? ""}</Notice>
        </If>
      </If>
    </Card>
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
  return (
    <Card testID="settings-section-update">
      <SectionHeader title={store.t("settings.appUpdate.title")} />
      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm text-muted-foreground">
          {store.t("settings.appUpdate.currentVersion")}
        </Text>
        <Text class="text-sm text-foreground" testID="settings-current-version">
          {version()}
        </Text>
      </View>
      <If when={statusText() !== ""}>
        <Notice
          tone={
            store.updateStatus() === "available"
              ? "info"
              : store.updateStatus() === "error"
                ? "warning"
                : "success"
          }
        >
          {statusText()}
        </Notice>
      </If>
      <View class="flex-row justify-end">
        <Button
          size="sm"
          testID="settings-check-update"
          busy={store.updateStatus() === "checking"}
          onPress={() => void store.checkForUpdate()}
        >
          {store.t("settings.appUpdate.check")}
        </Button>
      </View>
    </Card>
  );
}

export function SettingsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  return (
    <Scroll class="flex-1">
      <View testID="bedcode-settings" class="w-full gap-4 p-5">
        <View class="flex-row items-center justify-between gap-2">
          <Text role="header" class="text-lg font-semibold text-foreground">
            {store.t("settings.title")}
          </Text>
          <If when={!store.isMobile}>
            <Button size="sm" testID="settings-open-server" onPress={() => store.navigate("/server")}>
              {store.t("server.title")}
            </Button>
          </If>
        </View>
        <AppearanceSection store={store} />
        <PairingSettingsSection store={store} />
        <RelaySection store={store} />
        <LinkCryptoSettingsSection store={store} />
        <VoiceSettingsSection store={store} />
        <SessionSettingsSection store={store} />
        <UpdateSection store={store} />
      </View>
    </Scroll>
  );
}