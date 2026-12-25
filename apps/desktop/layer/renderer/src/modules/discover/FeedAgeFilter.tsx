import { cn } from "@follow/utils/utils"
import { useTranslation } from "react-i18next"

import { useRss } from "~/lib/device-rss"
import { filters, matchesAge, useAgeFilter } from "~/lib/feed-age"

export function FeedAgeFilter({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const feeds = useRss((s) => s.feeds)
  const { filter } = useAgeFilter()
  if (!feeds.length) return null
  return (
    <div className="space-y-2 text-left text-xs">
      <div className="font-medium">{t("feed_care.age")}</div>
      <div className={cn("grid gap-1.5", compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4")}>
        {filters.map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={filter === value}
            data-testid={`age-${value}`}
            className={cn(
              "flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 tabular-nums",
              filter === value
                ? "border-accent bg-accent/5 text-accent"
                : "border-border hover:bg-fill-tertiary",
            )}
            onClick={() => useAgeFilter.setState({ filter: value })}
          >
            {t(`feed_care.${value}`)}{" "}
            <span className="opacity-70">{feeds.filter((f) => matchesAge(f, value)).length}</span>
          </button>
        ))}
      </div>
      <p className="text-[11px] text-text-tertiary">{t("feed_care.checkAge")}</p>
    </div>
  )
}
