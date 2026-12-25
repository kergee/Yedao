import { IN_ELECTRON } from "@follow/shared/constants"
import type { SettingNamespace } from "@follow/shared/settings/constants"
import type {
  GeneralSettings,
  IntegrationSettings,
  UISettings,
} from "@follow/shared/settings/interface"

// Keep this explicit. Future server-managed settings must not inherit local availability.
export const deviceGeneral: (keyof GeneralSettings)[] = IN_ELECTRON
  ? ["hidePrivateSubscriptionsInTimeline"]
  : []
export const deviceAppearance: (keyof UISettings)[] = IN_ELECTRON
  ? ["hideExtraBadge", "hideRecentReader"]
  : []
export const deviceIntegrations: (keyof IntegrationSettings)[] = IN_ELECTRON
  ? [
      "enableCubox",
      "enableObsidian",
      "enableOutline",
      "enableReadwise",
      "enableZotero",
      "enableInstapaper",
      "enableReadeck",
      "enableEagle",
      "enableQBittorrent",
      "enableCustomIntegration",
    ]
  : []

const deviceKeys: Record<SettingNamespace, readonly string[]> = {
  general: deviceGeneral,
  ui: deviceAppearance,
  integration: deviceIntegrations,
  ai: [],
}

export const isDevicePreference = (namespace: SettingNamespace, key: string) =>
  deviceKeys[namespace].includes(key)
