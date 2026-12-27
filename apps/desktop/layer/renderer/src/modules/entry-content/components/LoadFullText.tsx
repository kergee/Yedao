import { entryActions } from "@follow/store/entry/store"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { deviceRequest } from "~/lib/device-rule-settings"

export function LoadFullText({ entryId, url }: { entryId: string; url: string }) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  async function load() {
    if (loading) return
    setLoading(true)
    setError("")
    try {
      const result = await deviceRequest({ type: "loadFullText", id: entryId })
      if (result.body) {
        entryActions.updateEntryContentInSession({ entryId, content: result.body })
        return
      }
      setError(
        result.reason === "network" || result.reason === "timeout"
          ? t("clip.network")
          : result.reason === "xArticle"
            ? t("clip.xArticle")
            : t("entry_content.full_text_failed"),
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="my-5 text-sm">
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          data-testid="load-local-full-text"
          onClick={load}
          disabled={loading}
          aria-busy={loading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-accent/10 px-3 py-1.5 font-medium text-accent hover:bg-accent/20 disabled:opacity-60 print:hidden"
        >
          <i
            className={loading ? "i-mgc-loading-3-cute-re animate-spin" : "i-mgc-book-6-cute-re"}
          />
          {loading ? t("clip.loading") : t("entry_content.load_full_text")}
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="whitespace-nowrap py-1.5 font-medium text-accent hover:underline print:hidden"
        >
          {t("entry_content.open_original")} ↗
        </a>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-text-secondary print:hidden">
          {error}
        </p>
      )}
    </div>
  )
}
