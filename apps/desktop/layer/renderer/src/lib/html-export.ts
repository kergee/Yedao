import type { DeviceRequest, HtmlArticle } from "@follow/shared/device-rss"
import { isDeviceId } from "@follow/shared/device-rss"
import { getEntry } from "@follow/store/entry/getter"
import { getFeedById } from "@follow/store/feed/getter"
import { t } from "i18next"
import { toast } from "sonner"

import { deviceRequest } from "./device-rule-settings"
import { getReadingStyle } from "./reading-style"

let active = false
export async function exportHtml(
  id?: string | HtmlArticle,
  includeHidden = false,
  keepStyle = true,
) {
  if (active || !window.electron) return
  active = true
  const notice = toast.loading(t("html.loading", { ns: "app" }))
  const dispose = window.electron.ipcRenderer.on(
    "html-export-progress",
    (_event, current: number, total: number) => {
      if (total > 1)
        toast.loading(t("html.progress", { ns: "app", current, total }), { id: notice })
    },
  )
  try {
    let req: DeviceRequest = { type: "exportHtml", mode: "favorites", includeHidden }
    if (typeof id === "object") {
      req = { type: "exportHtml", mode: "single", entry: id }
    } else if (id !== undefined) {
      const entry = getEntry(id)
      if (!entry) throw new Error("entry")
      req = {
        type: "exportHtml",
        mode: "single",
        entry: {
          id,
          source: getFeedById(entry.feedId)?.title || "",
          author: entry.author || undefined,
          title: entry.title || "",
          published: entry.publishedAt.getTime(),
          url: entry.url || "",
          content:
            entry.readabilityContent ||
            (isDeviceId(id) ? undefined : entry.content || entry.description || ""),
        },
      }
    }
    if (keepStyle) req.readingStyle = getReadingStyle()
    const result = await deviceRequest(req)
    if (result.error) throw new Error(result.error)
    if (result.htmlCount === 0) toast.info(t("html.empty", { ns: "app" }))
  } catch {
    toast.error(t("html.failed", { ns: "app" }))
  } finally {
    dispose()
    toast.dismiss(notice)
    active = false
  }
}
