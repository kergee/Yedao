import type { DeviceFeed } from "@follow/shared/device-rss"
import { cn } from "@follow/utils/utils"
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { searchLocalFeeds } from "~/lib/local-feed-search"

export function LocalFeedSearch({
  feeds,
  onSelect,
  onClose,
}: {
  feeds: DeviceFeed[]
  onSelect: (feed: DeviceFeed) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const listId = useId()
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const pending = t("smart.pending")
  const results = useMemo(() => searchLocalFeeds(feeds, query, pending), [feeds, query, pending])
  const active = Math.min(index, results.length - 1)
  const selected = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    selected.current?.scrollIntoView({ block: "nearest" })
  }, [active, query])

  return (
    <div className="mx-2 py-1">
      <input
        autoFocus
        type="search"
        role="combobox"
        data-testid="local-feed-search-input"
        aria-label={t("smart.search")}
        aria-expanded={!!results.length}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        aria-autocomplete="list"
        spellCheck={false}
        autoComplete="off"
        className="h-8 w-full rounded-md border border-fill-secondary bg-background px-2 text-sm text-text outline-none focus:border-accent"
        placeholder={t("smart.searchPlaceholder")}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing) return
          if (e.key === "Escape") {
            e.preventDefault()
            onClose()
          } else if (e.key === "Enter" && results[active]) {
            e.preventDefault()
            onSelect(results[active].feed)
          } else if (results.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault()
            const step = e.key === "ArrowDown" ? 1 : -1
            setIndex((active + step + results.length) % results.length)
          }
        }}
      />
      <div
        id={listId}
        role="listbox"
        aria-label={t("smart.search")}
        className="max-h-48 overflow-y-auto overscroll-contain"
      >
        {results.map(({ feed, folder, site }, i) => (
          <button
            type="button"
            tabIndex={-1}
            role="option"
            aria-selected={active === i}
            id={`${listId}-${i}`}
            key={feed.id}
            ref={active === i ? selected : undefined}
            data-testid="local-feed-search-result"
            title={[feed.title, folder, site].filter(Boolean).join("\n")}
            className={cn(
              "mt-1 block w-full rounded-md px-2 py-1 text-left hover:bg-fill-secondary",
              active === i && "bg-accent/10 text-accent",
            )}
            onClick={() => onSelect(feed)}
          >
            <span className="block truncate text-sm">{feed.title}</span>
            <span className="block truncate text-xs text-text-secondary">
              {folder}
              {site && ` · ${site}`}
            </span>
          </button>
        ))}
      </div>
      {!!query.trim() && !results.length && (
        <p role="status" className="px-2 py-2 text-xs text-text-secondary">
          {t("smart.searchEmpty")}
        </p>
      )}
    </div>
  )
}
