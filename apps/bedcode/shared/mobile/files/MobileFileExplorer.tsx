/**
 * 移动端文件浏览器（终端侧栏与任务面共用）。
 *
 * 对齐 Tauri `fileExplorer/components/{FileExplorer,FileSidebar,FileViewerModal}` 的
 * 版式骨架：标题 / 分支 / 刷新 / 设置工具行，文件树区，文件内容查看，代码查看设置。
 *
 * 版本限制：移动端插件命令面没有文件读取命令（只有项目 / 运行列表），因此文件树
 * 与文件内容均为显式不可用态（fail-visible，不伪造空文件 / 假内容）。拥有文件命令
 * 的宿主（桌面）经同一组件渲染真实文件树与内容。
 */
import { signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import {
  BottomSheet,
  Button,
  Hint,
  IconButton,
  Notice,
  RefreshGlyph,
  SettingsGlyph,
} from "../../ui"
import { MobileCodeViewerSettings } from "./MobileCodeViewerSettings"

type Panel = "tree" | "viewer" | "settings"

export function MobileFileExplorer(props: {
  store: BedcodeStore
  sessionId?: string
  onClose: () => void
}) {
  const store = props.store
  const panel = signal<Panel>("tree")
  const available = () => store.commands.supports("project.file-tree")

  const title = () => {
    if (panel() === "viewer") return store.t("file.viewerTitle")
    if (panel() === "settings") return store.t("project.codeSettings.title")
    return store.t("file.title")
  }

  const footer = () => (
    <View class="flex-1 flex-row items-center justify-between gap-2">
      <If when={panel() === "tree"}>
        <Button
          variant="secondary"
          size="md"
          testID="mobile-file-view"
          onPress={() => panel.set("viewer")}
        >
          {store.t("file.viewFile")}
        </Button>
      </If>
      <If when={panel() !== "tree"}>
        <Button
          variant="secondary"
          size="md"
          testID="mobile-file-back"
          onPress={() => panel.set("tree")}
        >
          {store.t("file.back")}
        </Button>
      </If>
      <Button variant="primary" size="md" testID="mobile-file-close" onPress={props.onClose}>
        {store.t("file.close")}
      </Button>
    </View>
  )

  return (
    <BottomSheet
      title={title()}
      onClose={props.onClose}
      testID="mobile-file-explorer"
      footer={footer()}
      maxHeight={560}
    >
      <View class="gap-3">
        <If when={panel() === "tree"}>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
              {store.t("file.branch")}: {store.t("file.noGit")}
            </Text>
            <IconButton
              size="md"
              disabled
              testID="mobile-file-refresh"
              accessibilityLabel={store.t("file.refresh")}
            >
              <RefreshGlyph />
            </IconButton>
            <IconButton
              size="md"
              testID="mobile-file-settings"
              accessibilityLabel={store.t("codeViewer.settingsTitle")}
              onPress={() => panel.set("settings")}
            >
              <SettingsGlyph />
            </IconButton>
          </View>

          <If when={available()}>
            <Hint testID="mobile-file-tree-hint">{store.t("file.selectFile")}</Hint>
          </If>
          <If when={!available()}>
            <Notice tone="warning" testID="mobile-file-tree-unavailable">
              {store.t("file.treeUnavailable")}
            </Notice>
            <Hint testID="mobile-file-tree-unavailable-hint">
              {store.t("file.treeUnavailableHint")}
            </Hint>
          </If>
        </If>

        <If when={panel() === "viewer"}>
          <Notice tone="warning" testID="mobile-file-viewer-unavailable">
            {store.t("file.viewerUnavailable")}
          </Notice>
          <Hint>{store.t("file.viewerUnavailableHint")}</Hint>
        </If>

        <If when={panel() === "settings"}>
          <MobileCodeViewerSettings store={store} />
        </If>
      </View>
    </BottomSheet>
  )
}