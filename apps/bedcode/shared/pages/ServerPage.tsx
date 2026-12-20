/**
 * 服务器诊断页（切片 1 基础面）
 *
 * NSH 宿主没有旧 Tauri 的 `get_server_status` / `get_server_network_config` 命令；
 * 本页以插件命令 `session.network.info` 展示可用的网络事实（端口 / 本地地址 /
 * 原始投影），并对旧「高级网络配置」显性说明当前宿主不可用（fail-visible），
 * 不伪造默认值。
 */
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, Card, Notice, SectionHeader } from "../ui";

function statusLabel(store: BedcodeStore): string {
  const status = store.serverStatus();
  if (status === "running") return store.t("server.status.running");
  if (status === "starting") return store.t("server.status.starting");
  return store.t("server.status.stopped");
}

export function ServerPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const infoText = () => {
    const info = store.serverInfo();
    if (!info) return "";
    try {
      return JSON.stringify(info, null, 2);
    } catch {
      return "";
    }
  };
  return (
    <Scroll class="flex-1">
      <View testID="bedcode-server" class="w-full gap-4 p-5">
        <View class="flex-row items-center justify-between gap-2">
          <Text role="header" class="text-lg font-semibold text-foreground">
            {store.t("server.title")}
          </Text>
          <View class="flex-row items-center gap-2">
            <Button
              size="sm"
              testID="server-refresh"
              onPress={() => void store.refreshServerStatus()}
            >
              {store.t("session.button.refresh")}
            </Button>
            <Button size="sm" onPress={() => store.navigate("/settings")}>
              {store.t("settings.title")}
            </Button>
          </View>
        </View>

        <If when={store.serverStatusError() !== ""}>
          <Notice tone="warning" testID="server-status-error">
            {store.serverStatusError()}
          </Notice>
        </If>

        <Card testID="server-section-status">
          <SectionHeader title={store.t("server.sectionStatus")} />
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-sm text-muted-foreground">{store.t("server.status.running")}</Text>
            <Text class="text-sm text-foreground" testID="server-status-value">
              {statusLabel(store)}
            </Text>
          </View>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-sm text-muted-foreground">{store.t("server.port")}</Text>
            <Text class="text-sm text-foreground" testID="server-port-value">
              {store.serverPort() > 0 ? String(store.serverPort()) : "—"}
            </Text>
          </View>
          <View class="gap-1">
            <Text class="text-sm text-muted-foreground">{store.t("server.localIp")}</Text>
            <If when={store.serverIps().length === 0}>
              <Text class="text-sm text-muted-foreground">—</Text>
            </If>
            <Each of={store.serverIps()} key={(ip) => ip}>
              {(ip) => (
                <Text class="text-sm text-foreground" testID="server-local-ip">
                  {ip()}
                </Text>
              )}
            </Each>
          </View>
        </Card>

        <Card testID="server-section-network">
          <SectionHeader title={store.t("server.sectionNetwork")} hint={store.t("server.surfaceHint")} />
          <Notice tone="warning" testID="server-legacy-config-unavailable">
            {store.t("server.legacyConfigUnavailable")}
          </Notice>
          <If when={infoText() !== ""}>
            <Scroll style={{ maxHeight: 260 }}>
              <Text class="text-xs font-mono text-muted-foreground" testID="server-network-info">
                {infoText()}
              </Text>
            </Scroll>
          </If>
        </Card>
      </View>
    </Scroll>
  );
}