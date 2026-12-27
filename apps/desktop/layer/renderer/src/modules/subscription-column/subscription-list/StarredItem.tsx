import { FeedViewType } from "@follow/constants"
import { IN_ELECTRON } from "@follow/shared/constants"
import { HIDDEN_FOLDER, isSavedClip, WEB_CLIP_FOLDER } from "@follow/shared/device-rss"
import { cn } from "@follow/utils"
import { memo } from "react"
import { useTranslation } from "react-i18next"

import { FEED_COLLECTION_LIST } from "~/constants"
import { useNavigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useRouteFeedId } from "~/hooks/biz/useRouteParams"
import { useRss } from "~/lib/device-rss"

import { feedColumnStyles } from "../styles"

export const StarredItem = memo(({ view }: { view: number }) => {
  const feedId = useRouteFeedId()
  const navigateEntry = useNavigateEntry()
  const { t } = useTranslation()

  return (
    <>
      <div
        data-sub={FEED_COLLECTION_LIST}
        data-active={feedId === FEED_COLLECTION_LIST}
        className={cn(
          "mt-1 flex h-8 w-full shrink-0 cursor-menu items-center gap-2 rounded-md px-2.5",
          feedColumnStyles.item,
        )}
        onClick={(e) => {
          e.stopPropagation()
          if (view !== undefined) {
            navigateEntry({
              entryId: null,
              feedId: FEED_COLLECTION_LIST,
              view,
            })
          }
        }}
      >
        <i className="i-mgc-star-cute-fi size-4 -translate-y-px text-amber-500" />
        {t(IN_ELECTRON ? "device_menu.localFavorites" : "words.starred")}
      </div>
      {IN_ELECTRON && (view === FeedViewType.Articles || view === FeedViewType.All) && (
        <>
          <SavedFolder
            active={feedId === WEB_CLIP_FOLDER}
            open={() => navigateEntry({ entryId: null, feedId: WEB_CLIP_FOLDER, view })}
          />
          <SavedFolder
            hidden
            active={feedId === HIDDEN_FOLDER}
            open={() =>
              navigateEntry({ entryId: null, feedId: HIDDEN_FOLDER, view: FeedViewType.Articles })
            }
          />
        </>
      )}
    </>
  )
})
StarredItem.displayName = "StarredItem"

function SavedFolder({
  active,
  open,
  hidden = false,
}: {
  active: boolean
  open: () => void
  hidden?: boolean
}) {
  const { t } = useTranslation()
  const count = useRss((state) =>
    hidden
      ? (state.hidden?.length ?? 0)
      : state.items.reduce((n, item) => n + Number(isSavedClip(item)), 0),
  )
  return (
    <button
      type="button"
      data-testid={hidden ? "hidden-folder" : "clip-folder"}
      data-sub={hidden ? HIDDEN_FOLDER : WEB_CLIP_FOLDER}
      data-active={active}
      className={cn(
        "flex h-8 w-full shrink-0 cursor-menu items-center gap-2 rounded-md px-2.5",
        feedColumnStyles.item,
      )}
      onClick={(event) => {
        event.stopPropagation()
        open()
      }}
    >
      {hidden ? (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-4 shrink-0 text-text-secondary"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 3l18 18M6 6.8A18 18 0 0 0 2 12s3.8 7 10 7c1.7 0 3.2-.5 4.6-1.2M10 5.2 12 5c6.2 0 10 7 10 7s-.8 1.6-2.5 3.3M10 10a3 3 0 0 0 4 4" />
        </svg>
      ) : (
        <i className="i-mgc-folder-open-cute-re size-4 shrink-0 text-amber-500" />
      )}
      <span className="truncate">{t(hidden ? "hidden_entries.folder" : "clip.folder")}</span>
      <span className="ml-auto text-xs tabular-nums text-text-tertiary">{count}</span>
    </button>
  )
}
