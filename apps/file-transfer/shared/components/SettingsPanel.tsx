/** Settings panel (desktop sheet / mobile full-page secondary view). */
import { Canvas, Scroll, Text, View, signal, type CanvasRenderingContext2D } from "nsh";
import type { FileTransferStore } from "../store";
import {
  formatSyncedAt,
  formatTrustedDate,
  groupFingerprint,
  maskRelayAddr,
  relaySourceKey,
  relayStateKey,
} from "../format";
import { createQrMatrix, planQrCanvas } from "../qr";
import {
  Button,
  Card,
  ConfirmDialog,
  Hint,
  Notice,
  ProgressBar,
  Section,
  Segmented,
  Stepper,
  Tag,
  TextField,
} from "../ui";

const POLICY_OPTIONS: Array<{ value: "ask" | "accept" | "reject"; key: string }> = [
  { value: "ask", key: "transfer.settings.receivingPolicyAsk" },
  { value: "accept", key: "transfer.settings.receivingPolicyAccept" },
  { value: "reject", key: "transfer.settings.receivingPolicyReject" },
];

const RELAY_THRESHOLD_MAX_MB = 102_400;

function RelayShareQr(props: { uri: string; label: string }) {
  const draw = (cx: CanvasRenderingContext2D, size: { width: number; height: number }) => {
    const matrix = createQrMatrix(props.uri);
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    cx.fillStyle = "#ffffff";
    cx.fillRect(0, 0, width, height);
    const plan = planQrCanvas(matrix.size, 1);
    const cell = Math.max(1, Math.floor(Math.min(width, height) / plan.totalModules));
    const total = plan.totalModules * cell;
    const originX = Math.floor((width - total) / 2) + 2 * cell;
    const originY = Math.floor((height - total) / 2) + 2 * cell;
    cx.fillStyle = "#000000";
    for (let row = 0; row < matrix.size; row += 1) {
      for (let col = 0; col < matrix.size; col += 1) {
        if (matrix.data[row * matrix.size + col]) {
          cx.fillRect(originX + col * cell, originY + row * cell, cell, cell);
        }
      }
    }
  };
  return (
    <View
      role="image"
      accessibilityLabel={props.label}
      testID="ft-relay-share-qr"
      class="h-44 w-44 overflow-hidden rounded-(--radius) border border-border bg-card"
    >
      <Canvas draw={draw} class="h-full w-full" />
    </View>
  );
}

export function SettingsPanel(props: { store: FileTransferStore }) {
  const store = props.store;
  const revokeTarget = signal<{ nodeId: string; name: string } | null>(null);
  const thresholdDraft = signal("");
  const importDraft = signal("");
  const importing = signal(false);

  const thresholdText = () =>
    thresholdDraft() !== ""
      ? thresholdDraft()
      : String(Math.max(0, Math.round(store.settings().relayMaxBytesPerTask / (1024 * 1024))));
  const importText = () => importDraft();

  async function commitThreshold(): Promise<void> {
    const value = Number(thresholdText());
    if (Number.isFinite(value)) {
      const mb = Math.min(RELAY_THRESHOLD_MAX_MB, Math.max(0, Math.round(value)));
      thresholdDraft.set("");
      await store.setRelayMaxBytes(mb * 1024 * 1024);
    } else {
      thresholdDraft.set("");
    }
  }

  async function doImport(): Promise<void> {
    if (importing()) return;
    importing.set(true);
    try {
      const ok = await store.importRelayText(importText());
      if (ok) importDraft.set("");
    } finally {
      importing.set(false);
    }
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([store.loadSettings(), store.loadTrusted(), store.loadMyDevice()]);
  }

  const info = () => store.myDevice();
  const settings = () => store.settings();
  const fpGroups = () => groupFingerprint(info().nodeId ?? "");

  return (
    <Scroll class="flex-1 min-h-0" testID="ft-settings-panel">
      <View class="gap-3 pb-4">
      <View class="flex-row flex-wrap items-center gap-2">
        <Text role="header" class="flex-1 text-base font-semibold text-foreground">
          {store.t("transfer.settings.title")}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          testID="ft-settings-refresh"
          busy={store.settingsLoading()}
          disabled={store.settingsLoading()}
          onPress={() => void refreshAll()}
        >
          {store.t("transfer.relayConfig.refresh")}
        </Button>
        <Button
          size="sm"
          variant="secondary"
          testID="ft-settings-close"
          onPress={store.closeSettings}
        >
          {store.t("transfer.topbar.closeSettings")}
        </Button>
      </View>
      <If when={store.settingsError() !== ""}>
        <Notice tone="danger" testID="ft-settings-error">{store.settingsError()}</Notice>
      </If>
      <If when={store.settingsLoading()}>
        <ProgressBar percent={45} />
      </If>
      <If when={store.isMobile}>
        <Notice tone="warning" testID="ft-mobile-scan-unavailable">
          {store.t("transfer.relayConfig.scanTitle")}:{" "}
          {store.t("transfer.relayConfig.scanUnavailable")}
        </Notice>
      </If>
      <If when={!store.isMobile}>
        <Section title={store.t("transfer.settings.updateTitle")} testID="ft-settings-section-update">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-xs text-muted-foreground">
              {store.t("transfer.settings.updateCurrent")}: {store.updateCurrentVersion() || "—"}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              testID="ft-update-check"
              busy={store.updateStatus() === "checking"}
              disabled={store.updateStatus() === "checking"}
              onPress={() => void store.checkForUpdate()}
            >
              {store.t("transfer.settings.updateCheck")}
            </Button>
          </View>
          <If when={store.updateStatus() === "available"}>
            <Notice tone="info" testID="ft-update-available">
              {store.t("transfer.settings.updateAvailable", { version: store.updateVersion() })}
            </Notice>
          </If>
          <If when={store.updateStatus() === "up-to-date"}>
            <Hint testID="ft-update-current">{store.t("transfer.settings.updateLatest")}</Hint>
          </If>
          <If when={store.updateStatus() === "error"}>
            <Notice tone="danger">{store.t("transfer.settings.updateError")}</Notice>
          </If>
        </Section>
      </If>

      <Section
        title={store.t("transfer.settings.sharedRoots")}
        testID="ft-settings-section-roots"
      >
        <If when={store.rootItems().length === 0}>
          <Hint testID="ft-settings-no-roots">{store.t("transfer.settings.noRoots")}</Hint>
        </If>
        <Each of={store.rootItems()} key={(root) => root.id}>
          {(root) => (
            <View class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-background px-2 py-1.5">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-sm text-foreground">{root().name}</Text>
                <Text class="text-xs text-muted-foreground">{root().path}</Text>
              </View>
              <If when={root().kind === "private_downloads"}>
                <Tag>{store.t("transfer.settings.freeBadge")}</Tag>
              </If>
              <If when={root().kind !== "private_downloads"}>
                <Button
                  size="sm"
                  variant="danger"
                  testID={`ft-root-remove-${root().id}`}
                  onPress={() => void store.removeRoot(root().id)}
                >
                  {store.t("transfer.settings.removeRoot")}
                </Button>
              </If>
            </View>
          )}
        </Each>
        <View class="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            variant="primary"
            testID="ft-settings-add-root"
            onPress={() => void store.addRoot()}
          >
            {store.isMobile
              ? store.t("transfer.settings.pickRoot")
              : store.t("transfer.settings.addRoot")}
          </Button>
        </View>
        <Hint>{store.t("transfer.settings.specialEntryHint")}</Hint>
      </Section>

      <Section
        title={store.t("transfer.settings.downloadDir")}
        testID="ft-settings-section-download-dir"
      >
        <View class="flex-row flex-wrap items-center gap-2">
          <Text class="flex-1 min-w-0 text-sm text-foreground">
            {settings().downloadDir || store.t("transfer.settings.noDownloadDir")}
          </Text>
          <If when={!store.isMobile}>
            <Button
              size="sm"
              variant="secondary"
              testID="ft-settings-pick-download-dir"
              onPress={() => void store.pickDownloadDir()}
            >
              {store.t("transfer.settings.chooseDir")}
            </Button>
          </If>
          <Button
            size="sm"
            variant="secondary"
            testID="ft-settings-open-download-dir"
            onPress={() => void store.openDownloadDir()}
          >
            {store.t("transfer.settings.openDownloadDir")}
          </Button>
        </View>
        <Hint>{store.t("transfer.settings.downloadDirHint")}</Hint>
      </Section>

      <Section
        title={store.t("transfer.settings.receivingPolicy")}
        hint={store.t("transfer.settings.receivingPolicyHint")}
        testID="ft-settings-section-policy"
      >
        <Segmented
          testID="ft-policy-segmented"
          value={settings().receivingPolicy}
          options={POLICY_OPTIONS.map((option) => ({
            value: option.value,
            label: store.t(option.key),
            testID: `ft-policy-${option.value}`,
          }))}
          onChange={(value) => void store.setReceivingPolicy(value)}
        />
        <If when={settings().receivingPolicy === "ask"}>
          <View class="flex-row flex-wrap items-center gap-2" testID="ft-settings-timeout">
            <Text class="text-xs text-muted-foreground">
              {store.t("transfer.settings.approvalTimeout")}
            </Text>
            <Stepper
              testID="ft-settings-timeout-stepper"
              value={settings().approvalTimeoutSec}
              min={10}
              max={600}
              step={10}
              onChange={(value) => void store.setApprovalTimeoutSec(value)}
            />
          </View>
        </If>
        <Notice tone="info" testID="ft-settings-notification-unavailable">
          {store.t("transfer.notify.unavailable")}
        </Notice>
      </Section>

      <Section
        title={store.t("transfer.settings.concurrency")}
        hint={store.t("transfer.settings.concurrencyHint")}
        testID="ft-settings-section-concurrency"
      >
        <Stepper
          testID="ft-concurrency-stepper"
          value={settings().concurrency}
          min={1}
          max={8}
          step={1}
          onChange={(value) => void store.setConcurrency(value)}
        />
      </Section>

      <Section title={store.t("transfer.myDevice.title")} testID="ft-settings-section-my-device">
        <If when={store.myDeviceLoading()}>
          <Hint>{store.t("transfer.myDevice.loading")}</Hint>
        </If>
        <If when={store.myDeviceError() !== ""}>
          <Notice tone="danger">
            {store.myDeviceError()}{" "}
            <Button size="sm" variant="secondary" onPress={() => void store.loadMyDevice()}>
              {store.t("transfer.myDevice.refresh")}
            </Button>
          </Notice>
        </If>
        <If when={!store.myDeviceLoading() && info().supported}>
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-xs text-muted-foreground">
              {store.t("transfer.myDevice.deviceName")}
            </Text>
            <Text class="text-sm text-foreground">
              {info().deviceName || store.t("transfer.myDevice.unnamed")}
            </Text>
          </View>
          <View class="gap-1">
            <View class="flex-row items-center gap-2">
              <Text class="flex-1 text-xs text-muted-foreground">
                {store.t("transfer.myDevice.fingerprint")}
              </Text>
              <Button
                size="sm"
                variant="secondary"
                testID="ft-copy-fingerprint"
                onPress={() => void store.copyFingerprint(info().nodeId ?? "")}
              >
                {store.t("transfer.consent.copy")}
              </Button>
            </View>
            <View class="flex-row flex-wrap gap-1">
              <Each of={fpGroups()} key={(group, index) => `${index}-${group}`}>
                {(group) => (
                  <Text class="rounded-sm bg-muted px-1 py-0.5 text-xs text-foreground">
                    {group()}
                  </Text>
                )}
              </Each>
            </View>
          </View>
        </If>
        <If when={!store.myDeviceLoading() && !info().supported && store.myDeviceError() === ""}>
          <Hint testID="ft-my-device-unsupported">
            {store.t("transfer.myDevice.unsupportedTitle")} —{" "}
            {store.t("transfer.myDevice.unsupportedBody")}
          </Hint>
        </If>
        <Hint>{store.t("transfer.myDevice.hint")}</Hint>
      </Section>

      <Section title={store.t("transfer.relayConfig.title")} testID="ft-settings-section-relay-config">
        <If when={info().relayAddrs.length === 0}>
          <Hint testID="ft-relay-config-empty">
            {store.t("transfer.relayConfig.emptyTitle")} — {store.t("transfer.relayConfig.empty")}
          </Hint>
        </If>
        <If when={info().relayAddrs.length > 0}>
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="flex-1 text-xs text-muted-foreground">
              {store.t("transfer.relayConfig.addresses")}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              testID="ft-relay-reveal"
              onPress={() => store.relayRevealed.set(!store.relayRevealed())}
            >
              {store.relayRevealed()
                ? store.t("transfer.relayConfig.hideAddr")
                : store.t("transfer.relayConfig.showAddr")}
            </Button>
          </View>
          <View class="gap-1">
            <Each of={info().relayAddrs} key={(addr) => addr}>
              {(addr, index) => (
                <View class="flex-row items-center gap-1.5">
                  <Text class="rounded-sm bg-muted px-1.5 py-0.5 text-xs text-foreground">
                    {store.relayRevealed() ? addr() : maskRelayAddr(addr())}
                  </Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID={`ft-relay-copy-${index}`}
                    onPress={() => {
                      void store.bridge.clipboardWrite(addr()).then(
                        () => store.showToast(store.t("transfer.relayConfig.copied"), "success"),
                        () => store.showToast(store.t("transfer.relayConfig.copyFailed"), "error"),
                      );
                    }}
                  >
                    {store.t("transfer.relayConfig.copy")}
                  </Button>
                </View>
              )}
            </Each>
          </View>
          <View class="flex-row flex-wrap gap-3">
            <Text class="text-xs text-muted-foreground">
              {store.t("transfer.relayConfig.source")}:{" "}
              {store.t(relaySourceKey(info().relaySource))}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {store.t("transfer.relayConfig.relayState")}:{" "}
              {store.t(relayStateKey(info().relayState))}
            </Text>
            <Text class="text-xs text-muted-foreground" testID="ft-relay-wan-policy">
              {store.t("transfer.relayConfig.wanPolicy")}:{" "}
              {store.t(
                info().wanPolicy === "blocked"
                  ? "transfer.relayConfig.wanPolicyBlocked"
                  : "transfer.relayConfig.wanPolicyAllowed",
              )}
            </Text>
            <If when={!!info().relayRoom}>
              <Text class="text-xs text-muted-foreground">
                {store.t("transfer.relayConfig.room")}: {info().relayRoom}
              </Text>
            </If>
            <If when={formatSyncedAt(info().relaySyncedAt) !== ""}>
              <Text class="text-xs text-muted-foreground">
                {store.t("transfer.relayConfig.syncedAt")}:{" "}
                {formatSyncedAt(info().relaySyncedAt)}
              </Text>
            </If>
          </View>
        </If>
        <If when={!!info().relayError}>
          <Notice tone="warning" testID="ft-relay-config-error">
            {store.t("transfer.relayConfig.centerError", { message: info().relayError })}
          </Notice>
        </If>
        <Hint>{store.t("transfer.relayConfig.managedInService")}</Hint>
      </Section>

      <Section title={store.t("transfer.settings.relay")} hint={store.t("transfer.settings.relayHint")} testID="ft-settings-section-relay">
        <Segmented
          testID="ft-relay-segmented"
          value={settings().allowWan ? "on" : "off"}
          options={[
            { value: "on", label: store.t("transfer.settings.relayOn"), testID: "ft-relay-on" },
            { value: "off", label: store.t("transfer.settings.relayOff"), testID: "ft-relay-off" },
          ]}
          onChange={(value) => void store.setAllowWan(value === "on")}
        />
        <View class="flex-row flex-wrap items-end gap-2">
          <TextField
            class="flex-1 min-w-32"
            label={`${store.t("transfer.settings.relayThreshold")} (MB)`}
            value={thresholdText()}
            placeholder="0"
            testID="ft-relay-threshold-input"
            onChange={(value) => thresholdDraft.set(value)}
            onSubmit={() => void commitThreshold()}
          />
          <Button
            size="sm"
            variant="secondary"
            testID="ft-relay-threshold-commit"
            onPress={() => void commitThreshold()}
          >
            {store.t("transfer.settings.saved")}
          </Button>
        </View>
        <Hint>{store.t("transfer.settings.relayThresholdHint")}</Hint>
      </Section>

      <Section title={store.t("transfer.settings.encryption")} testID="ft-settings-section-encryption">
        <View class="flex-row flex-wrap items-center gap-2">
          <Tag tone="ok" testID="ft-encryption-required">
            {store.t("transfer.settings.encryptionAlwaysOn")}
          </Tag>
          <Hint>{store.t("transfer.settings.encryptionHint")}</Hint>
        </View>
      </Section>

      <Section title={store.t("transfer.relayConfig.share")} hint={store.t("transfer.relayConfig.shareHint")} testID="ft-settings-section-relay-share">
        <If when={store.relayShareUri() !== ""}>
          <View class="flex-row flex-wrap items-start gap-3">
            <If when={!store.isMobile}>
              <RelayShareQr uri={store.relayShareUri()} label={store.t("transfer.relayConfig.share")} />
            </If>
            <View class="gap-2">
              <Button
                size="sm"
                variant="secondary"
                testID="ft-relay-share-copy"
                onPress={() => void store.copyRelayShare()}
              >
                {store.t("transfer.relayConfig.copy")}
              </Button>
              <Hint>{store.t("transfer.relayConfig.shareHint")}</Hint>
            </View>
          </View>
        </If>
        <If when={store.relayShareUri() === ""}>
          <Hint>{store.t("transfer.relayConfig.shareRelayMissing")}</Hint>
        </If>
        <TextField
          label={store.t("transfer.relayConfig.import")}
          hint={store.t("transfer.relayConfig.scanHint")}
          value={importText()}
          multiline
          placeholder="wasmnest://relay-config/..."
          testID="ft-relay-import-input"
          onChange={(value) => importDraft.set(value)}
          onSubmit={() => void doImport()}
        />
        <View class="flex-row flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            testID="ft-relay-import-button"
            busy={importing()}
            disabled={importing() || importDraft().trim() === ""}
            onPress={() => void doImport()}
          >
            {importing()
              ? store.t("transfer.relayConfig.importing")
              : store.t("transfer.relayConfig.import")}
          </Button>
        </View>
      </Section>

      <Section title={store.t("transfer.trusted.title")} testID="ft-settings-section-trusted">
        <If when={store.trustedState() === "loading"}>
          <Hint>{store.t("transfer.trusted.loading")}</Hint>
        </If>
        <If when={store.trustedState() === "error"}>
          <Notice tone="danger">
            {store.t("transfer.trusted.loadFailed")}{" "}
            <Button size="sm" variant="secondary" onPress={() => void store.loadTrusted()}>
              {store.t("transfer.trusted.retry")}
            </Button>
          </Notice>
        </If>
        <If when={store.trustedState() === "ready" && store.trustedPeers().length === 0}>
          <Hint>{store.t("transfer.trusted.empty")}</Hint>
        </If>
        <Each of={store.trustedPeers()} key={(peer) => peer.nodeId}>
          {(peer) => (
            <View class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-background px-2 py-1.5">
              <View class="min-w-0 flex-1 gap-0.5">
                <Text class="text-sm text-foreground">
                  {peer().displayName ?? peer().fingerprintShort}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {peer().fingerprintShort} ·{" "}
                  {store.t("transfer.trusted.addedAt", {
                    time: formatTrustedDate(peer().addedAt),
                  })}
                </Text>
              </View>
              <Button
                size="sm"
                variant="danger"
                testID={`ft-trusted-revoke-${peer().fingerprintShort}`}
                onPress={() =>
                  revokeTarget.set({
                    nodeId: peer().nodeId,
                    name: peer().displayName ?? peer().fingerprintShort,
                  })
                }
              >
                {store.t("transfer.trusted.revoke")}
              </Button>
            </View>
          )}
        </Each>
      </Section>

      <If when={revokeTarget() !== null}>
        <ConfirmDialog
          title={store.t("transfer.trusted.revokeTitle")}
          message={store.t("transfer.trusted.revokeBody", {
            name: revokeTarget()?.name ?? "",
          })}
          confirmLabel={store.t("transfer.trusted.revoke")}
          cancelLabel={store.t("transfer.trusted.cancel")}
          danger
          testID="ft-revoke-confirm"
          onCancel={() => revokeTarget.set(null)}
          onConfirm={() => {
            const target = revokeTarget();
            revokeTarget.set(null);
            if (target) void store.revokeTrusted(target.nodeId);
          }}
        />
      </If>
      </View>
    </Scroll>
  );
}
