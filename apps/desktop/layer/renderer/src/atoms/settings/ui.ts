import { createSettingAtom } from "@follow/atoms/helper/setting.js"
import { defaultUISettings } from "@follow/shared/settings/defaults"
import type { UISettings } from "@follow/shared/settings/interface"
import { atom } from "jotai"

import { getDefaultLanguage } from "~/lib/language"
import { DEFAULT_ACTION_ORDER } from "~/modules/customize-toolbar/constant"

import { deviceAppearance } from "./device-preferences"

export const createDefaultUISettings = (): UISettings => ({
  ...defaultUISettings,
  // Action Order
  toolbarOrder: DEFAULT_ACTION_ORDER,
  // Discover
  discoverLanguage: getDefaultLanguage().startsWith("zh") ? "all" : "eng",
  accentColor: "orange",
})

const {
  useSettingKey: useUISettingKey,
  useSettingSelector: useUISettingSelector,
  useSettingKeys: useUISettingKeys,
  setSetting: setUISetting,
  clearSettings: clearUISettings,
  initializeDefaultSettings: initializeDefaultUISettings,
  getSettings: getUISettings,
  useSettingValue: useUISettingValue,
  settingAtom: __uiSettingAtom,
} = createSettingAtom("ui", createDefaultUISettings, deviceAppearance)

/** Device-local appearance settings: every other appearance setting syncs to the account. */
export const uiLocalOnlyKeys: (keyof UISettings)[] = [
  ...deviceAppearance,
  "uiFontFamily",
  "readerFontFamily",
  "opaqueSidebar",
  "accentColor",
  // "customCSS",
]

export {
  __uiSettingAtom,
  clearUISettings,
  getUISettings,
  initializeDefaultUISettings,
  setUISetting,
  useUISettingKey,
  useUISettingKeys,
  useUISettingSelector,
  useUISettingValue,
}

/** Unsaved CSS previewed while the custom CSS editor is open; null applies the saved CSS. */
export const customCSSPreviewAtom = atom<string | null>(null)

/**
 * Hides the modal overlay while the custom CSS editor previews the article behind it, without
 * changing the saved modal overlay setting.
 */
export const suppressModalOverlayAtom = atom(false)
