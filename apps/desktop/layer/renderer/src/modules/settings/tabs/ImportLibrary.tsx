import { Button } from "@follow/components/ui/button/index.js"
import { FeedViewType } from "@follow/constants"
import { isDeviceId } from "@follow/shared/device-rss"
import { useCollectionStore } from "@follow/store/collection/store"
import { entryActions, entrySyncServices } from "@follow/store/entry/store"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { useRequireLogin } from "~/hooks/common/useRequireLogin"
import { reload, saveFromCache } from "~/lib/device-rss"

export function ImportLibrary() {
  const { t } = useTranslation()
  const { isLoggedIn, showLoginModal } = useRequireLogin()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  async function copy(remote: boolean) {
    if (busy) return
    if (remote && !isLoggedIn) return showLoginModal()
    setBusy(true)
    let failed = 0,
      added = 0,
      matched = 0
    setMessage("")
    try {
      const ids = new Set<string>()
      if (remote) {
        let pageParam: string | undefined
        for (;;) {
          const { data } = await entrySyncServices.fetchEntries({
            view: FeedViewType.All,
            isCollection: true,
            limit: 50,
            pageParam,
          })
          const size = ids.size
          for (const row of data ?? []) ids.add(row.entries.id)
          if (!data?.length || size === ids.size) break
          const last = data.at(-1)!
          const stamp = last.collections?.createdAt ?? last.entries.publishedAt
          if (!stamp) break
          pageParam = typeof stamp === "string" ? stamp : new Date(stamp).toISOString()
        }
      } else {
        for (const id of Object.keys(entryActions.getFlattenMapEntries()))
          if (!isDeviceId(id)) ids.add(id)
      }
      const stars = useCollectionStore.getState().collections
      for (const id of ids) {
        try {
          const result = await saveFromCache(id, remote || !!stars[id], remote)
          if (!result?.id) failed++
          else if (result.added) added++
          else matched++
        } catch {
          failed++
        }
      }
      setMessage(t("device_menu.done", { added, matched, failed }))
    } catch {
      setMessage(t("device_menu.importError"))
    } finally {
      await reload()
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p>{t("device_menu.hint")}</p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => void copy(false)}>
          {t("device_menu.history")}
        </Button>
        <Button disabled={busy} onClick={() => void copy(true)}>
          {t("device_menu.cloud")}
        </Button>
      </div>
      <p role="status">{busy ? "…" : message}</p>
    </div>
  )
}
