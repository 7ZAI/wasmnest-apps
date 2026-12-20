import { Clipboard, computed, signal, Text, View } from "nsh";
import {
  RELAY_DEFAULT_PORT,
  RELAY_DEFAULT_VERSION,
  buildRelayDeployText,
  type RelayDeployMode,
} from "../relay/relayDeploy";
import {
  Button,
  Card,
  ErrorNotice,
  Hint,
  MonoText,
  SectionHeader,
  Tag,
  TextField,
} from "../ui";

const MODES: Array<{ value: RelayDeployMode; key: string; testID: string }> = [
  { value: "compose", key: "relay.deploy.mode.compose", testID: "net-config-deploy-mode-compose" },
  { value: "docker", key: "relay.deploy.mode.docker", testID: "net-config-deploy-mode-docker" },
  { value: "systemd", key: "relay.deploy.mode.systemd", testID: "net-config-deploy-mode-systemd" },
];

export function DeploySection(props: {
  t: (key: string, params?: Record<string, unknown>) => string;
}) {
  const t = props.t;
  const advertise = signal("");
  const portText = signal(String(RELAY_DEFAULT_PORT));
  const version = signal(RELAY_DEFAULT_VERSION);
  const mode = signal<RelayDeployMode>("compose");
  const copyState = signal<"idle" | "ok" | "failed">("idle");
  const downloadFailed = signal(false);

  const deployResult = computed(() => {
    const host = advertise().trim();
    if (!host) return null;
    const rawPort = portText().trim();
    const port = rawPort === "" ? 0 : Number(rawPort);
    return buildRelayDeployText(mode(), {
      advertise: advertise(),
      port: Number.isFinite(port) ? port : 0,
      version: version(),
    });
  });
  const deployText = computed(() => {
    const result = deployResult();
    return result?.ok ? result.text : "";
  });
  const deployError = computed(() => {
    const result = deployResult();
    return result && !result.ok ? result.errorKey : null;
  });

  async function copyDeploy(): Promise<void> {
    const text = deployText();
    if (!text) return;
    copyState.set("idle");
    try {
      // 宿主原生剪贴板（NSH Clipboard）：平台说写入了或已请求都算成功，拒绝则显性失败。
      const outcome = await Clipboard.writeText(text);
      copyState.set(outcome === "failed" ? "failed" : "ok");
    } catch {
      copyState.set("failed");
    }
  }

  function downloadCompose(): void {
    // 宿主闭合白名单没有保存文件能力：明确报失败，不显示下载成功的假象。
    downloadFailed.set(true);
  }

  return (
    <Card testID="net-config-deploy">
      <SectionHeader title={t("relay.deploy.title")} />

      <View class="flex-row flex-wrap gap-3">
        <TextField
          class="min-w-48 flex-1"
          label={t("relay.deploy.advertise")}
          placeholder={t("relay.deploy.advertisePlaceholder")}
          value={advertise()}
          onChange={(value) => {
            advertise.set(value);
            copyState.set("idle");
            downloadFailed.set(false);
          }}
          testID="net-config-deploy-advertise"
        />
        <TextField
          class="w-28"
          label={t("relay.deploy.port")}
          value={portText()}
          onChange={(value) => {
            portText.set(value);
            copyState.set("idle");
          }}
          testID="net-config-deploy-port"
        />
        <TextField
          class="w-32"
          label={t("relay.deploy.version")}
          value={version()}
          onChange={(value) => {
            version.set(value);
            copyState.set("idle");
          }}
          testID="net-config-deploy-version"
        />
      </View>

      <View class="flex-row flex-wrap gap-2">
        <Each of={MODES} key={(item) => item.value}>
          {(item) => (
            <Button
              size="sm"
              variant={mode() === item().value ? "primary" : "secondary"}
              selected={mode() === item().value}
              testID={item().testID}
              onPress={() => {
                mode.set(item().value);
                copyState.set("idle");
                downloadFailed.set(false);
              }}
            >
              {t(item().key)}
            </Button>
          )}
        </Each>
      </View>

      <If when={!!deployError()}>
        <ErrorNotice
          testID="net-config-deploy-error"
          message={t(deployError() ?? "")}
        />
      </If>
      <If when={!deployError() && !deployText()}>
        <Hint testID="net-config-deploy-empty">{t("relay.deploy.emptyHint")}</Hint>
      </If>

      <If when={!!deployText()}>
        <View class="gap-2">
          <View class="rounded-(--radius) border border-border bg-background p-3">
            <MonoText testID="net-config-deploy-output">
              {deployText()}
            </MonoText>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" testID="net-config-deploy-copy" onPress={() => void copyDeploy()}>
              {t("relay.deploy.copy")}
            </Button>
            <If when={mode() === "compose"}>
              <Button size="sm" testID="net-config-deploy-download" onPress={downloadCompose}>
                {t("relay.deploy.download")}
              </Button>
            </If>
            <If when={copyState() === "ok"}>
              <Tag tone="ok" testID="net-config-deploy-copied">
                {t("relay.deploy.copied")}
              </Tag>
            </If>
            <If when={copyState() === "failed"}>
              <Text class="text-xs text-danger-ink" testID="net-config-deploy-copy-failed">
                {t("relay.deploy.copyFailed")}
              </Text>
            </If>
            <If when={downloadFailed()}>
              <Text class="text-xs text-danger-ink" testID="net-config-deploy-download-failed">
                {t("relay.deploy.downloadFailed")}
              </Text>
            </If>
          </View>
        </View>
      </If>
    </Card>
  );
}
