import { EmptyIcon } from "@follow/components/icons/empty.jsx"
import { Button } from "@follow/components/ui/button/index.js"
import { useScrollViewElement } from "@follow/components/ui/scroll-area/hooks.js"
import type { FeedViewType } from "@follow/constants"
import { useTypeScriptHappyCallback } from "@follow/hooks"
import { followFolderLevel } from "@follow/shared/device-rss"
import { shouldRenderScrollMarkReadEndSpacer } from "@follow/shared/scroll-mark-read"
import { LRUCache } from "@follow/utils/lru-cache"
import type { Range, VirtualItem, Virtualizer } from "@tanstack/react-virtual"
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual"
import type { HTMLMotionProps } from "motion/react"
import type { FC, MutableRefObject, ReactNode } from "react"
import { memo, startTransition, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { useEventCallback } from "usehooks-ts"

import { useGeneralSettingKey } from "~/atoms/settings/general"
import { m } from "~/components/common/Motion"
import { useRouteFeedId } from "~/hooks/biz/useRouteParams"
import { useRss } from "~/lib/device-rss"
import { useFeedHeaderTitle } from "~/store/feed/hooks"

import { SourceHeader, SourceHeadline } from "./components/SourceView"
import { VirtualRowItem } from "./components/VirtualRowItem"
import { EntryColumnShortcutHandler } from "./EntryColumnShortcutHandler"
import { EntryItemSkeleton } from "./EntryItemSkeleton"
import { useScrollMarkReadEndPadding } from "./hooks/useScrollMarkReadEndPadding"
import { getInitialScrollOffset, shouldApplyScrollResetSignal } from "./scroll-reset"
import type { SourceRows } from "./source-groups"

export const EntryEmptyList = ({
  ref,
  error,
  offline,
  isRetrying,
  onRetry,
  ...props
}: HTMLMotionProps<"div"> & {
  ref?: React.Ref<HTMLDivElement | null>
  error?: unknown
  /** Nothing is cached and the entries load once the browser is back online. */
  offline?: boolean
  isRetrying?: boolean
  onRetry?: () => void
}) => {
  const unreadOnly = useGeneralSettingKey("unreadOnly")
  const { t } = useTranslation()
  const level = followFolderLevel(useRouteFeedId())
  const noMembers = useRss((s) => !!level && !s.feeds.some((f) => f.followLevel === level))
  return (
    <m.div
      className="absolute -mt-6 flex size-full grow flex-col items-center justify-center gap-2 text-zinc-400"
      {...props}
      ref={ref}
    >
      {level && noMembers ? (
        <div className="flex max-w-sm -translate-y-6 flex-col items-center gap-2 px-5 text-balance text-center text-sm leading-relaxed text-text-secondary">
          <i
            className={
              level === "priority"
                ? "i-mgc-star-cute-re size-7 text-amber-500"
                : "i-mingcute-moon-line size-7"
            }
          />
          <span className="font-medium text-text">{t(`follow_level.${level}`)}</span>
          <p>{t(`follow_level.${level}_hint`)}</p>
          <p>{t("follow_level.empty", { level: t(`follow_level.${level}`) })}</p>
        </div>
      ) : error != null ? (
        <div className="flex -translate-y-6 flex-col items-center justify-center gap-3">
          <i className="i-mgc-warning-cute-re text-3xl text-red" />
          <span className="text-base">{t("entry_list.load_failed")}</span>
          {onRetry && (
            <Button variant="outline" isLoading={isRetrying} onClick={onRetry}>
              {t("retry", { ns: "common" })}
            </Button>
          )}
        </div>
      ) : offline ? (
        <div className="flex -translate-y-6 flex-col items-center justify-center gap-2">
          <i className="i-mgc-wifi-off-cute-re text-3xl" />
          <span className="text-base">{t("entry_list.offline")}</span>
        </div>
      ) : unreadOnly ? (
        <>
          <i className="i-mgc-celebrate-cute-re -mt-11 text-3xl" />
          <span className="text-base">{t("entry_list.zero_unread")}</span>
        </>
      ) : (
        <div className="flex -translate-y-6 flex-col items-center justify-center gap-2">
          <EmptyIcon className="size-[30px]" />
          <span className="text-base">{t("words.zero_items")}</span>
        </div>
      )}
    </m.div>
  )
}

export type EntryListProps = {
  syncType: "remote" | "local"
  feedId: string
  entriesIds: string[]
  view: FeedViewType

  hasNextPage: boolean
  fetchNextPage: () => void
  refetch: () => void

  groupCounts?: number[]
  sources?: SourceRows
  gap?: number

  Footer?: FC | ReactNode

  onRangeChange?: (range: Range) => void

  listRef?: MutableRefObject<Virtualizer<HTMLElement, Element> | undefined>
  appliedResetScrollSignal?: number
  onResetScrollSignalConsumed?: (signal: number) => void
  resetScrollSignal?: number
  suspendMarkRead?: boolean
}

const capacity = 3
const offsetCache = new LRUCache<string, number>(capacity)
const measurementsCache = new LRUCache<string, VirtualItem[]>(capacity)
// Prevent scroll list move when press up/down key, the up/down key should be taken over by the shortcut key we defined.
const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault()
  }
}
export const EntryList: FC<EntryListProps> = memo(
  ({
    feedId,
    view,
    entriesIds,
    fetchNextPage,
    refetch,
    hasNextPage,
    groupCounts,
    sources,
    Footer,
    listRef,
    onRangeChange,
    gap,
    syncType,
    appliedResetScrollSignal,
    onResetScrollSignalConsumed,
    resetScrollSignal,
  }) => {
    const scrollRef = useScrollViewElement()
    const { t } = useTranslation()
    const hasEndSpacer = shouldRenderScrollMarkReadEndSpacer({
      entryCount: entriesIds.length,
      hasNextPage,
    })
    const endSpacerHeight = useScrollMarkReadEndPadding(scrollRef, hasEndSpacer && !sources)

    const stickyIndexes = useMemo(
      () =>
        groupCounts
          ? groupCounts.reduce(
              (acc, count, index) => {
                acc[index + 1] = acc[index]! + count
                return acc
              },
              [0],
            )
          : [],
      [groupCounts],
    )

    const cacheKey = `${view}-${feedId}${sources ? "-sources" : ""}`
    // Stable keys let the virtualizer reuse measurements when a source expands.
    const sourceKeys = useMemo(
      () =>
        sources
          ? {
              getItemKey: (index: number) => entriesIds[index] ?? "source-footer",
            }
          : {},
      [sources, entriesIds],
    )
    const isResetScrollPending = shouldApplyScrollResetSignal({
      resetSignal: resetScrollSignal,
      appliedResetSignal: appliedResetScrollSignal,
    })
    const rowVirtualizer = useVirtualizer({
      count: entriesIds.length + 1,
      estimateSize: (index) => (sources ? (sources.headings.has(index) ? 84 : 48) : 112),
      ...sourceKeys,
      overscan: 5,
      gap,
      getScrollElement: () => scrollRef,
      initialOffset: getInitialScrollOffset({
        cachedOffset: offsetCache.get(cacheKey),
        resetSignal: resetScrollSignal,
        appliedResetSignal: appliedResetScrollSignal,
      }),
      initialMeasurementsCache: sources ? [] : (measurementsCache.get(cacheKey) ?? []),
      onChange: useTypeScriptHappyCallback(
        (virtualizer: Virtualizer<HTMLElement, Element>) => {
          if (!virtualizer.isScrolling) {
            if (!sources) measurementsCache.put(cacheKey, virtualizer.measurementsCache)
            offsetCache.put(cacheKey, virtualizer.scrollOffset ?? 0)
          }

          onRangeChange?.(virtualizer.range as Range)
        },
        [cacheKey, onRangeChange, sources],
      ),
      rangeExtractor: useTypeScriptHappyCallback(
        (range: Range) => {
          if (sources) return defaultRangeExtractor(range)
          activeStickyIndexRef.current =
            [...stickyIndexes].reverse().find((index) => range.startIndex >= index) ?? 0

          const next = new Set([activeStickyIndexRef.current, ...defaultRangeExtractor(range)])

          return [...next].sort((a, b) => a - b)
        },
        [stickyIndexes, sources],
      ),
    })

    useEffect(() => {
      if (!listRef) return
      listRef.current = rowVirtualizer
    }, [rowVirtualizer, listRef])

    useLayoutEffect(() => {
      if (!scrollRef) return
      if (!isResetScrollPending) return
      if (resetScrollSignal === undefined) return

      rowVirtualizer.scrollToOffset(0)
      scrollRef.scrollTop = 0
      scrollRef.scrollLeft = 0
      offsetCache.put(cacheKey, 0)
      onResetScrollSignalConsumed?.(resetScrollSignal)
    }, [
      cacheKey,
      isResetScrollPending,
      onResetScrollSignalConsumed,
      resetScrollSignal,
      rowVirtualizer,
      scrollRef,
    ])

    const handleScrollTo = useEventCallback((index: number) => {
      rowVirtualizer.scrollToIndex(index)
    })

    const activeStickyIndexRef = useRef(0)
    const checkIsActiveSticky = (index: number) => activeStickyIndexRef.current === index
    const checkIsStickyItem = (index: number) => stickyIndexes.includes(index)

    const virtualItems = rowVirtualizer.getVirtualItems()
    useEffect(() => {
      const lastItem = virtualItems.at(-1)

      if (!lastItem) {
        return
      }

      const isPlaceholderRow = lastItem.index === entriesIds.length

      // Many pages can belong to one collapsed feed. Never fetch them all in a loop.
      if (isPlaceholderRow && hasNextPage && !sources) {
        fetchNextPage()
      }
    }, [entriesIds.length, fetchNextPage, hasNextPage, virtualItems, syncType, sources])

    const [isScrollTop, setIsScrollTop] = useState(true)

    useEffect(() => {
      const $scrollRef = scrollRef
      if (!$scrollRef) return
      const handleScroll = () => {
        setIsScrollTop($scrollRef.scrollTop <= 0)
      }
      $scrollRef.addEventListener("scroll", handleScroll)

      return () => {
        $scrollRef.removeEventListener("scroll", handleScroll)
      }
    }, [scrollRef])

    const [ready, setReady] = useState(false)

    useEffect(() => {
      startTransition(() => {
        setReady(true)
      })
    }, [])

    const currentFeedTitle = useFeedHeaderTitle()!

    return (
      <>
        <div
          onKeyDown={handleKeyDown}
          className={"relative w-full select-none"}
          style={{
            height: `${rowVirtualizer.getTotalSize() + endSpacerHeight}px`,
          }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualRow) => {
            if (!ready) return null
            // Last placeholder row
            const isLoaderRow = virtualRow.index === entriesIds.length

            const transform = `translateY(${virtualRow.start}px)`
            if (isLoaderRow) {
              const Content =
                sources && hasNextPage ? (
                  <div
                    className="flex justify-center py-4"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <Button variant="outline" onClick={fetchNextPage}>
                      {t("source_view.load_more")}
                    </Button>
                  </div>
                ) : hasNextPage ? (
                  <EntryItemSkeleton view={view} count={6} />
                ) : Footer ? (
                  typeof Footer === "function" ? (
                    <Footer />
                  ) : (
                    Footer
                  )
                ) : null

              return (
                <div
                  ref={rowVirtualizer.measureElement}
                  className="absolute left-0 top-0 w-full will-change-transform"
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  style={{
                    transform,
                  }}
                >
                  {Content}
                </div>
              )
            }
            if (sources) {
              const heading = sources.headings.get(virtualRow.index)
              return (
                <div
                  ref={rowVirtualizer.measureElement}
                  className="absolute left-0 top-0 w-full will-change-transform"
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  style={{ transform }}
                >
                  {heading && (
                    <SourceHeader heading={heading} toggle={sources.toggle} view={view} />
                  )}
                  <SourceHeadline
                    entryId={entriesIds[virtualRow.index]!}
                    view={view}
                    first={virtualRow.index === 0}
                  />
                </div>
              )
            }
            const isStickyItem = checkIsStickyItem(virtualRow.index)
            const isActiveStickyItem = !isScrollTop && checkIsActiveSticky(virtualRow.index)
            return (
              <VirtualRowItem
                key={virtualRow.key}
                virtualRowKey={virtualRow.key}
                entriesIds={entriesIds}
                virtualRowIndex={virtualRow.index}
                view={view}
                transform={transform}
                isStickyItem={isStickyItem}
                isActiveStickyItem={isActiveStickyItem}
                measureElement={rowVirtualizer.measureElement}
                currentFeedTitle={currentFeedTitle}
              />
            )
          })}
        </div>

        <EntryColumnShortcutHandler
          refetch={refetch}
          data={entriesIds}
          handleScrollTo={handleScrollTo}
        />
      </>
    )
  },
)
