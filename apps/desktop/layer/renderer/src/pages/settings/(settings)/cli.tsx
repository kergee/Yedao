import { IN_ELECTRON } from "@follow/shared/constants"

import { SettingCli } from "~/modules/settings/tabs/cli"
import { SettingsTitle } from "~/modules/settings/title"
import { defineSettingPageData } from "~/modules/settings/utils"

const priority = (1000 << 1) + 25

export const handle = defineSettingPageData({
  icon: "i-mingcute-android-2-line",
  headerIcon: <i className="i-mingcute-android-2-line size-5 text-accent" />,
  name: "titles.cli",
  priority,
  hideIf: () => !IN_ELECTRON,
})

export function Component() {
  return (
    <>
      <SettingsTitle />
      <SettingCli />
    </>
  )
}
