import { IN_ELECTRON } from "@follow/shared/constants"
import { checkRules } from "@follow/shared/device-automation"
import type { DeviceItem, DeviceRequest, DeviceResult } from "@follow/shared/device-rss"
import type { ActionItem } from "@follow/store/action/store"
import { installDeviceRules } from "@follow/store/action/store"
import { t } from "i18next"
import { create } from "zustand"

import { byokReady, useDesktopByok } from "./desktop-byok"

export const useDeviceFlags = create<{ items: Map<string, DeviceItem> }>(() => ({
  items: new Map(),
}))
export function useDeviceFlag(id: string | undefined, key: "summary" | "translation") {
  return useDeviceFlags((state) => !!id && !!state.items.get(id)?.[key])
}

export async function deviceRequest(input: DeviceRequest): Promise<DeviceResult> {
  try {
    return await window.electron!.ipcRenderer.invoke("desktop-rss", input)
  } catch {
    return { error: "failed" }
  }
}

if (IN_ELECTRON) {
  installDeviceRules({
    async load() {
      const { rules } = await deviceRequest({ type: "rules" })
      if (!rules) throw new Error(t("actions.load_failed", { ns: "settings" }))
      const data: unknown = JSON.parse(rules)
      checkRules(data)
      return data.map((row, index) => ({ ...row, index })) as ActionItem[]
    },
    async save(rules) {
      const data = rules.map(({ name, condition, result }) => ({ name, condition, result }))
      try {
        checkRules(data)
      } catch {
        throw new Error(t("actions.device.invalid", { ns: "settings" }))
      }
      if (data.some((r) => !r.result.disabled && (r.result.summary || r.result.translation))) {
        await byokReady
        const ai = useDesktopByok.getState()
        if (!ai.enabled || !ai.model || !ai.active)
          throw new Error(t("actions.device.setup", { ns: "settings" }))
      }
      const result = await deviceRequest({ type: "saveRules", rules: JSON.stringify(data) })
      if (result.error)
        throw new Error(
          t(result.error === "invalid" ? "actions.device.invalid" : "actions.device.save", {
            ns: "settings",
          }),
        )
    },
    validateImport: checkRules,
  })
}
