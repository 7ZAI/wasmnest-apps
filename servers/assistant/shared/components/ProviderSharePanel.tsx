/**
 * 桌面端「分享供应商到移动端」面板（NSH 版）
 *
 * 读取当前默认供应商与本地加密保险库中的 API Key，编码成配置二维码；移动端
 * 粘贴/扫码导入。二维码含凭据，展示前先做风险确认，并在 60 秒后自动隐藏。
 * 矩阵由纯 TS 编码器生成，经 NSH `Canvas` 绘制（无 DOM / 第三方包）。
 */
import { cleanup, effect, signal, Text, View, Canvas, type CanvasRenderingContext2D } from "nsh";
import { encodeProviderShare } from "../provider-share";
import { createQrMatrix, planQrCanvas, type QrMatrix } from "../qr";
import { readProviderSecret } from "../env";
import type { AssistantInvoke, ProviderRecord } from "../types";
import { Button, ErrorNotice, Hint, MonoText } from "../ui";

const SHARE_VISIBLE_SECONDS = 60;

export function ProviderSharePanel(props: {
  invoke: AssistantInvoke;
  t: (key: string, params?: Record<string, unknown>) => string;
  providers: () => ProviderRecord[];
}) {
  const t = props.t;
  const confirming = signal(false);
  const busy = signal(false);
  const errorText = signal("");
  const shareUri = signal("");
  const shareKeyIncluded = signal(false);
  const renderFailed = signal(false);
  const matrix = signal<QrMatrix | null>(null);
  const shareSeconds = signal(SHARE_VISIBLE_SECONDS);
  let timer: ReturnType<typeof setInterval> | null = null;

  const provider = () => {
    const list = props.providers();
    return list.find((item) => item.isDefault) ?? list[0] ?? null;
  };

  const stopCountdown = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  const closeShare = () => {
    stopCountdown();
    confirming.set(false);
    renderFailed.set(false);
    errorText.set("");
    shareUri.set("");
    shareKeyIncluded.set(false);
    matrix.set(null);
  };

  const startCountdown = () => {
    stopCountdown();
    shareSeconds.set(SHARE_VISIBLE_SECONDS);
    timer = setInterval(() => {
      shareSeconds.update((value) => value - 1);
      if (shareSeconds() <= 0) closeShare();
    }, 1000);
  };

  effect(() => {
    const uri = shareUri();
    if (!uri) {
      matrix.set(null);
      return;
    }
    try {
      matrix.set(createQrMatrix(uri));
      renderFailed.set(false);
    } catch {
      matrix.set(null);
      renderFailed.set(true);
    }
  });

  cleanup(() => stopCountdown());

  const startShare = () => {
    if (!provider() || busy()) return;
    errorText.set("");
    renderFailed.set(false);
    shareUri.set("");
    confirming.set(true);
  };

  const confirmShare = async () => {
    const target = provider();
    if (!target || busy()) return;
    busy.set(true);
    errorText.set("");
    try {
      const apiKey = (await readProviderSecret(props.invoke, target.id)) ?? "";
      const uri = encodeProviderShare(target, apiKey);
      shareUri.set(uri);
      shareKeyIncluded.set(apiKey.length > 0);
      confirming.set(false);
      startCountdown();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errorText.set(t("assistant.settings.shareErrorGeneric", { message }));
    } finally {
      busy.set(false);
    }
  };

  const draw = (cx: CanvasRenderingContext2D, size: { width: number; height: number }) => {
    const current = matrix();
    if (!current) return;
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    cx.fillStyle = "#ffffff";
    cx.fillRect(0, 0, width, height);
    const plan = planQrCanvas(current.size, 1);
    const cell = Math.max(1, Math.floor(Math.min(width, height) / plan.totalModules));
    const total = plan.totalModules * cell;
    const originX = Math.floor((width - total) / 2) + 2 * cell;
    const originY = Math.floor((height - total) / 2) + 2 * cell;
    cx.fillStyle = "#000000";
    for (let row = 0; row < current.size; row += 1) {
      for (let col = 0; col < current.size; col += 1) {
        if (current.data[row * current.size + col]) {
          cx.fillRect(originX + col * cell, originY + row * cell, cell, cell);
        }
      }
    }
  };

  return (
    <View testID="nest-provider-share" class="gap-2 rounded-(--radius) border border-border bg-background p-3">
      <View class="flex-row flex-wrap items-start justify-between gap-2">
        <View class="min-w-0 flex-1 gap-1">
          <Text class="text-sm font-medium text-foreground">{t("assistant.settings.shareTitle")}</Text>
          <Hint>{t("assistant.settings.shareHint")}</Hint>
          <Hint>{t("assistant.settings.shareSavedHint")}</Hint>
        </View>
        <Button
          size="sm"
          variant="secondary"
          testID="nest-provider-share-create"
          disabled={!provider() || busy()}
          onPress={() => startShare()}
        >
          {t("assistant.settings.shareAction")}
        </Button>
      </View>

      <If when={!provider()}>
        <Hint testID="nest-provider-share-blocked">{t("assistant.settings.shareNoProvider")}</Hint>
      </If>

      <If when={confirming()}>
        <View
          testID="nest-provider-share-confirm-box"
          class="gap-2 rounded-(--radius) border border-warning/40 bg-warning-light p-2"
        >
          <Text role="alert" class="text-xs text-warning-ink">
            {t("assistant.settings.shareRisk")}
          </Text>
          <View class="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              testID="nest-provider-share-confirm"
              disabled={busy()}
              busy={busy()}
              onPress={() => void confirmShare()}
            >
              {busy() ? t("assistant.settings.saving") : t("assistant.settings.shareConfirm")}
            </Button>
            <Button size="sm" variant="secondary" disabled={busy()} onPress={() => closeShare()}>
              {t("assistant.settings.shareCancel")}
            </Button>
          </View>
        </View>
      </If>

      <If when={!!errorText()}>
        <ErrorNotice testID="nest-provider-share-error" message={errorText()} />
      </If>
      <If when={renderFailed()}>
        <ErrorNotice
          testID="nest-provider-share-render-error"
          message={t("assistant.settings.shareRenderFailed")}
        />
      </If>

      <If when={!!shareUri() && !!provider()}>
        <View testID="nest-provider-share-qr" class="items-start gap-3">
          <View
            role="image"
            accessibilityLabel={t("assistant.settings.shareTitle")}
            class="h-56 w-56 overflow-hidden rounded-(--radius) border border-border bg-card"
          >
            <Canvas draw={draw} class="h-full w-full" />
          </View>
          <View class="flex-row flex-wrap gap-3">
            <View class="min-w-32 flex-1 gap-0.5">
              <Text class="text-xs text-muted-foreground">{t("assistant.settings.name")}</Text>
              <Text class="text-sm text-foreground">{provider()?.name ?? ""}</Text>
            </View>
            <View class="min-w-32 flex-1 gap-0.5">
              <Text class="text-xs text-muted-foreground">{t("assistant.settings.baseUrl")}</Text>
              <MonoText>{provider()?.baseUrl ?? ""}</MonoText>
            </View>
            <View class="min-w-32 flex-1 gap-0.5">
              <Text class="text-xs text-muted-foreground">{t("assistant.settings.model")}</Text>
              <Text class="text-sm text-foreground">{provider()?.model ?? ""}</Text>
            </View>
            <View class="min-w-32 flex-1 gap-0.5">
              <Text class="text-xs text-muted-foreground">{t("assistant.settings.apiKey")}</Text>
              <Text class="text-sm text-foreground">
                {shareKeyIncluded()
                  ? t("assistant.settings.shareKeyIncluded")
                  : t("assistant.settings.shareKeyMissing")}
              </Text>
            </View>
          </View>
          <Hint testID="nest-provider-share-expires">
            {t("assistant.settings.shareExpires", { seconds: shareSeconds() })}
          </Hint>
          <Button size="sm" variant="secondary" testID="nest-provider-share-close" onPress={() => closeShare()}>
            {t("assistant.settings.shareClose")}
          </Button>
        </View>
      </If>
    </View>
  );
}
