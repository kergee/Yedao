import { FeedViewType } from "@follow/constants"
import { isDeviceId } from "@follow/shared/device-rss"
import { useIsEntryStarred } from "@follow/store/collection/hooks"
import { useEntry } from "@follow/store/entry/hooks"
import { useFeedById } from "@follow/store/feed/hooks"
import { useInboxById } from "@follow/store/inbox/hooks"
import { stopPropagation } from "@follow/utils/dom"
import { cn } from "@follow/utils/utils"
import { useSetAtom } from "jotai"
import { useTranslation } from "react-i18next"

import { RelativeTime } from "~/components/ui/datetime"
import { useNavigateEntry } from "~/hooks/biz/useNavigateEntry"
import { FeedIcon } from "~/modules/feed/feed-icon"
import { getPreferredTitle } from "~/store/feed/hooks"

import { aiTimelineEnabledAtom } from "../atoms/ai-timeline"
import { bySourceAtom, useSourceMode } from "../atoms/source-view"
import { EntryItemWrapper } from "../layouts/EntryItemWrapper"
import type { SourceHeading } from "../source-groups"
import { StarIcon } from "../star-icon"
import { readableContentMaxWidth } from "../styles"
import { EntryTranslation } from "../translation"

export function SourceViewSwitch() {
  const { t } = useTranslation()
  const { available, grouped } = useSourceMode()
  const setBySource = useSetAtom(bySourceAtom)
  const setAi = useSetAtom(aiTimelineEnabledAtom)
  if (!available) return null

  return (
    <div className={cn(readableContentMaxWidth, "w-full shrink-0 pb-2")} onClick={stopPropagation}>
      <div className="flex rounded-lg bg-fill-tertiary p-0.5">
        {[false, true].map((bySource) => (
          <button
            key={String(bySource)}
            type="button"
            aria-pressed={bySource === grouped}
            className="flex h-7 min-w-0 flex-1 cursor-button items-center justify-center gap-1.5 rounded-md text-xs font-medium text-text-secondary transition-colors hover:text-text aria-pressed:bg-background aria-pressed:text-text aria-pressed:shadow-sm"
            title={bySource ? t("source_view.hint") : undefined}
            onClick={() => {
              if (bySource === grouped) return
              if (bySource) setAi(false)
              setBySource(bySource)
            }}
          >
            <i className={bySource ? "i-mgc-folder-open-cute-re" : "i-mgc-time-cute-re"} />
            {bySource ? t("source_view.by_source") : t("source_view.timeline")}
          </button>
        ))}
      </div>
    </div>
  )
}

export function SourceHeader({
  heading,
  toggle,
  view,
}: {
  heading: SourceHeading
  toggle: (id: string) => void
  view: FeedViewType
}) {
  const { t } = useTranslation()
  const { feedId, inboxId, latest, expanded, expandable } = heading
  const feed = useFeedById(feedId)
  const inbox = useInboxById(inboxId)
  const target = inbox || feed
  const navigate = useNavigateEntry()
  const name = getPreferredTitle(target) || inboxId || t("source_view.unknown")
  return (
    <div
      className={cn(
        readableContentMaxWidth,
        "flex items-center gap-2 border-t border-border/60 pb-1 pt-3 text-xs",
      )}
      onClick={stopPropagation}
      data-source-group={heading.key}
    >
      <button
        type="button"
        className="flex min-w-0 cursor-button items-center gap-2 text-sm font-semibold text-text hover:text-accent"
        title={name}
        disabled={!feedId && !inboxId}
        onClick={() =>
          navigate({
            view: isDeviceId(feedId) ? FeedViewType.Articles : view,
            feedId,
            inboxId,
            entryId: null,
          })
        }
      >
        {target && <FeedIcon target={target} size={18} fallback />}
        {heading.priority && (
          <i
            className="i-mgc-star-cute-fi size-3.5 shrink-0 text-amber-500"
            title={t("follow_level.priority")}
          />
        )}
        <span className="truncate">{name}</span>
      </button>
      {latest > 0 && (
        <span className="shrink-0 text-[11px] text-text-secondary">
          <RelativeTime date={new Date(latest)} />
        </span>
      )}
      {expandable && (
        <button
          type="button"
          aria-expanded={expanded}
          className="ml-auto flex shrink-0 cursor-button items-center gap-0.5 rounded px-1 py-0.5 text-accent hover:bg-accent/10"
          onClick={() => toggle(heading.key)}
        >
          {expanded ? t("source_view.collapse") : t("source_view.expand")}
          <i className={cn("i-mgc-right-cute-re size-3", expanded ? "-rotate-90" : "rotate-90")} />
        </button>
      )}
    </div>
  )
}

export function SourceHeadline({
  entryId,
  view,
  first,
}: {
  entryId: string
  view: FeedViewType
  first: boolean
}) {
  const entry = useEntry(entryId, ({ title, description, read, url }) => ({
    title,
    description,
    read,
    url,
  }))
  const starred = useIsEntryStarred(entryId)
  if (!entry) return null
  const title = entry.title || entry.description || entry.url
  return (
    <EntryItemWrapper
      entryId={entryId}
      view={view}
      isFirstItem={first}
      itemClassName={readableContentMaxWidth}
    >
      <div
        className={cn(
          "flex items-start gap-2 py-2 text-sm leading-snug",
          entry.read ? "text-text-secondary" : "text-text",
        )}
      >
        <span
          className={cn("ml-1.5 mt-1.5 size-1.5 shrink-0 rounded-full", !entry.read && "bg-accent")}
        />
        <div className="line-clamp-2 min-w-0 flex-1 break-words" title={title || undefined}>
          <EntryTranslation source={title} />
        </div>
        {starred && <StarIcon className="shrink-0" />}
      </div>
    </EntryItemWrapper>
  )
}
