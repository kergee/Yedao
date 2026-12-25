import { createSettingAtom } from "@follow/atoms/helper/setting.js"
import { defaultGeneralSettings } from "@follow/shared/settings/defaults"
import type { GeneralSettings } from "@follow/shared/settings/interface"
import type { SupportedLanguages } from "@follow-app/client-sdk"

import { getDefaultLanguage } from "~/lib/language"

import { deviceGeneral } from "./device-preferences"

export const DEFAULT_ACTION_LANGUAGE = "default"

export const createDefaultGeneralSettings = (): GeneralSettings => ({
  ...defaultGeneralSettings,
  language: getDefaultLanguage(),
})

const {
  useSettingKey: useGeneralSettingKey,
  useSettingSelector: useGeneralSettingSelector,
  useSettingKeys: useGeneralSettingKeys,
  setSetting: setGeneralSetting,
  clearSettings: clearGeneralSettings,
  initializeDefaultSettings: initializeDefaultGeneralSettings,
  getSettings: getGeneralSettings,
  useSettingValue: useGeneralSettingValue,

  settingAtom: __generalSettingAtom,
} = createSettingAtom("general", createDefaultGeneralSettings, deviceGeneral)
export function useActionLanguage() {
  const actionLanguage = useGeneralSettingSelector((s) => s.actionLanguage)
  const language = useGeneralSettingSelector((s) => s.language)
  return (
    actionLanguage === DEFAULT_ACTION_LANGUAGE ? language : actionLanguage
  ) as SupportedLanguages
}

export function getActionLanguage() {
  const { actionLanguage, language } = getGeneralSettings()
  return (
    actionLanguage === DEFAULT_ACTION_LANGUAGE ? language : actionLanguage
  ) as SupportedLanguages
}

export function useHideAllReadSubscriptions() {
  const hideAllReadSubscriptions = useGeneralSettingKey("hideAllReadSubscriptions")
  const unreadOnly = useGeneralSettingKey("unreadOnly")
  return hideAllReadSubscriptions && unreadOnly
}

/** Device-local general settings: every other general setting syncs to the account. */
export const generalLocalOnlyKeys: (keyof GeneralSettings)[] = [
  "appLaunchOnStartup",
  "sendAnonymousData",
  "language",
  "voice",
  ...deviceGeneral,
]

export {
  __generalSettingAtom,
  clearGeneralSettings,
  getGeneralSettings,
  initializeDefaultGeneralSettings,
  setGeneralSetting,
  useGeneralSettingKey,
  useGeneralSettingKeys,
  useGeneralSettingSelector,
  useGeneralSettingValue,
}
