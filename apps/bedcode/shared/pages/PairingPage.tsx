/**
 * 设备配对页（切片 2）
 *
 * 网络信息 / 配对码 / 已配对设备三块；二维码与扫码按切片安排：桌面二维码由
 * 纯 TS 矩阵 + Canvas 在后续切片接入，本页对缺失能力显性说明，不伪造。
 */
import { Canvas, cleanup, Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { createQrMatrix, planQrCanvas, type QrMatrix } from "../qr";
import { buildPairUri, buildQrPayload, type PairingPeerInfo } from "../pairing/payload";
import type { PairedDeviceInfo } from "../pairing/types";
import { Button, Card, ConfirmDialog, Notice, SectionHeader, SelectField } from "../ui";

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

function DeviceRow(props: {
  store: BedcodeStore;
  pairing: BedcodeStore["pairing"];
  device: PairedDeviceInfo;
  online: boolean;
  onHistory: (device: PairedDeviceInfo) => void;
  onRemove: (device: PairedDeviceInfo) => void;
}) {
  const { store, device } = props;
  return (
    <View class="gap-1 rounded-(--radius) border border-border bg-card p-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="min-w-0 flex-1 gap-0.5">
          <View class="flex-row items-center gap-2">
            <View class={`h-2 w-2 rounded-full ${props.online ? "bg-success" : "bg-muted-foreground"}`} />
            <Text class="text-sm font-medium text-foreground" testID="pairing-device-name">
              {device.deviceName || store.t("pairing.status.unknown")}
            </Text>
            <Text class="text-xs text-muted-foreground" testID="pairing-device-fingerprint">
              {device.deviceFingerprint.slice(0, 16)}
            </Text>
          </View>
          <Text class="text-xs text-muted-foreground">
            {store.t("pairing.device.pairedAt", { date: formatDate(device.pairedAt) })}
          </Text>
          <If when={!!device.lastSeen}>
            <Text class="text-xs text-muted-foreground">
              {store.t("pairing.device.lastSeen", { date: formatDate(device.lastSeen) })}
            </Text>
          </If>
          <Text class="text-xs text-muted-foreground">
            {store.t("pairing.device.connectCount", { count: device.connectCount })}
          </Text>
        </View>
        <View class="flex-row items-center gap-1.5">
          <Button
            size="sm"
            testID={`pairing-device-history-${device.id}`}
            onPress={() => props.onHistory(device)}
          >
            {store.t("pairing.device.historyView")}
          </Button>
          <Button
            size="sm"
            variant="danger"
            testID={`pairing-device-remove-${device.id}`}
            onPress={() => props.onRemove(device)}
          >
            {store.t("pairing.button.remove")}
          </Button>
        </View>
      </View>
    </View>
  );
}

interface QrConnectionInfo {
  host: string;
  port: number;
  token: string;
  remainingSecs: number;
  peer?: PairingPeerInfo | null;
  peerError?: string | null;
  relayError?: string | null;
  wanDisabledByPolicy?: boolean;
}

function QrConnectionCard(props: { store: BedcodeStore; pairing: BedcodeStore["pairing"] }) {
  const store = props.store;
  const commands = store.commands;
  const bridge = store.bridge;
  const mode = signal<"lan" | "wan">("lan");
  const info = signal<QrConnectionInfo | null>(null);
  const remaining = signal(0);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const matrix = signal<QrMatrix | null>(null);
  const pairUri = signal("");
  let timer: number | null = null;

  function stopTimer(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function applyInfo(next: QrConnectionInfo): void {
    stopTimer();
    const data = mode() === "wan" ? next : { ...next, peer: null };
    let payload = "";
    try {
      payload = buildQrPayload({
        host: data.host,
        port: data.port,
        token: data.token,
        peer: data.peer ?? null,
      });
      pairUri.set(buildPairUri({ host: data.host, port: data.port, token: data.token, peer: data.peer ?? null }));
    } catch (e) {
      console.error("[BedCode] qr payload build failed", e);
      error.set(store.t("pairing.qr.errorPeerIncomplete"));
      info.set(null);
      matrix.set(null);
      return;
    }
    info.set(next);
    remaining.set(Math.max(0, Math.floor(next.remainingSecs)));
    matrix.set(createQrMatrix(payload));
    timer = setInterval(() => {
      const left = Math.max(0, remaining() - 1);
      remaining.set(left);
      if (left === 0) {
        stopTimer();
        info.set(null);
        matrix.set(null);
      }
    }, 1000) as unknown as number;
  }

  async function generate(): Promise<void> {
    if (loading()) return;
    loading.set(true);
    error.set(null);
    try {
      const next = await commands.invoke<QrConnectionInfo | null>("session.qr.generate", {
        host: props.pairing.selectedHost() || undefined,
      });
      if (!next?.token) throw new Error("session.qr.generate returned no token");
      applyInfo(next);
    } catch (e) {
      console.error("[BedCode] session.qr.generate failed", e);
      error.set(store.t("pairing.qr.generateFailed"));
    } finally {
      loading.set(false);
    }
  }

  async function clear(): Promise<void> {
    stopTimer();
    info.set(null);
    matrix.set(null);
    pairUri.set("");
    try {
      await commands.invoke("session.qr.clear", {});
    } catch (e) {
      console.error("[BedCode] session.qr.clear failed", e);
    }
  }

  async function copyLink(): Promise<void> {
    try {
      await bridge.clipboardWrite(pairUri());
      store.showToast(store.t("pairing.qr.copyLinkDone"), "success");
    } catch (e) {
      console.error("[BedCode] copy pairing link failed", e);
      store.showToast(store.t("pairing.qr.copyLinkFailed"), "error");
    }
  }

  queueMicrotask(async () => {
    if (!commands.supports("session.qr.info")) return;
    try {
      const restored = await commands.invoke<QrConnectionInfo | null>("session.qr.info", {
        host: props.pairing.selectedHost() || undefined,
      });
      if (restored?.token) applyInfo(restored);
    } catch (e) {
      console.warn("[BedCode] session.qr.info failed", e);
    }
  });
  cleanup(() => stopTimer());

  return (
    <Card testID="pairing-qr">
      <SectionHeader title={store.t("pairing.qr.title")} hint={store.t("pairing.qr.hint")} />
      <View class="flex-row gap-1">
        <Button
          size="sm"
          variant={mode() === "lan" ? "primary" : "secondary"}
          selected={mode() === "lan"}
          testID="pairing-qr-tab-lan"
          onPress={() => {
            mode.set("lan");
            info.set(null);
            matrix.set(null);
          }}
        >
          {store.t("pairing.qr.tabLan")}
        </Button>
        <Button
          size="sm"
          variant={mode() === "wan" ? "primary" : "secondary"}
          selected={mode() === "wan"}
          testID="pairing-qr-tab-wan"
          onPress={() => {
            mode.set("wan");
            info.set(null);
            matrix.set(null);
          }}
        >
          {store.t("pairing.qr.tabWan")}
        </Button>
      </View>
      <If when={!commands.supports("session.qr.generate")}>
        <Notice testID="pairing-qr-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={commands.supports("session.qr.generate")}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            testID="pairing-qr-generate"
            busy={loading()}
            onPress={() => void generate()}
          >
            {mode() === "wan" ? store.t("pairing.qr.generateWan") : store.t("pairing.qr.generate")}
          </Button>
          <If when={info() !== null}>
            <Button size="sm" variant="ghost" testID="pairing-qr-clear" onPress={() => void clear()}>
              {store.t("pairing.button.cancel")}
            </Button>
            <Text class="text-sm text-muted-foreground" testID="pairing-qr-countdown">
              {remaining()} {store.t("pairing.time.seconds")}
            </Text>
          </If>
        </View>

        <If when={error() !== null}>
          <Notice tone="danger" testID="pairing-qr-error">{error() ?? ""}</Notice>
        </If>
        <If when={!!info()?.peerError}>
          <Notice tone="warning" testID="pairing-qr-peer-error">{info()?.peerError ?? ""}</Notice>
        </If>
        <If when={!!info()?.relayError}>
          <Notice tone="warning" testID="pairing-qr-relay-error">
            {store.t("pairing.qr.relayDegraded", { message: info()?.relayError ?? "" })}
          </Notice>
        </If>
        <If when={info()?.wanDisabledByPolicy === true}>
          <Notice tone="info" testID="pairing-qr-wan-disabled">{store.t("pairing.qr.wanDisabled")}</Notice>
        </If>

        <If when={matrix() !== null}>
          <View class="items-center gap-2" testID="pairing-qr-canvas-wrap">
            <Canvas
              testID="pairing-qr-canvas"
              class="rounded bg-white p-1"
              style={{ width: planQrCanvas(matrix()!.size, 1).cssSize }}
              draw={(cx, size) => {
                const current = matrix();
                if (!current) return;
                const plan = planQrCanvas(current.size, 1);
                const cell = size.width / plan.totalModules;
                cx.fillStyle = "#ffffff";
                cx.fillRect(0, 0, size.width, size.height);
                cx.fillStyle = "#000000";
                for (let y = 0; y < current.size; y += 1) {
                  for (let x = 0; x < current.size; x += 1) {
                    if (current.data[y * current.size + x]) {
                      cx.fillRect(
                        (x + 2) * cell,
                        (y + 2) * cell,
                        Math.ceil(cell),
                        Math.ceil(cell),
                      );
                    }
                  }
                }
              }}
            />
            <Text class="text-xs text-muted-foreground" testID="pairing-qr-uri">
              {pairUri()}
            </Text>
            <Button size="sm" variant="secondary" testID="pairing-qr-copy" onPress={() => void copyLink()}>
              {store.t("pairing.qr.copyLink")}
            </Button>
          </View>
        </If>
        <If when={matrix() === null && info() === null}>
          <Text class="text-sm text-muted-foreground">{store.t("pairing.qr.placeholder")}</Text>
        </If>
      </If>
    </Card>
  );
}

function TunnelStatusCard(props: { store: BedcodeStore }) {
  const store = props.store;
  const status = signal<Record<string, unknown> | null>(null);
  queueMicrotask(async () => {
    if (!store.commands.supports("session.tunnel.status")) return;
    try {
      status.set(await store.commands.invoke<Record<string, unknown>>("session.tunnel.status", {}));
    } catch (e) {
      console.warn("[BedCode] session.tunnel.status failed", e);
    }
  });
  const mode = () => String(status()?.mode ?? status()?.state ?? "");
  return (
    <Card testID="pairing-tunnel">
      <SectionHeader title={store.t("pairing.tunnel.title")} />
      <If when={!store.commands.supports("session.tunnel.status")}>
        <Notice testID="pairing-tunnel-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={store.commands.supports("session.tunnel.status")}>
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="text-sm text-foreground" testID="pairing-tunnel-mode">
            {mode()
              ? store.t(
                  mode().includes("wan") || mode().includes("relay")
                    ? "pairing.tunnel.relay"
                    : "pairing.tunnel.direct",
                )
              : store.t("pairing.tunnel.unavailable")}
          </Text>
          <Text class="text-xs text-muted-foreground">{store.t("pairing.tunnel.encryption")}</Text>
        </View>
        <Text class="text-xs text-muted-foreground">{store.t("pairing.tunnel.encryptionHint")}</Text>
      </If>
    </Card>
  );
}

export function PairingPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const pairing = store.pairing;
  const removeTarget = signal<PairedDeviceInfo | null>(null);

  void pairing.refreshAll();

  const ipOptions = () =>
    pairing.network().addresses.map((ip) => ({ value: ip, label: ip }));

  const openHistory = (device: PairedDeviceInfo) => {
    void pairing.loadHistory(device.id).then(() => store.navigate("/history"));
  };

  const confirmRemove = () => {
    const target = removeTarget();
    if (!target) return;
    void pairing.removeDevice(target.id).then(() => {
      removeTarget.set(null);
      store.showToast(store.t("pairing.device.removed"), "success");
    });
  };

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-pairing" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-3">
            <Text role="header" class="text-lg font-semibold text-foreground">
              {store.t("pairing.sidebar.title")}
            </Text>
            <Text class="text-sm text-muted-foreground">
              {pairing.selectedHost() || store.t("pairing.network.notSelected")}:
              {pairing.network().port || "—"}
            </Text>
          </View>
          <View class="flex-row items-center gap-2">
            <Button size="sm" testID="pairing-refresh" onPress={() => void pairing.refreshAll()}>
              {store.t("pairing.button.refresh")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="pairing-generate-code"
              busy={pairing.generating()}
              onPress={() => void pairing.generateCode()}
            >
              {store.t("pairing.code.generate")}
            </Button>
          </View>
        </View>

        <If when={pairing.error() !== ""}>
          <Notice tone="warning" testID="pairing-error">
            {pairing.error()}
          </Notice>
        </If>

        <Card testID="pairing-network">
          <SectionHeader title={store.t("pairing.network.title")} />
          <View class="flex-row flex-wrap items-center gap-3">
            <If when={pairing.network().addresses.length > 0}>
              <SelectField
                label={store.t("pairing.network.ipv4Address")}
                value={pairing.selectedHost()}
                options={ipOptions()}
                onChange={(value) => void pairing.selectHost(value)}
                size="sm"
                testID="pairing-host-select"
                class="w-64"
              />
            </If>
            <If when={pairing.network().addresses.length === 0}>
              <Text class="text-sm text-muted-foreground" testID="pairing-no-ipv4">
                {store.t("pairing.network.noIpv4")}
              </Text>
            </If>
            <Text class="text-sm text-muted-foreground">
              {store.t("pairing.network.websocketPort")}：{pairing.network().port || "—"}
            </Text>
          </View>
        </Card>

        <Card testID="pairing-code">
          <SectionHeader
            title={store.t("pairing.code.title")}
            hint={store.t("pairing.code.hint")}
          />
          <If when={pairing.pairingCode() === null}>
            <Text class="text-sm text-muted-foreground">
              {store.t("pairing.code.placeholder")}
            </Text>
            <View class="flex-row justify-end">
              <Button
                size="sm"
                variant="primary"
                testID="pairing-generate-code-card"
                busy={pairing.generating()}
                onPress={() => void pairing.generateCode()}
              >
                {store.t("pairing.code.generate")}
              </Button>
            </View>
          </If>
          <If when={pairing.pairingCode() !== null}>
            <View class="flex-row flex-wrap items-center justify-between gap-2">
              <Text class="text-3xl font-semibold tracking-widest text-foreground" testID="pairing-code-value">
                {pairing.pairingCode()?.code ?? ""}
              </Text>
              <Text class="text-sm text-muted-foreground" testID="pairing-code-countdown">
                {pairing.remainingSeconds()} {store.t("pairing.time.seconds")}
              </Text>
              <Button size="sm" testID="pairing-cancel-code" onPress={() => void pairing.cancelCode()}>
                {store.t("pairing.button.cancel")}
              </Button>
            </View>
          </If>
        </Card>

        <QrConnectionCard store={store} pairing={pairing} />
        <TunnelStatusCard store={store} />

        <Card testID="pairing-devices">
          <SectionHeader title={store.t("pairing.tab.devices")} />
          <If when={pairing.devices().length === 0}>
            <Text class="text-sm text-muted-foreground" testID="pairing-empty-devices">
              {store.t("pairing.empty.noData")}
            </Text>
          </If>
          <If when={pairing.groups().online.length > 0}>
            <Text class="text-xs font-semibold text-muted-foreground">
              {store.t("pairing.device.sectionOnline")}（{pairing.groups().online.length}）
            </Text>
            <Each of={pairing.groups().online} key={(device) => device.id}>
              {(device) => (
                <DeviceRow
                  store={store}
                  pairing={pairing}
                  device={device()}
                  online={true}
                  onHistory={openHistory}
                  onRemove={(target) => removeTarget.set(target)}
                />
              )}
            </Each>
          </If>
          <If when={pairing.groups().offline.length > 0}>
            <Text class="text-xs font-semibold text-muted-foreground">
              {store.t("pairing.device.sectionOffline")}（{pairing.groups().offline.length}）
            </Text>
            <Each of={pairing.groups().offline} key={(device) => device.id}>
              {(device) => (
                <DeviceRow
                  store={store}
                  pairing={pairing}
                  device={device()}
                  online={false}
                  onHistory={openHistory}
                  onRemove={(target) => removeTarget.set(target)}
                />
              )}
            </Each>
          </If>
        </Card>
      </View>

      <If when={removeTarget() !== null}>
        <ConfirmDialog
          title={store.t("pairing.device.confirmRemove")}
          body={store.t("pairing.device.confirmRemoveMsg")}
          cancelLabel={store.t("pairing.button.cancel")}
          confirmLabel={store.t("pairing.button.remove")}
          onClose={() => removeTarget.set(null)}
          onConfirm={confirmRemove}
          testID="pairing-remove-confirm"
        />
      </If>
    </Scroll>
  );
}