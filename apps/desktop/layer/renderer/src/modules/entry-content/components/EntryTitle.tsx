import type { DeviceItem } from "@follow/shared/device-rss"
import { isSavedClip } from "@follow/shared/device-rss"
import { useEntry } from "@follow/store/entry/hooks"
import { useFeedById } from "@follow/store/feed/hooks"
import { useInboxById } from "@follow/store/inbox/hooks"
import { cn, formatEstimatedMins, formatTimeToSeconds } from "@follow/utils"
import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { useShallow } from "zustand/shallow"

import { useShowAITranslation } from "~/atoms/ai-translation"
import { useActionLanguage } from "~/atoms/settings/general"
import { useUISettingKey } from "~/atoms/settings/ui"
import { RelativeTime } from "~/components/ui/datetime"
import { useNavigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useFeedSafeUrl } from "~/hooks/common/useFeedSafeUrl"
import { useTitleCaseIfEnglish } from "~/hooks/common/useTitleCaseIfEnglish"
import { useEntryTranslation } from "~/lib/article-ai"
import { useDeviceFlags } from "~/lib/device-rule-settings"
import { ClipPhotoProgress } from "~/modules/discover/ClipPhotoProgress"
import { useDeviceMenu } from "~/modules/discover/DeviceMenu"
import type { FeedIconEntry } from "~/modules/feed/feed-icon"
import { FeedIcon } from "~/modules/feed/feed-icon"
import { getPreferredTitle } from "~/store/feed/hooks"

import { EntryTranslation } from "../../entry-column/translation"
import { EntryReadHistory } from "./entry-read-history"

const ClipTitleButton = ({ clip }: { clip: DeviceItem }) => {
  const { t } = useTranslation()
  const { renameClip } = useDeviceMenu()
  return (
    <button
      type="button"
      aria-label={t("clip.rename")}
      title={t("clip.rename")}
      data-testid="edit-clip-title"
      className="mt-1.5 flex size-7 shrink-0 items-center justify-center rounded-md text-text-secondary opacity-0 transition-opacity hover:bg-fill-secondary hover:text-accent focus-visible:opacity-100 group-hover/title:opacity-100 print:hidden"
      onClick={() => renameClip(clip)}
    >
      <i className="i-mgc-edit-cute-re size-4" />
    </button>
  )
}

interface EntryLinkProps {
  entryId: string
  compact?: boolean
  containerClassName?: string
  noRecentReader?: boolean
}

export const EntryTitle = ({
  entryId,
  compact,
  containerClassName,
  noRecentReader,
}: EntryLinkProps) => {
  const { t } = useTranslation("common")
  const entry = useEntry(
    entryId,
    useShallow((state) => {
      /// keep-sorted
      const { author, authorAvatar, authorUrl, feedId, inboxHandle, language, publishedAt, title } =
        state

      const attachments = state.attachments || []
      const { duration_in_seconds } =
        attachments?.find((attachment) => attachment.duration_in_seconds) ?? {}
      const seconds = duration_in_seconds ? formatTimeToSeconds(duration_in_seconds) : undefined
      const estimatedMins = seconds ? Math.floor(seconds / 60) : undefined

      const media = state.media || []
      const firstPhoto = media.find((a) => a.type === "photo")
      const firstPhotoUrl = firstPhoto?.url

      /// keep-sorted
      return {
        author,
        authorAvatar,
        authorUrl,
        estimatedMins,
        feedId,
        firstPhotoUrl,
        inboxId: inboxHandle,
        language,
        publishedAt,
        title,
      }
    }),
  )

  const clip = useDeviceFlags((state) => {
    const item = state.items.get(entryId)
    return item && isSavedClip(item) ? item : undefined
  })
  const hideRecentReader = useUISettingKey("hideRecentReader")

  const feed = useFeedById(entry?.feedId)
  const inbox = useInboxById(entry?.inboxId)
  const populatedFullHref = useFeedSafeUrl(entryId)
  const enableTranslation = useShowAITranslation(undefined, entryId)
  const actionLanguage = useActionLanguage()
  const translation = useEntryTranslation({
    entryId,
    language: actionLanguage,
    enabled: enableTranslation,
  })

  const titleCaseIfEnglish = useTitleCaseIfEnglish()

  const navigateEntry = useNavigateEntry()

  const iconEntry: FeedIconEntry = useMemo(
    () => ({
      firstPhotoUrl: entry?.firstPhotoUrl,
      authorAvatar: entry?.authorAvatar,
    }),
    [entry?.firstPhotoUrl, entry?.authorAvatar],
  )

  const titleEntry = useMemo(
    () => ({
      authorUrl: entry?.authorUrl,
    }),
    [entry?.authorUrl],
  )

  const LinkTarget = populatedFullHref ? "a" : "span"
  const linkProps = populatedFullHref
    ? { href: populatedFullHref, target: "_blank", rel: "noopener noreferrer" }
    : {}
  if (!entry) return null

  return compact ? (
    <div className="-mx-6 flex cursor-button items-center gap-2 rounded-lg p-6 transition-colors @sm:-mx-3 @sm:p-3">
      <FeedIcon fallback target={feed || inbox} entry={iconEntry} size={50} />
      <div className="leading-6">
        <div className="flex items-center gap-1 text-base font-semibold">
          <span>{entry.author || feed?.title || inbox?.title}</span>
        </div>
        <div className="text-zinc-500">
          <RelativeTime date={entry.publishedAt} />
        </div>
      </div>
    </div>
  ) : (
    <div className={cn("group relative block min-w-0", containerClassName)}>
      <div className="flex flex-col gap-3">
        <div className={clip ? "group/title flex min-w-0 items-start gap-2" : "contents"}>
          <LinkTarget
            {...linkProps}
            className={cn(
              "inline-block min-w-0 cursor-link select-text break-words text-[1.7rem] font-bold leading-normal duration-200",
              populatedFullHref
                ? "cursor-link hover:multi-[scale-[1.01];opacity-95]"
                : "cursor-default",
            )}
          >
            <EntryTranslation
              source={titleCaseIfEnglish(entry.title ?? "", entry.language)}
              target={titleCaseIfEnglish(translation?.title ?? "", actionLanguage)}
              className="autospace-normal inline-block select-text hyphens-auto text-text duration-200"
              inline={false}
            />
          </LinkTarget>
          {clip && <ClipTitleButton clip={clip} />}
        </div>

        {clip && <ClipPhotoProgress id={clip.id} key={clip.id} reader />}
        {/* Meta Information with improved layout */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-4 text-text-secondary [&>div:hover]:multi-[text-text] [&>div]:transition-colors">
            <div
              className="flex items-center text-xs font-medium"
              onClick={() =>
                navigateEntry({
                  feedId: feed?.id,
                })
              }
            >
              <FeedIcon fallback target={feed || inbox} entry={iconEntry} size={16} />
              {getPreferredTitle(feed || inbox, titleEntry)}
            </div>

            {entry.author && (
              <div className="flex items-center gap-1.5">
                <i className="i-mgc-user-3-cute-re text-base" />
                {entry.authorUrl ? (
                  <a
                    href={entry.authorUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium transition-colors hover:text-text"
                  >
                    {entry.author}
                  </a>
                ) : (
                  <span className="text-xs font-medium">{entry.author}</span>
                )}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <i className="i-mgc-calendar-time-add-cute-re text-base" />
              <span className="text-xs tabular-nums">
                <RelativeTime date={entry.publishedAt} />
              </span>
            </div>

            {entry.estimatedMins !== undefined && (
              <div className="flex items-center gap-1.5">
                <i className="i-mgc-time-cute-re text-base" />
                <span className="text-xs tabular-nums">
                  {formatEstimatedMins(entry.estimatedMins, (unit, values) =>
                    t(`time.duration.${unit}`, values),
                  )}
                </span>
              </div>
            )}
          </div>
        </div>
        {/* Recent Readers */}
        {!noRecentReader && !hideRecentReader && <EntryReadHistory entryId={entryId} />}
      </div>
    </div>
  )
}
