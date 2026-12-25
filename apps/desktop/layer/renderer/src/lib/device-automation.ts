import { IN_ELECTRON } from "@follow/shared/constants"
import { t } from "i18next"
import { toast } from "sonner"

import { getActionLanguage } from "~/atoms/settings/general"

import { byokReady, useDesktopByok } from "./desktop-byok"
import { deviceRequest } from "./device-rule-settings"

// Only the main process publishes new IDs after committing a refresh. Never replay the timeline.
let queue = Promise.resolve()
async function prepare(ids: string[]) {
  await byokReady
  const profile = useDesktopByok.getState()
  const valid = () => profile === useDesktopByok.getState()
  if (!profile.enabled || !profile.model || !profile.active) return
  const { prepareDeviceAI } = await import("./article-ai")
  const language = getActionLanguage()
  for (const id of ids) {
    if (!valid()) return
    const { body, job } = await deviceRequest({ type: "job", id })
    if (!body || !job) continue
    try {
      await prepareDeviceAI(job, body, language, valid)
    } catch {
      if (!valid()) return
      reportFailure()
    }
  }
}
function reportFailure() {
  toast.error(t("actions.device.failed", { ns: "settings" }), { id: "device-action-error" })
}
if (IN_ELECTRON && window.electron) {
  window.electron.ipcRenderer.on("rss-updated", (_event, ids?: string[]) => {
    if (!ids?.length) return
    queue = queue.then(() => prepare(ids)).catch(reportFailure)
  })
}
