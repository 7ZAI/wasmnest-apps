/**
 * 移动端连接页：配对认证 + 隧道状态 + 记住的对端设备。
 *
 * 移动端只提供消费面命令（`bedcode.*`），与桌面「生成配对码 / 二维码」的方向
 * 相反：移动端输入桌面展示的配对码、扫桌面二维码，或走生物识别认证。相机能力
 * 未接入时扫码入口显性标注不可用，但保留二维码 token 文本输入路径。
 */
import { cleanup, signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, BottomSheet, Card, EmptyState, Notice, SectionHeader, Switch, TextField } from "../ui";

interface PeerTarget {
  nodeId?: string;
  deviceName?: string;
  port?: number;
  lastMode?: string | null;
  lastReason?: string | null;
}

interface TunnelStatus {
  started?: boolean;
  allowWan?: boolean;
  relayState?: string | null;
  relayAddr?: string | null;
  relayDetail?: string | null;
  mode?: string | null;
  reason?: string | null;
  targets?: PeerTarget[];
}

const MODE_KEYS: Record<string, string> = {
  pairing: "hub.tunnelModePairing",
  "lan-probing": "hub.tunnelModeLanProbing",
  "lan-active": "hub.tunnelModeLanActive",
  "lan-unreachable": "hub.tunnelModeLanUnreachable",
  "wan-connecting": "hub.tunnelModeWanConnecting",
  "wan-active": "hub.tunnelModeWanActive",
  "wan-unavailable": "hub.tunnelModeWanUnavailable",
  offline: "hub.tunnelModeOffline",
};

export function MobileConnectionPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const commands = store.commands;
  const tunnel = signal<TunnelStatus | null>(null);
  const peerTargets = signal<PeerTarget[]>([]);
  const busy = signal(false);
  const error = signal<string | null>(null);
  const notice = signal<string | null>(null);
  const pairingCode = signal("");
  const qrToken = signal("");
  const historyOpen = signal(false);

  const refreshTunnel = async (): Promise<void> => {
    try {
      const status = await commands.invoke<TunnelStatus>("bedcode.tunnel-status", {});
      tunnel.set(status ?? null);
      const targets = status?.targets;
      peerTargets.set(Array.isArray(targets) ? targets : []);
    } catch (e) {
      // 隧道面不可得（未配对 / 宿主未启用）时保留下一次重试入口，不伪造在线。
      console.warn("[BedCode] tunnel status unavailable", e);
      tunnel.set(null);
    }
  };

  queueMicrotask(() => void refreshTunnel());
  const off = commands.on("bedcode-tunnel-event", () => void refreshTunnel());
  cleanup(() => off());

  async function run(action: () => Promise<boolean>, successKey: string): Promise<void> {
    if (busy()) return;
    busy.set(true);
    error.set(null);
    notice.set(null);
    try {
      const ok = await action();
      if (ok) {
        notice.set(store.t(successKey));
        await refreshTunnel();
      } else {
        error.set(store.t("hub.pairingFailed"));
      }
    } catch (e) {
      console.error("[BedCode] mobile connection action failed", e);
      error.set(store.t("hub.pairingFailed"));
    } finally {
      busy.set(false);
    }
  }

  async function requestPairing(): Promise<void> {
    await run(async () => {
      await commands.invoke("bedcode.request-pairing", {});
      return true;
    }, "hub.pairingRequested");
  }

  async function verifyCode(): Promise<void> {
    const code = pairingCode().trim();
    if (!code) {
      error.set(store.t("hub.pairingCodeRequired"));
      return;
    }
    await run(async () => {
      const result = await commands.invoke<{ accepted?: boolean }>("bedcode.verify-pairing-code", {
        code,
      });
      return result?.accepted === true;
    }, "hub.pairingAccepted");
  }

  async function verifyQrToken(): Promise<void> {
    const token = qrToken().trim();
    if (!token) {
      error.set(store.t("hub.qrTokenRequired"));
      return;
    }
    await run(async () => {
      const result = await commands.invoke<{ accepted?: boolean }>("bedcode.authenticate-with-qr", {
        token,
      });
      return result?.accepted === true;
    }, "hub.pairingAccepted");
  }

  async function biometricAuth(): Promise<void> {
    await run(async () => {
      const result = await commands.invoke<{ accepted?: boolean }>(
        "bedcode.authenticate-with-biometric",
        {},
      );
      return result?.accepted === true;
    }, "hub.pairingAccepted");
  }

  async function toggleAllowWan(value: boolean): Promise<void> {
    try {
      await commands.invoke("bedcode.set-allow-wan", { allowWan: value });
      await refreshTunnel();
    } catch (e) {
      console.error("[BedCode] set allowWan failed", e);
      error.set(store.t("hub.tunnelErrorUnavailable"));
    }
  }

  async function forgetPeer(nodeId: string): Promise<void> {
    try {
      await commands.invoke("bedcode.forget-peer", { nodeId });
      await refreshTunnel();
      notice.set(store.t("hub.peerForgotten"));
    } catch (e) {
      console.error("[BedCode] forget peer failed", e);
      error.set(store.t("hub.pairingFailed"));
    }
  }

  const modeKey = () => MODE_KEYS[tunnel()?.mode ?? ""] ?? "hub.tunnelModeUnknown";

  return (
    <Scroll class="flex-1">
      <View testID="mobile-connection" class="w-full gap-4 p-4">
        <View class="gap-0.5">
          <Text role="header" class="text-lg font-semibold text-foreground">
            {store.t("hub.title")}
          </Text>
          <Text class="text-xs text-muted-foreground" testID="mobile-connection-status">
            {tunnel()?.started ? store.t("hub.status.connected") : store.t("hub.status.disconnected")}
          </Text>
        </View>

        <If when={error() !== null}>
          <Notice tone="danger" testID="mobile-connection-error">
            {error() ?? ""}
          </Notice>
        </If>
        <If when={notice() !== null}>
          <Notice tone="success" testID="mobile-connection-notice">
            {notice() ?? ""}
          </Notice>
        </If>

        <Card testID="mobile-pairing-card">
          <SectionHeader title={store.t("hub.pairingTitle")} hint={store.t("hub.pairingHint")} />
          <TextField
            label={store.t("hub.manualAddress")}
            value=""
            onChange={() => {}}
            disabled={true}
            hint={store.t("hub.manualAddressHint")}
            testID="mobile-pairing-address"
          />
          <View class="flex-row flex-wrap items-end gap-2">
            <TextField
              label={store.t("hub.pairingCode")}
              value={pairingCode()}
              onChange={(value) => pairingCode.set(value)}
              testID="mobile-pairing-code-input"
              class="min-w-40 flex-1"
            />
            <Button
              size="sm"
              variant="primary"
              testID="mobile-pairing-code-verify"
              busy={busy()}
              onPress={() => void verifyCode()}
            >
              {store.t("hub.verify")}
            </Button>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              testID="mobile-pairing-request"
              busy={busy()}
              onPress={() => void requestPairing()}
            >
              {store.t("hub.requestPairing")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              testID="mobile-biometric-auth"
              busy={busy()}
              onPress={() => void biometricAuth()}
            >
              {store.t("hub.biometricAuth")}
            </Button>
          </View>
          <Text class="text-xs text-muted-foreground" testID="mobile-biometric-hint">
            {store.t("hub.biometricHint")}
          </Text>
        </Card>

        <Card testID="mobile-qr-card">
          <SectionHeader title={store.t("hub.qrConnect")} hint={store.t("hub.scanUnavailable")} />
          <Notice tone="warning" testID="mobile-scan-unavailable">
            {store.t("hub.scanUnavailable")}
          </Notice>
          <TextField
            label={store.t("hub.qrToken")}
            value={qrToken()}
            onChange={(value) => qrToken.set(value)}
            testID="mobile-qr-token-input"
          />
          <View class="flex-row justify-end">
            <Button
              size="sm"
              variant="primary"
              testID="mobile-qr-verify"
              busy={busy()}
              onPress={() => void verifyQrToken()}
            >
              {store.t("hub.verify")}
            </Button>
          </View>
        </Card>

        <Card testID="mobile-tunnel-card">
          <SectionHeader title={store.t("hub.tunnelStatusTitle")} />
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm font-medium text-foreground" testID="mobile-tunnel-mode">
              {store.t(modeKey())}
            </Text>
            <Text class="text-xs text-muted-foreground" testID="mobile-tunnel-encryption">
              {store.t("hub.tunnelEncrypted")}
            </Text>
            <If when={tunnel()?.allowWan === false}>
              <Text class="text-xs text-warning-ink" testID="mobile-tunnel-wan-off">
                {store.t("hub.tunnelWanOff")}
              </Text>
            </If>
          </View>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-sm text-foreground">{store.t("hub.tunnelAllowWan")}</Text>
            <Switch
              checked={tunnel()?.allowWan !== false}
              onChange={(value) => void toggleAllowWan(value)}
              testID="mobile-tunnel-allow-wan"
            />
          </View>
          <If when={!!tunnel()?.relayDetail}>
            <Text class="text-xs text-muted-foreground" testID="mobile-tunnel-relay-detail">
              {tunnel()?.relayDetail ?? ""}
            </Text>
          </If>
        </Card>

        <Card testID="mobile-peer-targets">
          <SectionHeader
            title={store.t("hub.relayTargetsTitle")}
            hint={store.t("hub.relayTargetsHint")}
            aside={
              <Button size="sm" variant="ghost" testID="mobile-history-open" onPress={() => historyOpen.set(true)}>
                {store.t("hub.connectionHistory")}
              </Button>
            }
          />
          <If when={peerTargets().length === 0}>
            <EmptyState title={store.t("hub.noPeerTargets")} hint={store.t("hub.noPeerTargetsHint")} />
          </If>
          <View class="gap-2">
            <Each of={peerTargets()} key={(target) => target.nodeId ?? ""}>
              {(target) => (
                <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border px-3 py-2">
                  <View class="min-w-0 flex-1 gap-0.5">
                    <Text class="text-sm text-foreground">
                      {target().deviceName || target().nodeId || ""}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t("hub.relayTargetMeta", {
                        node: target().nodeId ?? "",
                        port: target().port ?? 0,
                      })}
                    </Text>
                  </View>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`mobile-peer-forget-${target().nodeId ?? ""}`}
                    onPress={() => void forgetPeer(target().nodeId ?? "")}
                  >
                    {store.t("hub.forget")}
                  </Button>
                </View>
              )}
            </Each>
          </View>
        </Card>

        <If when={historyOpen()}>
          <BottomSheet
            title={store.t("hub.connectionHistory")}
            onClose={() => historyOpen.set(false)}
            testID="mobile-history-sheet"
          >
            <View class="gap-2">
              <If when={peerTargets().length === 0}>
                <EmptyState title={store.t("hub.connectionHistoryEmpty")} />
              </If>
              <Each of={peerTargets()} key={(target) => target.nodeId ?? ""}>
                {(target) => (
                  <View class="flex-row flex-wrap items-center justify-between gap-2 rounded-(--radius) border border-border px-3 py-2">
                    <View class="min-w-0 flex-1 gap-0.5">
                      <Text class="text-sm text-foreground">
                        {target().deviceName || target().nodeId || ""}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {store.t("hub.relayTargetMeta", {
                          node: target().nodeId ?? "",
                          port: target().port ?? 0,
                        })}
                      </Text>
                    </View>
                    <Button
                      size="sm"
                      variant="ghost"
                      testID={`mobile-history-forget-${target().nodeId ?? ""}`}
                      onPress={() => void forgetPeer(target().nodeId ?? "")}
                    >
                      {store.t("hub.forget")}
                    </Button>
                  </View>
                )}
              </Each>
            </View>
          </BottomSheet>
        </If>

        <If when={busy()}>
          <View testID="mobile-loading" class="absolute inset-0 items-center justify-center bg-foreground/30">
            <View class="rounded-(--radius) border border-border bg-card px-4 py-3">
              <Text class="text-sm text-foreground">{store.t("hub.processing")}</Text>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}