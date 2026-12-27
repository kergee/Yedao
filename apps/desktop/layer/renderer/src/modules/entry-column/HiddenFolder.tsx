import { Button } from "@follow/components/ui/button/index.js"
import { Input } from "@follow/components/ui/input/index.js"
import { useTitle } from "@follow/hooks"
import type { HiddenEntry, HiddenTarget } from "@follow/shared/device-rss"
import { cn } from "@follow/utils"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { HTML } from "~/components/ui/markdown/HTML"
import { useCurrentModal, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { reload, useRss } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { filterHidden, hiddenTitle, periods } from "./hidden-filter"
import type { HiddenPeriod } from "./hidden-filter"

const pageSize = 50
const noItems: HiddenEntry[] = []
const checkStyle = "size-4 shrink-0 cursor-pointer accent-accent"
const actionStyle = "shrink-0 whitespace-nowrap text-sm font-medium text-accent disabled:opacity-40"

function DeleteHidden({ targets }: { targets: HiddenTarget[] }) {
  const { dismiss } = useCurrentModal()
  const { t } = useTranslation()
  const [include, setInclude] = useState(false)
  const [busy, setBusy] = useState(false)
  const stars = targets.filter((i) => i.star).length
  const count = targets.length - (include ? 0 : stars)
  const remove = async () => {
    if (!count || busy) return
    setBusy(true)
    try {
      const result = await deviceRequest({
        type: "manageHidden",
        action: "delete",
        targets,
        includeStarred: include,
      })
      if (result.changed === undefined) {
        toast.error(t("hidden_entries.error"))
        return
      }
      await reload()
      toast.success(t("hidden_entries.deleted", { total: result.changed }))
      dismiss?.()
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p className="leading-relaxed">{t("hidden_entries.warning", { total: count })}</p>
      {stars > 0 && (
        <label className="flex items-center gap-2">
          <input
            data-testid="hidden-include-favorites"
            type="checkbox"
            className={checkStyle}
            checked={include}
            disabled={busy}
            onChange={(e) => setInclude(e.currentTarget.checked)}
          />
          {t("hidden_entries.includeStarred", { total: stars })}
        </label>
      )}
      <div className="flex justify-end gap-3">
        <Button variant="outline" disabled={busy} onClick={() => dismiss?.()}>
          {t("hidden_entries.cancel")}
        </Button>
        <Button
          data-testid="hidden-delete-confirm"
          disabled={!count || busy}
          isLoading={busy}
          buttonClassName="!bg-red"
          onClick={() => void remove()}
        >
          {t("hidden_entries.delete")} ({count})
        </Button>
      </div>
    </div>
  )
}

function HiddenPreview({
  item,
  source,
  close,
  restore,
  remove,
  busy,
}: {
  item: HiddenEntry
  source: string
  close: () => void
  restore: () => void
  remove: () => void
  busy: boolean
}) {
  const { t } = useTranslation()
  const [article, setArticle] = useState<{ body?: string; address?: string }>()
  useEffect(() => {
    let active = true
    void deviceRequest({ type: "previewHidden", id: item.id }).then((result) => {
      if (active) setArticle(result)
    })
    return () => {
      active = false
    }
  }, [item.id])
  return (
    <div className="flex h-full min-w-0 flex-1 flex-col" data-testid="hidden-preview">
      <div className="flex h-14 shrink-0 items-center gap-4 border-b px-5">
        <button
          type="button"
          className="inline-flex items-center gap-1 text-sm text-text-secondary hover:text-text"
          onClick={close}
          data-testid="hidden-close-preview"
        >
          <i className="i-mgc-left-cute-re size-4" />
          {t("hidden_entries.back")}
        </button>
        <button
          type="button"
          className={cn(actionStyle, "ml-auto")}
          onClick={restore}
          disabled={busy}
          data-testid="hidden-restore-one"
        >
          {t("hidden_entries.restore")}
        </button>
        <button
          type="button"
          className="text-sm text-red"
          onClick={remove}
          disabled={busy}
          data-testid="hidden-delete-one"
        >
          {t("hidden_entries.delete")}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <article className="mx-auto max-w-3xl select-text break-words px-6 py-8">
          <h1 className="text-2xl font-bold leading-snug">
            {hiddenTitle(item) || t("hidden_entries.untitled")}
          </h1>
          <p className="mb-7 mt-3 text-sm text-text-secondary">
            {[source, item.published ? new Date(item.published).toLocaleDateString() : ""]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {article?.body ? (
            <HTML
              as="div"
              className="prose max-w-none break-words leading-relaxed dark:prose-invert"
              baseUrl={article.address}
            >
              {article.body}
            </HTML>
          ) : (
            <p className="text-text-secondary" role="status">
              {article ? t("hidden_entries.noBody") : t("hidden_entries.loading")}
            </p>
          )}
        </article>
      </div>
    </div>
  )
}

export function HiddenFolder() {
  const { t } = useTranslation()
  useTitle(t("hidden_entries.title"))
  const { present } = useModalStack()
  const { hidden = noItems, feeds, archives } = useRss()
  const [query, setQuery] = useState("")
  const [period, setPeriod] = useState<HiddenPeriod>("all")
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [current, setCurrent] = useState("")
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [hits, setHits] = useState<{ query: string; ids?: Set<string> }>()
  const needle = query.trim().toLowerCase()
  const names = useMemo(
    () => new Map([...feeds, ...(archives ?? [])].map((f) => [f.id, f.title])),
    [feeds, archives],
  )
  useEffect(() => {
    if (!needle) return
    let active = true
    const timer = setTimeout(async () => {
      const res = await deviceRequest({ type: "searchHidden", query: needle })
      if (active)
        setHits({ query: needle, ids: res.matchingIds ? new Set(res.matchingIds) : undefined })
    }, 250)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [needle, hidden])
  const pending = !!needle && hits?.query !== needle
  const rows = useMemo(
    () =>
      filterHidden(hidden, names, period, needle, hits?.query === needle ? hits.ids : undefined),
    [hidden, names, period, needle, hits],
  )
  const selected = rows.filter((i) => chosen.has(i.id))
  const all = !!rows.length && selected.length === rows.length
  const active = rows.find((i) => i.id === current)
  const pages = Math.ceil(rows.length / pageSize)
  const index = Math.max(0, Math.min(page, pages - 1))
  function reset() {
    setPage(0)
    setCurrent("")
    setChosen(new Set())
  }
  function toggle(id: string) {
    const next = new Set(chosen)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setChosen(next)
  }
  const targets = (entries: HiddenEntry[]) =>
    entries.map(({ id, star, hiddenAt }) => ({ id, star, hiddenAt }))
  const restore = async (entries: HiddenEntry[]) => {
    if (!entries.length || busy) return
    setBusy(true)
    try {
      const res = await deviceRequest({
        type: "manageHidden",
        action: "restore",
        targets: targets(entries),
      })
      if (res.changed === undefined) {
        toast.error(t("hidden_entries.error"))
        return
      }
      await reload()
      setChosen(new Set())
      toast.success(t("hidden_entries.recovered", { total: res.changed }))
    } finally {
      setBusy(false)
    }
  }
  const remove = (entries: HiddenEntry[]) => {
    if (!entries.length || busy) return
    const batch = targets(entries)
    present({
      title: t("hidden_entries.confirm"),
      modalClassName: "w-full max-w-md",
      clickOutsideToDismiss: false,
      content: () => <DeleteHidden targets={batch} />,
    })
  }
  return (
    <div
      className="flex h-full min-w-0 flex-1 overflow-hidden @container"
      data-testid="hidden-manager"
    >
      <section
        className={cn(
          "h-full min-w-0 flex-col border-r @[740px]:flex @[740px]:w-[360px] @[740px]:shrink-0",
          active ? "hidden" : "flex w-full",
        )}
      >
        <header className="shrink-0 space-y-3 border-b px-4 pb-3 pt-3">
          <div className="flex items-center gap-2">
            <h1 className="min-w-0 flex-1 truncate text-lg font-bold">
              {t("hidden_entries.title")}
            </h1>
            <select
              data-testid="hidden-period"
              aria-label={t("hidden_entries.period")}
              className="max-w-[52%] cursor-pointer rounded-lg border bg-background px-2 py-1 text-sm"
              value={period}
              onChange={(e) => {
                setPeriod(e.currentTarget.value as HiddenPeriod)
                reset()
              }}
            >
              {periods.map((p) => (
                <option value={p} key={p}>
                  {t(`hidden_entries.${p}`)}
                </option>
              ))}
            </select>
          </div>
          <Input
            type="search"
            className="w-full"
            data-testid="hidden-search"
            aria-label={t("hidden_entries.search")}
            placeholder={t("hidden_entries.search")}
            maxLength={200}
            value={query}
            onChange={(e) => {
              setQuery(e.currentTarget.value)
              reset()
            }}
          />
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
            <label className="mr-auto flex cursor-pointer items-center gap-2">
              <input
                className={checkStyle}
                type="checkbox"
                data-testid="hidden-all"
                checked={all}
                ref={(el) => {
                  if (el) el.indeterminate = selected.length > 0 && !all
                }}
                disabled={!rows.length || pending || busy}
                onChange={() => setChosen(all ? new Set() : new Set(rows.map((i) => i.id)))}
              />
              {t("hidden_entries.allResults")} ({selected.length}/{rows.length})
            </label>
            <button
              type="button"
              data-testid="hidden-restore"
              className={actionStyle}
              disabled={!selected.length || busy || pending}
              onClick={() => void restore(selected)}
            >
              {t("hidden_entries.restore")}
            </button>
            <button
              type="button"
              data-testid="hidden-delete"
              className="text-sm text-red disabled:opacity-40"
              disabled={!selected.length || busy || pending}
              onClick={() => remove(selected)}
            >
              {t("hidden_entries.delete")}
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-1" key={`${needle}-${period}-${index}`}>
          {pending ? (
            <p className="p-4 text-sm text-text-secondary">{t("hidden_entries.loading")}</p>
          ) : needle && !hits?.ids ? (
            <p className="p-4 text-sm text-red">{t("hidden_entries.searchError")}</p>
          ) : null}
          {!rows.length && !pending && (
            <p className="p-6 text-center text-sm text-text-secondary">
              {t(hidden.length ? "hidden_entries.no_match" : "hidden_entries.empty")}
            </p>
          )}
          {rows.slice(index * pageSize, (index + 1) * pageSize).map((i) => {
            const title = hiddenTitle(i) || t("hidden_entries.untitled")
            const source = names.get(i.feedId)
            return (
              <div
                key={i.id}
                data-testid="hidden-row"
                className={cn(
                  "flex items-center gap-3 rounded-lg px-3",
                  current === i.id ? "bg-theme-item-active" : "hover:bg-theme-item-hover",
                )}
              >
                <input
                  className={checkStyle}
                  type="checkbox"
                  aria-label={title}
                  checked={chosen.has(i.id)}
                  disabled={busy}
                  onChange={() => toggle(i.id)}
                />
                <button
                  type="button"
                  onClick={() => setCurrent(i.id)}
                  className="min-w-0 flex-1 py-3 text-left"
                >
                  <div className="flex items-center gap-1 text-xs text-text-secondary">
                    {i.star > 0 && (
                      <i
                        className="i-mgc-star-cute-fi size-3.5 shrink-0 text-amber-500"
                        aria-label={t("words.starred")}
                      />
                    )}
                    <span className="truncate">{source}</span>
                    <time
                      className="ml-auto shrink-0"
                      title={new Date(i.hiddenAt).toLocaleString()}
                    >
                      {new Date(i.hiddenAt).toLocaleDateString()}
                    </time>
                  </div>
                  <div
                    className="mt-1 line-clamp-2 break-words text-sm font-medium leading-snug"
                    title={title}
                  >
                    {title}
                  </div>
                </button>
              </div>
            )
          })}
        </div>
        {pages > 1 && (
          <footer className="flex items-center justify-between border-t px-4 py-3 text-sm">
            <button
              className={actionStyle}
              data-testid="hidden-prev"
              disabled={!index}
              onClick={() => setPage(index - 1)}
            >
              {t("hidden_entries.prev")}
            </button>
            <span className="tabular-nums text-text-secondary">
              {index + 1} / {pages}
            </span>
            <button
              className={actionStyle}
              data-testid="hidden-next"
              disabled={index + 1 >= pages}
              onClick={() => setPage(index + 1)}
            >
              {t("hidden_entries.next")}
            </button>
          </footer>
        )}
      </section>
      {active ? (
        <HiddenPreview
          key={active.id}
          item={active}
          source={names.get(active.feedId) ?? ""}
          close={() => setCurrent("")}
          restore={() => void restore([active])}
          remove={() => remove([active])}
          busy={busy}
        />
      ) : (
        <div className="hidden min-w-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-text-secondary @[740px]:flex">
          <i className="i-mgc-folder-open-cute-re size-9 opacity-60" />
          {t(
            rows.length
              ? "hidden_entries.previewHint"
              : hidden.length
                ? "hidden_entries.no_match"
                : "hidden_entries.empty",
          )}
        </div>
      )}
    </div>
  )
}
