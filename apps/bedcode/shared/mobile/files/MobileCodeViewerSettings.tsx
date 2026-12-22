/**
 * 移动端代码查看设置（文件浏览子域）。
 *
 * 对齐 Tauri `fileExplorer/components/CodeViewerSettingsModal` 的「排版」页签：
 * 字号 / Tab 宽度 / 自动换行 / 行号 / 字体全部落到共享 `projects.codeSettings`
 * 真源并持久化。高亮主题受 NSH `Editor` 固定色板限制，显式提示不可用，不给假选项。
 */
import { signal } from "nsh"
import { Text, View } from "nsh"
import type { BedcodeStore } from "../../store"
import { Hint, NumberField, Segmented, Switch } from "../../ui"

export function MobileCodeViewerSettings(props: { store: BedcodeStore }) {
  const store = props.store
  const domain = store.projects
  const loaded = signal(false)

  queueMicrotask(() => {
    void domain
      .loadCodeSettings()
      .catch(() => undefined)
      .finally(() => loaded.set(true))
  })

  const cs = () => domain.codeSettings()
  const save = (patch: Parameters<typeof domain.setCodeSettings>[0]) => {
    void domain.setCodeSettings(patch).catch(() => undefined)
  }

  return (
    <View testID="mobile-code-settings" class="gap-3">
      <NumberField
        label={store.t("project.codeSettings.fontSize")}
        value={cs().fontSize}
        min={10}
        max={22}
        touch
        testID="mobile-code-font-size"
        accessibilityLabel={store.t("project.codeSettings.fontSize")}
        onChange={(value) => save({ fontSize: value })}
      />

      <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{store.t("project.codeSettings.tabSize")}</Text>
        <Segmented
          value={String(cs().tabSize)}
          items={[
            { value: "2", label: "2" },
            { value: "4", label: "4" },
            { value: "8", label: "8" },
          ]}
          onChange={(value) => save({ tabSize: Number(value) })}
          accessibilityLabel={store.t("project.codeSettings.tabSize")}
          touch
          testID="mobile-code-tab-size"
        />
      </View>

      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm text-foreground">{store.t("project.codeSettings.wordWrap")}</Text>
        <Switch
          checked={cs().wordWrap}
          onChange={(checked) => save({ wordWrap: checked })}
          testID="mobile-code-word-wrap"
          accessibilityLabel={store.t("project.codeSettings.wordWrap")}
        />
      </View>

      <View class="flex-row items-center justify-between gap-2">
        <Text class="text-sm text-foreground">{store.t("project.codeSettings.lineNumbers")}</Text>
        <Switch
          checked={cs().lineNumbers}
          onChange={(checked) => save({ lineNumbers: checked })}
          testID="mobile-code-line-numbers"
          accessibilityLabel={store.t("project.codeSettings.lineNumbers")}
        />
      </View>

      <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{store.t("project.codeSettings.fontFamily")}</Text>
        <Segmented
          value={cs().fontFamily}
          items={[
            { value: "editor", label: store.t("project.codeSettings.fontFamilyVscode") },
            { value: "system", label: store.t("project.codeSettings.fontFamilySystem") },
          ]}
          onChange={(value) => save({ fontFamily: value === "system" ? "system" : "editor" })}
          accessibilityLabel={store.t("project.codeSettings.fontFamily")}
          touch
          testID="mobile-code-font-family"
        />
      </View>

      <Hint testID="mobile-code-theme-unavailable">
        {store.t("project.codeSettings.themeUnavailable")}
      </Hint>
      <If when={!loaded()}>
        <Hint>{store.t("file.loading")}</Hint>
      </If>
    </View>
  )
}