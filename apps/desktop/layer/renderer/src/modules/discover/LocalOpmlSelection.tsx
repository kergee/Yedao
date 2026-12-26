import { Button } from "@follow/components/ui/button/index.js"
import { Checkbox } from "@follow/components/ui/checkbox/index.jsx"
import { Input } from "@follow/components/ui/input/index.js"
import { ScrollArea } from "@follow/components/ui/scroll-area/index.js"
import type { OpmlRow } from "@follow/shared/device-rss"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useCurrentModal } from "~/components/ui/modal/stacked/hooks"
import { deviceRequest } from "~/lib/device-rule-settings"

const kinds = ["new", "existing", "possible", "duplicate", "invalid"] as const

export function LocalOpmlSelection({
  xml,
  rows,
  onImported,
}: {
  xml: string
  rows: OpmlRow[]
  onImported: () => void
}) {
  const { t } = useTranslation()
  const { dismiss } = useCurrentModal()
  const [search, setSearch] = useState("")
  const [selected, setSelected] = useState(
    () => new Set(rows.flatMap((row, i) => (row.status === "new" ? [i] : []))),
  )
  const query = search.trim().toLowerCase()
  const filtered = rows.flatMap((row, i) =>
    [row.title, row.address, row.folder, row.match].some((s) => s?.toLowerCase().includes(query))
      ? [i]
      : [],
  )
  const fresh = filtered.filter((i) => rows[i]!.status === "new")
  const count = fresh.filter((i) => selected.has(i)).length
  function toggle(indexes: number[], on: boolean) {
    const next = new Set(selected)
    for (const i of indexes) {
      if (on) next.add(i)
      else next.delete(i)
    }
    setSelected(next)
  }
  const save = useMutation({
    async mutationFn() {
      const { imported } = await deviceRequest({ type: "opml", xml, selected: [...selected] })
      if (imported === undefined) throw new Error("opml")
      return imported
    },
    onError: () => {
      toast.error(t("discover.import.local_failure"))
    },
    onSuccess: (added) => {
      toast.success(t("discover.import.local_success", { count: added }))
      onImported()
      dismiss()
    },
  })
  return (
    <div className="flex h-full max-w-full flex-col">
      <h3 className="mb-2 text-lg font-semibold">{t("discover.import.local_title")}</h3>
      <p className="mb-3 text-sm text-text-secondary">{t("discover.import.local_hint")}</p>
      <div className="mb-3 flex flex-wrap gap-3 rounded-lg bg-material-medium px-3 py-2 text-sm">
        {kinds.map((kind) => {
          const n = rows.filter((row) => row.status === kind).length
          return (
            n > 0 && (
              <span key={kind}>
                {t(`discover.import.local_${kind}`)} {n}
              </span>
            )
          )
        })}
      </div>
      <Input
        placeholder={t("discover.import.search_feeds_placeholder")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="w-full"
      />
      <label className="my-2 flex items-center gap-3 px-1 py-2" htmlFor="local-opml-all">
        <Checkbox
          id="local-opml-all"
          disabled={save.isPending || !fresh.length}
          checked={!!fresh.length && count === fresh.length}
          indeterminate={count > 0 && count < fresh.length}
          onCheckedChange={() => toggle(fresh, count !== fresh.length)}
        />
        <span>
          {query ? t("discover.import.select_all_filtered") : t("discover.import.select_all_feeds")}{" "}
          · {t("discover.import.local_new")} ({count}/{fresh.length})
        </span>
      </label>
      <ScrollArea.ScrollArea rootClassName="-mx-4 flex-1 px-2">
        <div className="space-y-2">
          {!filtered.length && (
            <div className="py-8 text-center text-text-secondary">
              {t("discover.import.no_feeds_found")}
            </div>
          )}
          {filtered.map((i) => {
            const row = rows[i]!
            const enabled = row.status === "new" || row.status === "possible"
            return (
              <label
                key={i}
                htmlFor={"opml-row-" + i}
                className={`flex items-center gap-3 rounded-lg border border-transparent p-3 ${enabled ? "cursor-pointer hover:bg-material-medium" : "opacity-60"} ${selected.has(i) ? "bg-material-thick" : ""}`}
              >
                <Checkbox
                  id={"opml-row-" + i}
                  checked={selected.has(i)}
                  disabled={!enabled || save.isPending}
                  onCheckedChange={() => toggle([i], !selected.has(i))}
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {row.title || t("discover.import.untitled_feed")}
                  </div>
                  <div className="truncate text-sm text-text-secondary">{row.address}</div>
                  {row.folder && (
                    <div className="mt-1 text-xs text-text-secondary">{row.folder}</div>
                  )}
                </div>
                {row.status !== "new" && (
                  <span
                    className="max-w-[40%] truncate text-sm text-text-secondary"
                    title={row.match}
                  >
                    {t(`discover.import.local_${row.status}`)}
                    {row.match && " · " + row.match}
                  </span>
                )}
              </label>
            )
          })}
        </div>
      </ScrollArea.ScrollArea>
      <div className="mt-4 flex justify-end gap-3">
        <Button variant="outline" disabled={save.isPending} onClick={dismiss}>
          {t("words.cancel", { ns: "common" })}
        </Button>
        <Button
          disabled={!selected.size || save.isPending}
          isLoading={save.isPending}
          onClick={() => save.mutate()}
        >
          {t("discover.import.local_action")} ({selected.size})
        </Button>
      </div>
    </div>
  )
}
