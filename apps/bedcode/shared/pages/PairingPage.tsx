/**
 * 设备配对 / 设备列表页（对齐 Tauri DeviceCenterView 版式）
 *
 * 页头工具栏（标题 + IP:端口 + 刷新 / 生成）→ 顶层「设备配对 / 设备列表」分段页签。
 * - 设备配对：网络信息条（含隧道 / 加密徽标）+ 配对码卡片（居中大号码 / 倒计时徽标 /
 *   取消 / 生成）+ 二维码卡片（局域网 / 外网内部分页，Canvas 绘制，可取消关闭）+ 隧道状态卡。
 * - 设备列表：在线 / 离线分区行卡（状态点、名称、状态徽标、地址、历史、移除 + 元信息行）。
 *
 * 数据只走插件命令（session.*）；缺失能力显性说明，不伪造。
 */
import { Canvas, cleanup, Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { createQrMatrix, planQrCanvas, type QrMatrix } from "../qr";
import { buildQrPayload, type PairingPeerInfo } from "../pairing/payload";
import type { PairedDeviceInfo } from "../pairing/types";
import { Button, Card, ConfirmDialog, Notice, SectionHeader, SelectField } from "../ui";

type TopTab = "pairing" | "devices";

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

/** 配对码未生成时的单个占位码位 */
function PairingCodeSlot() {
  return (
    <View class="h-12 w-9 items-center justify-center rounded-(--radius) border border-border bg-card">
      <View class="h-1.5 w-3 rounded-full bg-muted-foreground/40" />
    </View>
  );
}

/** 二维码未生成时的占位示意图（角落定位块 + 数据块，纯 View 拼装） */
function QrPlaceholderGraphic() {
  return (
    <View
      class="relative h-20 w-20 rounded-xl border border-border bg-card p-2"
      accessibilityElementsHidden
    >
      <View class="h-5 w-5 items-center justify-center rounded-sm border-2 border-muted-foreground/60">
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/60" />
      </View>
      <View class="absolute right-2 top-2 h-5 w-5 items-center justify-center rounded-sm border-2 border-muted-foreground/60">
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/60" />
      </View>
      <View class="absolute bottom-2 left-2 h-5 w-5 items-center justify-center rounded-sm border-2 border-muted-foreground/60">
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/60" />
      </View>
      <View class="absolute bottom-2 right-2 h-5 w-5 flex-row flex-wrap items-center justify-center gap-1">
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/40" />
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/40" />
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/40" />
        <View class="h-1.5 w-1.5 rounded-sm bg-muted-foreground/40" />
      </View>
    </View>
  );
}

function DeviceRow(props: {
  store: BedcodeStore;
  device: PairedDeviceInfo;
  online: boolean;
  onHistory: (device: PairedDeviceInfo) => void;
  onRemove: (device: PairedDeviceInfo) => void;
}) {
  const store = props.store;
  const device = props.device;
  return (
    <View
      class="gap-2 rounded-(--radius) border border-border bg-card px-4 py-3"
      testID="paired-device-row"
    >
      <View class="flex-row flex-wrap items-center gap-3">
        <View class={`h-2 w-2 shrink-0 rounded-full ${props.online ? "bg-success" : "bg-muted-foreground"}`} />
        <Text class="min-w-0 flex-1 truncate text-sm font-medium text-foreground" testID="pairing-device-name">
          {device.deviceName || store.t("pairing.status.unknown")}
        </Text>
        <View
          class={`rounded-full px-2 py-0.5 ${
            props.online ? "bg-success-light text-success-ink" : "bg-muted text-muted-foreground"
          }`}
        >
          <Text class="text-xs font-medium">
            {store.t(props.online ? "pairing.device.connected" : "pairing.device.offline")}
          </Text>
        </View>
        <Text class="text-xs text-muted-foreground" testID="pairing-device-fingerprint">
          {device.deviceFingerprint.slice(0, 16)}
        </Text>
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
      <View class="flex-row flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Text>{store.t("pairing.device.pairedAt", { date: formatDate(device.pairedAt) })}</Text>
        <If when={!!device.lastSeen}>
          <Text>·</Text>
          <Text>{store.t("pairing.device.lastSeen", { date: formatDate(device.lastSeen) })}</Text>
        </If>
        <Text>·</Text>
        <Text>{store.t("pairing.device.connectCount", { count: device.connectCount })}</Text>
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
  const mode = signal<"lan" | "wan">("lan");
  const info = signal<QrConnectionInfo | null>(null);
  const remaining = signal(0);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const matrix = signal<QrMatrix | null>(null);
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
    try {
      await commands.invoke("session.qr.clear", {});
    } catch (e) {
      console.error("[BedCode] session.qr.clear failed", e);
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
      <View class="flex-row flex-wrap items-center gap-3">
        <SectionHeader title={store.t("pairing.qr.title")} />
        <View class="flex-row items-center gap-1 rounded-(--radius) border border-border bg-muted p-0.5">
          <Button
            size="sm"
            variant={mode() === "lan" ? "primary" : "ghost"}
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
            variant={mode() === "wan" ? "primary" : "ghost"}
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
      </View>

      <If when={!commands.supports("session.qr.generate")}>
        <Notice testID="pairing-qr-unavailable">{store.t("app.mobileFeatureUnavailable")}</Notice>
      </If>
      <If when={commands.supports("session.qr.generate")}>
        <View class="items-center gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={matrix() !== null}>
              <Button size="sm" variant="ghost" testID="pairing-qr-clear" onPress={() => void clear()}>
                {store.t("pairing.button.cancel")}
              </Button>
            </If>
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
              <View class="rounded-full bg-success-light px-2 py-0.5">
                <Text class="text-xs font-medium text-success-ink" testID="pairing-qr-countdown">
                  {remaining()} {store.t("pairing.time.seconds")}
                </Text>
              </View>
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
              <View class="rounded-(--radius) border border-border bg-white p-3">
                <Canvas
                  testID="pairing-qr-canvas"
                  class="rounded"
                  style={{
                    width: planQrCanvas(matrix()?.size ?? 21, 1).cssSize,
                    height: planQrCanvas(matrix()?.size ?? 21, 1).cssSize,
                  }}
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
                          cx.fillRect((x + 2) * cell, (y + 2) * cell, Math.ceil(cell), Math.ceil(cell));
                        }
                      }
                    }
                  }}
                />
              </View>
              <Text class="text-xs text-muted-foreground">{store.t("pairing.qr.hint")}</Text>
              <Text class="text-xs text-muted-foreground">{store.t("pairing.qr.singleUse")}</Text>
            </View>
          </If>
          <If when={matrix() === null}>
            <View
              testID="pairing-qr-placeholder"
              class="w-72 items-center justify-center gap-3 rounded-(--radius) border border-dashed border-border-strong bg-background px-4 py-8"
            >
              <QrPlaceholderGraphic />
              <Text class="text-center text-sm font-medium text-foreground">
                {store.t("pairing.qr.placeholder")}
              </Text>
            </View>
            <Text class="text-xs text-muted-foreground">{store.t("pairing.qr.hint")}</Text>
          </If>
        </View>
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
          <View class="rounded-(--radius) bg-success-light px-1.5 py-0.5">
            <Text class="text-xs font-medium text-success-ink" testID="pairing-tunnel-encryption">
              {store.t("pairing.tunnel.encryption")}
            </Text>
          </View>
        </View>
        <Text class="text-xs text-muted-foreground">{store.t("pairing.tunnel.encryptionHint")}</Text>
      </If>
    </Card>
  );
}

export function PairingPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const pairing = store.pairing;
  const activeTab = signal<TopTab>("pairing");
  const removeTarget = signal<PairedDeviceInfo | null>(null);

  void pairing.refreshAll();

  const ipOptions = () => pairing.network().addresses.map((ip) => ({ value: ip, label: ip }));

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
    <View testID="bedcode-pairing" class="min-h-0 flex-1 flex-col overflow-hidden">
      <View class="shrink-0 gap-3 border-b border-border bg-card px-6 py-3">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row items-center gap-3">
            <Text role="header" class="text-base font-semibold text-foreground">
              {store.t("pairing.sidebar.title")}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {pairing.selectedHost() || store.t("pairing.network.notSelected")}:{pairing.network().port || "—"}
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
        <View class="flex-row items-center gap-1 rounded-(--radius) bg-muted p-1" role="tablist">
          <Button
            size="sm"
            variant={activeTab() === "pairing" ? "primary" : "ghost"}
            selected={activeTab() === "pairing"}
            testID="pairing-tab-pairing"
            class="flex-1"
            onPress={() => activeTab.set("pairing")}
          >
            {store.t("pairing.tab.pairing")}
          </Button>
          <Button
            size="sm"
            variant={activeTab() === "devices" ? "primary" : "ghost"}
            selected={activeTab() === "devices"}
            testID="pairing-tab-devices"
            class="flex-1"
            onPress={() => activeTab.set("devices")}
          >
            {store.t("pairing.tab.devices")}
          </Button>
        </View>
      </View>

      <Scroll class="flex-1">
        <View class="w-full gap-4 p-6">
          <If when={pairing.error() !== ""}>
            <Notice tone="warning" testID="pairing-error">
              {pairing.error()}
            </Notice>
          </If>

          <If when={activeTab() === "pairing"}>
            <View class="gap-4">
              <Card testID="pairing-network">
                <View class="flex-row flex-wrap items-center gap-3">
                  <Text class="text-xs font-medium text-muted-foreground">{store.t("pairing.network.title")}</Text>
                  <Text class="text-border">|</Text>
                  <If when={pairing.network().addresses.length > 0}>
                    <SelectField
                      label={store.t("pairing.network.ipv4Address")}
                      value={pairing.selectedHost()}
                      options={ipOptions()}
                      onChange={(value) => void pairing.selectHost(value)}
                      size="sm"
                      testID="pairing-host-select"
                      class="w-52"
                    />
                  </If>
                  <If when={pairing.network().addresses.length === 0}>
                    <Text class="text-sm text-muted-foreground" testID="pairing-no-ipv4">
                      {store.t("pairing.network.noIpv4")}
                    </Text>
                  </If>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("pairing.network.websocketPort")}：{pairing.network().port || "—"}
                  </Text>
                </View>
              </Card>

              <Card testID="pairing-code">
                <View class="flex-row items-center justify-between gap-2">
                  <SectionHeader title={store.t("pairing.code.title")} hint={store.t("pairing.code.hint")} />
                  <View class="flex-row items-center gap-2">
                    <If when={pairing.pairingCode() !== null}>
                      <View class="rounded-full bg-success-light px-2 py-0.5">
                        <Text class="text-xs font-medium text-success-ink" testID="pairing-code-countdown">
                          {pairing.remainingSeconds()} {store.t("pairing.time.seconds")}
                        </Text>
                      </View>
                      <Button size="sm" testID="pairing-cancel-code" onPress={() => void pairing.cancelCode()}>
                        {store.t("pairing.button.cancel")}
                      </Button>
                    </If>
                    <If when={pairing.pairingCode() === null}>
                      <Button
                        size="sm"
                        variant="primary"
                        testID="pairing-generate-code-card"
                        busy={pairing.generating()}
                        onPress={() => void pairing.generateCode()}
                      >
                        {store.t("pairing.code.generate")}
                      </Button>
                    </If>
                  </View>
                </View>
                <View class="items-center gap-2">
                  <If when={pairing.pairingCode() !== null}>
                    <Text
                      class="text-center text-4xl font-bold tracking-widest text-foreground"
                      testID="pairing-code-value"
                    >
                      {pairing.pairingCode()?.code ?? ""}
                    </Text>
                    <Text class="text-center text-xs text-muted-foreground">{store.t("pairing.code.hint")}</Text>
                  </If>
                  <If when={pairing.pairingCode() === null}>
                    <View
                      testID="pairing-code-placeholder"
                      class="w-72 items-center justify-center gap-3 rounded-(--radius) border border-dashed border-border-strong bg-background px-4 py-5"
                    >
                      <View class="flex-row items-center gap-2" accessibilityElementsHidden>
                        <PairingCodeSlot />
                        <PairingCodeSlot />
                        <PairingCodeSlot />
                        <PairingCodeSlot />
                        <PairingCodeSlot />
                        <PairingCodeSlot />
                      </View>
                      <Text class="text-center text-sm font-medium text-foreground">
                        {store.t("pairing.code.placeholder")}
                      </Text>
                    </View>
                    <Text class="text-center text-xs text-muted-foreground">{store.t("pairing.code.hint")}</Text>
                  </If>
                </View>
              </Card>

              <QrConnectionCard store={store} pairing={pairing} />
              <TunnelStatusCard store={store} />
            </View>
          </If>

          <If when={activeTab() === "devices"}>
            <View class="gap-5" testID="pairing-devices-panel">
              <View class="gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {store.t("pairing.device.sectionOnline")} · {pairing.groups().online.length}
                </Text>
                <If when={pairing.groups().online.length === 0}>
                  <Text class="text-xs text-muted-foreground" testID="pairing-empty-devices">
                    {store.t("pairing.empty.noData")}
                  </Text>
                </If>
                <Each of={pairing.groups().online} key={(device) => device.id}>
                  {(device) => (
                    <DeviceRow
                      store={store}
                      device={device()}
                      online={true}
                      onHistory={openHistory}
                      onRemove={(target) => removeTarget.set(target)}
                    />
                  )}
                </Each>
              </View>
              <View class="gap-2">
                <Text class="text-sm font-semibold text-foreground">
                  {store.t("pairing.device.sectionOffline")} · {pairing.groups().offline.length}
                </Text>
                <If when={pairing.groups().offline.length === 0}>
                  <Text class="text-xs text-muted-foreground">{store.t("pairing.empty.noData")}</Text>
                </If>
                <Each of={pairing.groups().offline} key={(device) => device.id}>
                  {(device) => (
                    <DeviceRow
                      store={store}
                      device={device()}
                      online={false}
                      onHistory={openHistory}
                      onRemove={(target) => removeTarget.set(target)}
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
        </View>
      </Scroll>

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
    </View>
  );
}