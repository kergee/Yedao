import { Button } from "@follow/components/ui/button/index.js"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { __spotlightSettingAtom, getSpotlightSettings } from "~/atoms/settings/spotlight"
import { deviceRequest } from "~/lib/device-rule-settings"
import { jotaiStore } from "~/lib/jotai"
import { collectClient, restoreClient, setTransferBusy } from "~/lib/portable-settings"

export function LibraryTransfer() {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState("")
  const [message, setMessage] = useState("")
  const [confirm, setConfirm] = useState(false)
  async function run(operation: "sync" | "restore" | "export") {
    if (busy) return
    setBusy(true)
    if (operation !== "sync") setTransferBusy(true)
    setMessage("")
    setConfirm(false)
    try {
      const before = operation === "sync" ? undefined : await collectClient()
      const result = await deviceRequest(
        operation === "sync"
          ? { type: "syncPhotos" }
          : {
              type: "migration",
              restore: operation === "restore",
              password,
              client: before?.client,
              highlights: getSpotlightSettings().spotlights,
            },
      )
      if (result.canceled) return
      if (result.error) {
        setMessage(t(result.error === "busy" ? "offline.busy" : "offline.error"))
        return
      }
      if (result.highlights) {
        if (result.ticket && before) await restoreClient(result, before)
        else
          jotaiStore.set(__spotlightSettingAtom, {
            ...getSpotlightSettings(),
            spotlights: result.highlights,
          })
        window.location.reload()
        return
      }
      const stats = result.stats
      if (stats)
        setMessage(
          (operation === "export" ? `${t("offline.saved")} ` : "") +
            t("offline.result", {
              saved: stats.total - stats.failed,
              total: stats.total,
              failed: stats.failed,
            }),
        )
      if (operation === "export") setPassword("")
    } catch (error) {
      setMessage(
        t(error instanceof Error && error.message === "busy" ? "offline.busy" : "offline.error"),
      )
    } finally {
      setTransferBusy(false)
      setBusy(false)
    }
  }
  const disabled = busy || password.length < 8
  return (
    <div className="max-w-md space-y-4 text-sm">
      <div className="flex items-center justify-between gap-4">
        <p className="text-text-secondary">{t("offline.auto")}</p>
        <Button disabled={busy} onClick={() => void run("sync")}>
          {t("offline.retry")}
        </Button>
      </div>
      <p className="border-t border-border pt-4">{t("offline.contents")}</p>
      <input
        type="password"
        autoComplete="new-password"
        disabled={busy}
        placeholder={t("offline.password")}
        className="w-full rounded-lg border border-border bg-fill-quaternary px-3 py-2"
        maxLength={256}
        value={password}
        onChange={(e) => {
          setPassword(e.target.value)
          setConfirm(false)
        }}
      />
      <div className="flex gap-3">
        <Button disabled={disabled} onClick={() => void run("export")}>
          {t("offline.export")}
        </Button>
        <Button disabled={disabled} variant="outline" onClick={() => setConfirm(!confirm)}>
          {t("offline.restore")}
        </Button>
      </div>
      {confirm && (
        <div className="space-y-3">
          <p className="text-red">{t("offline.warning")}</p>
          <Button disabled={disabled} onClick={() => void run("restore")}>
            {t("offline.confirm")}
          </Button>
        </div>
      )}
      <p role="status" className="text-text-secondary">
        {busy ? t("offline.working") : message}
      </p>
    </div>
  )
}
