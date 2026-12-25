import { atom } from "jotai"

import { useDesktopByok, useDeviceOptions } from "~/lib/desktop-byok"
import { useDeviceFlag } from "~/lib/device-rule-settings"
import { createAtomHooks } from "~/lib/jotai"

import { useGeneralSettingKey } from "./settings/general"

export const [, , useShowAISummaryOnce, , getShowAISummaryOnce, setShowAISummaryOnce] =
  createAtomHooks(atom<boolean>(false))

export const toggleShowAISummaryOnce = () => setShowAISummaryOnce((prev) => !prev)
export const enableShowAISummaryOnce = () => setShowAISummaryOnce(true)
export const disableShowAISummaryOnce = () => setShowAISummaryOnce(false)

export const useShowAISummaryAuto = (settings?: boolean | null, entryId?: string) => {
  const direct = useDesktopByok((s) => s.enabled)
  const match = useDeviceFlag(entryId, "summary")
  const auto = useDeviceOptions((s) => s.summary)
  const cloud = useGeneralSettingKey("summary")
  return direct ? auto || match : cloud || !!settings
}

export const useShowAISummary = (settings?: boolean | null, entryId?: string) => {
  const showAISummaryAuto = useShowAISummaryAuto(settings, entryId)
  const showAISummaryOnce = useShowAISummaryOnce()
  return showAISummaryAuto || showAISummaryOnce
}
