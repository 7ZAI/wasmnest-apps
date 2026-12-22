/** Modal dialogs / overlays shared by desktop and mobile. */
import { Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import { formatBytes, formatTrustedDate, groupFingerprint } from "../format";
import { Button, ConfirmDialog, Hint, Modal, Notice } from "../ui";

function batchPeerName(store: FileTransferStore): string {
  const batch = store.currentBatch();
  if (!batch) return "";
  return batch.peerName || store.t("transfer.peer.unknown");
}

export function BatchRequestDialog(props: { store: FileTransferStore }) {
  const store = props.store;
  const batch = () => store.currentBatch();
  return (
    <If when={batch() !== null}>
      <Modal
        testID="ft-batch-dialog"
        title={store.t("transfer.request.title")}
        countdown={store.t("transfer.request.countdown", {
          seconds: store.batchRemainingSeconds(),
        })}
        actions={
          <View class="flex-row items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              testID="ft-batch-reject"
              onPress={() => {
                const cur = batch();
                if (cur) void store.rejectBatch(cur.batchId);
              }}
            >
              {store.t("transfer.request.rejectAll")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="ft-batch-accept"
              onPress={() => {
                const cur = batch();
                if (cur) void store.approveBatch(cur.batchId);
              }}
            >
              {store.t("transfer.request.acceptAll")}
            </Button>
          </View>
        }
      >
        <Text testID="ft-batch-body" class="text-sm leading-5 text-foreground">
          {store.t("transfer.request.body", {
            name: batchPeerName(store),
            count: batch()?.files.length ?? 1,
            size: formatBytes(batch()?.totalSize ?? 0, store.t),
          })}
        </Text>
      </Modal>
    </If>
  );
}

export function ConsentDialog(props: { store: FileTransferStore }) {
  const store = props.store;
  const request = () => store.consentRequest();
  const name = () => {
    const cur = request();
    if (!cur) return "";
    return cur.deviceName || cur.fingerprintShort || cur.nodeId.slice(0, 8);
  };
  return (
    <If when={request() !== null}>
      <Modal
        testID="ft-consent-dialog"
        title={store.t("transfer.consent.title")}
        countdown={store.t("transfer.consent.countdown", {
          seconds: store.consentRemaining(),
        })}
        actions={
          <View class="flex-row items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              testID="ft-consent-deny"
              onPress={() => void store.denyConsent()}
            >
              {store.t("transfer.consent.deny")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="ft-consent-accept"
              onPress={() => void store.acceptConsent()}
            >
              {store.t("transfer.consent.accept")}
            </Button>
          </View>
        }
      >
        <Text class="text-sm leading-5 text-foreground">
          {store.t("transfer.consent.body", { name: name() })}
        </Text>
        <Hint>{store.t("transfer.consent.trustHint")}</Hint>
        <If when={request()?.deviceName === null}>
          <Hint>{store.t("transfer.consent.namelessHint")}</Hint>
        </If>
        <View class="gap-1 rounded-(--radius) border border-border bg-background p-2">
          <View class="flex-row items-center gap-2">
            <Text class="flex-1 text-xs text-muted-foreground">
              {store.t("transfer.consent.fingerprintLabel")}
            </Text>
            <Button
              size="sm"
              variant="secondary"
              testID="ft-consent-copy-fp"
              onPress={() =>
                request() ? void store.copyFingerprint(request()!.nodeId) : undefined
              }
            >
              {store.t("transfer.consent.copy")}
            </Button>
          </View>
          <View class="flex-row flex-wrap gap-1">
            <Each of={groupFingerprint(request()?.nodeId ?? "")} key={(group, index) => `${index}-${group}`}>
              {(group) => (
                <Text class="rounded-sm bg-muted px-1 py-0.5 text-xs text-foreground">
                  {group()}
                </Text>
              )}
            </Each>
          </View>
        </View>
      </Modal>
    </If>
  );
}

export function RelayHintDialog(props: { store: FileTransferStore }) {
  const store = props.store;
  return (
    <If when={store.relayHintPaths() !== null}>
        <ConfirmDialog
          title={store.t("transfer.relayHint.title")}
          message={store.t("transfer.relayHint.body")}
          confirmLabel={store.t("transfer.relayHint.confirm")}
          cancelLabel={store.t("transfer.relayHint.cancel")}
          testID="ft-relay-hint-dialog"
          onCancel={store.cancelRelaySend}
          onConfirm={() => void store.confirmRelaySend()}
        />
    </If>
  );
}

export function AllFilesAccessDialog(props: { store: FileTransferStore }) {
  const store = props.store;
  return (
    <If when={store.allFilesPrompt()}>
      <Modal
        testID="ft-all-files-dialog"
        title={store.t("transfer.history.allFilesAccess.title")}
        actions={
          <View class="flex-row items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              testID="ft-all-files-cancel"
              onPress={store.dismissAllFilesPrompt}
            >
              {store.t("transfer.history.allFilesAccess.cancel")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              testID="ft-all-files-settings"
              onPress={() => {
                store.dismissAllFilesPrompt();
                store.showToast(store.t("transfer.history.allFilesAccess.after"), "info");
              }}
            >
              {store.t("transfer.history.allFilesAccess.goToSettings")}
            </Button>
          </View>
        }
      >
        <Text class="text-sm leading-5 text-foreground">
          {store.t("transfer.history.allFilesAccess.message")}
        </Text>
      </Modal>
    </If>
  );
}

export function ClearHistoryDialog(props: { store: FileTransferStore }) {
  const store = props.store;
  return (
    <If when={store.historyClearConfirm()}>
      <ConfirmDialog
        title={store.t("transfer.history.clearConfirmTitle")}
        message={store.t(
          store.t("transfer.history.clearConfirmMessage") !== "transfer.history.clearConfirmMessage"
            ? "transfer.history.clearConfirmMessage"
            : "transfer.history.clearConfirmBody",
        )}
        confirmLabel={store.t("transfer.history.clearConfirmAction")}
        cancelLabel={store.t("transfer.dialog.cancel")}
        danger
        testID="ft-clear-history-dialog"
        onCancel={() => store.historyClearConfirm.set(false)}
        onConfirm={() => void store.clearHistory()}
      />
    </If>
  );
}

export function ToastOverlay(props: { store: FileTransferStore }) {
  const store = props.store;
  const activeToast = () => store.toast();
  return (
    <If when={activeToast() !== null}>
      <View
        testID="ft-toast"
        class="absolute bottom-28 left-4 right-4 z-40 items-center"
        style={{ pointerEvents: "none" }}
      >
        <Notice
          tone={
            activeToast()?.tone === "error"
              ? "danger"
              : activeToast()?.tone === "success"
                ? "success"
                : "info"
          }
          class="px-4 py-2 shadow-lg"
        >
          {activeToast()?.message ?? ""}
        </Notice>
      </View>
    </If>
  );
}

export function TransferToastsOverlay(props: { store: FileTransferStore }) {
  const store = props.store;
  const transferToasts = () => store.transferToasts();
  return (
    <If when={transferToasts().length > 0}>
      <View
        testID="ft-transfer-toasts"
        class="absolute bottom-16 left-4 right-4 z-30 gap-2"
        style={{ pointerEvents: "box-none" }}
      >
        <Each of={transferToasts()} key={(toast) => String(toast.id)}>
          {(toast) => (
            <View class="flex-row items-center gap-2 rounded-(--radius) border border-border bg-card px-3 py-2 shadow-lg">
              <Text class="flex-1 text-xs text-foreground">
                {store.t("transfer.toast.receiving", {
                  name: toast().name || "—",
                  count: toast().count,
                })}
              </Text>
              <Button
                size="sm"
                variant="ghost"
                onPress={() => store.dismissTransferToast(toast().id)}
              >
                {store.t("transfer.task.cancel")}
              </Button>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

export function trustedAddedText(addedAt: string): string {
  return formatTrustedDate(addedAt);
}
