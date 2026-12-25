import { useHasFreeTranslationTrial } from "@follow/store/user/hooks"
import { atom } from "jotai"

import { useDesktopByok, useDeviceOptions } from "~/lib/desktop-byok"
import { useDeviceFlag } from "~/lib/device-rule-settings"
import { createAtomHooks } from "~/lib/jotai"

import { useGeneralSettingKey } from "./settings/general"

// NOTE: We have three levels of settings can enable AI translation or Summary:
// 1. General setting, which is the global settings for all entries.
// 2. Action setting, which is defined in an action and applied to specific entries.
// 3. Toolbar control, which is a temporary setting for the current entry.
//
// When general setting or action setting is enabled, we should hide the toolbar control, which can save some space.
//
// Different from AI summary, AI translation also can show up in the entry list, which should only be controlled by the General setting or Action setting.

export const [, , useShowAITranslationOnce, , getShowAITranslationOnce, setShowAITranslationOnce] =
  createAtomHooks(atom<boolean>(false))

export const toggleShowAITranslationOnce = () => setShowAITranslationOnce((prev) => !prev)
export const enableShowAITranslationOnce = () => setShowAITranslationOnce(true)
export const disableShowAITranslationOnce = () => setShowAITranslationOnce(false)

export const useShowAITranslationAuto = (settings?: boolean | null, entryId?: string) => {
  const translation = useGeneralSettingKey("translation")
  // The free plan's translation trial translates the articles the account opens, unless it was
  // turned off. Timelines read only the general setting, so their titles stay untranslated.
  const freeTranslationTrial = useGeneralSettingKey("freeTranslationTrial")
  const hasFreeTranslationTrial = useHasFreeTranslationTrial()
  const direct = useDesktopByok((s) => s.enabled)
  const match = useDeviceFlag(entryId, "translation")
  const auto = useDeviceOptions((s) => s.translation)
  if (direct) return auto || match
  return translation || (hasFreeTranslationTrial && freeTranslationTrial) || !!settings
}

export const useShowAITranslation = (settings?: boolean | null, entryId?: string) => {
  const showAITranslationAuto = useShowAITranslationAuto(settings, entryId)
  const showAITranslationOnce = useShowAITranslationOnce()
  return showAITranslationAuto || showAITranslationOnce
}

export function useReadingMode() {
  const cloud = useGeneralSettingKey("translationMode")
  const direct = useDesktopByok((s) => s.enabled)
  const mode = useDeviceOptions((s) => s.mode)
  return direct ? mode : cloud
}
export function useTranslateList() {
  const cloud = useGeneralSettingKey("translation")
  const direct = useDesktopByok((s) => s.enabled)
  const enabled = useDeviceOptions((s) => s.translation)
  return direct ? enabled : cloud
}
