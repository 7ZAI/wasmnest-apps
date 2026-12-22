import { Clipboard, computed, signal, Scroll, View } from "nsh";
import {
  RELAY_DEFAULT_PORT,
  RELAY_DEFAULT_VERSION,
  buildRelayDeployText,
  type RelayDeployMode,
} from "../relay/relayDeploy";
import type { NetConfigStore } from "../store";
import {
  Button,
  Card,
  Disclosure,
  ErrorNotice,
  Hint,
  MonoText,
  StatusText,
  TextField,
} from "../ui";

const MODES: Array<{ value: RelayDeployMode; key: string; testID: string }> = [
  { value: "compose", key: "relay.deploy.mode.compose", testID: "net-config-deploy-mode-compose" },
  { value: "docker", key: "relay.deploy.mode.docker", testID: "net-config-deploy-mode-docker" },
  { value: "systemd", key: "relay.deploy.mode.systemd", testID: "net-config-deploy-mode-systemd" },
];

type DownloadState = "idle" | "saved" | "cancelled" | "failed";

export function DeploySection(props: { store: NetConfigStore; narrow: () => boolean }) {
  const store = props.store;
  const t = store.t;
  const advertise = signal("");
  const portText = signal(String(RELAY_DEFAULT_PORT));
  const version = signal(RELAY_DEFAULT_VERSION);
  const mode = signal<RelayDeployMode>("compose");
  const copyState = signal<"idle" | "ok" | "failed">("idle");
  const downloadState = signal<DownloadState>("idle");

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

  async function downloadCompose(): Promise<void> {
    const text = deployText();
    if (!text) return;
    downloadState.set("idle");
    try {
      // 宿主原生保存对话框（host.save_file）：成功 / 取消 / 失败三态都显性呈现。
      const result = await store.bridge.saveFile({
        content: text,
        title: t("relay.deploy.download"),
        defaultName: "docker-compose.yml",
        filters: ["*.yml"],
      });
      downloadState.set(result.saved ? "saved" : "cancelled");
    } catch {
      downloadState.set("failed");
    }
  }

  return (
    <Card testID="net-config-deploy">
      <Disclosure title={t("relay.deploy.title")} testID="net-config-deploy-toggle">
        <View
          style={{
            display: "grid",
            gridTemplateColumns: props.narrow() ? "minmax(0, 1fr)" : "minmax(0, 1fr) 8rem 7rem",
            gap: 12,
          }}
        >
          <TextField
            class="min-w-0"
            label={t("relay.deploy.advertise")}
            placeholder={t("relay.deploy.advertisePlaceholder")}
            value={advertise()}
            onChange={(value) => {
              advertise.set(value);
              copyState.set("idle");
              downloadState.set("idle");
            }}
            testID="net-config-deploy-advertise"
          />
          <TextField
            class="min-w-0"
            label={t("relay.deploy.port")}
            value={portText()}
            onChange={(value) => {
              portText.set(value);
              copyState.set("idle");
            }}
            testID="net-config-deploy-port"
          />
          <TextField
            class="min-w-0"
            label={t("relay.deploy.version")}
            value={version()}
            onChange={(value) => {
              version.set(value);
              copyState.set("idle");
            }}
            testID="net-config-deploy-version"
          />
        </View>

        <View
          role="group"
          accessibilityLabel={t("relay.deploy.title")}
          class="flex-row items-center gap-0.5 self-start rounded-[8px] border border-(--border-strong) p-0.5"
        >
          <Each of={MODES} key={(item) => item.value}>
            {(item) => (
              <Button
                size="sm"
                variant="ghost"
                selected={mode() === item().value}
                testID={item().testID}
                onPress={() => {
                  mode.set(item().value);
                  copyState.set("idle");
                  downloadState.set("idle");
                }}
                class={`min-h-6 rounded-[6px] px-2.5 py-1 ${
                  mode() === item().value
                    ? "bg-(--primary-light) text-primary hover:bg-(--primary-light)"
                    : "text-(--text-secondary)"
                }`}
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
          <View class="gap-3">
            <Scroll class="max-h-80 rounded-[8px] border border-(--bg-hover) bg-card p-3">
              <MonoText testID="net-config-deploy-output">{deployText()}</MonoText>
            </Scroll>
            <View class="flex-row flex-wrap items-center gap-2.5">
              <Button size="sm" testID="net-config-deploy-copy" onPress={() => void copyDeploy()}>
                {t("relay.deploy.copy")}
              </Button>
              <If when={mode() === "compose"}>
                <Button
                  size="sm"
                  testID="net-config-deploy-download"
                  onPress={() => void downloadCompose()}
                >
                  {t("relay.deploy.download")}
                </Button>
              </If>
              <If when={copyState() === "ok"}>
                <StatusText testID="net-config-deploy-copied">
                  {t("relay.deploy.copied")}
                </StatusText>
              </If>
              <If when={copyState() === "failed"}>
                <StatusText tone="danger" testID="net-config-deploy-copy-failed">
                  {t("relay.deploy.copyFailed")}
                </StatusText>
              </If>
              <If when={downloadState() === "saved"}>
                <StatusText testID="net-config-deploy-downloaded">
                  {t("relay.deploy.downloaded")}
                </StatusText>
              </If>
              <If when={downloadState() === "cancelled"}>
                <Hint testID="net-config-deploy-download-cancelled">
                  {t("relay.deploy.downloadCancelled")}
                </Hint>
              </If>
              <If when={downloadState() === "failed"}>
                <StatusText tone="danger" testID="net-config-deploy-download-failed">
                  {t("relay.deploy.downloadFailed")}
                </StatusText>
              </If>
            </View>
          </View>
        </If>
      </Disclosure>
    </Card>
  );
}
