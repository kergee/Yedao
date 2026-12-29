import { Spring } from "@follow/components/constants/spring.js"
import { Button, MotionButtonBase } from "@follow/components/ui/button/index.js"
import { Checkbox } from "@follow/components/ui/checkbox/index.js"
import { Divider } from "@follow/components/ui/divider/index.js"
import { LoadingCircle } from "@follow/components/ui/loading/index.jsx"
import { RSSHubLogo } from "@follow/components/ui/platform-icon/icons.js"
import { useScrollViewElement } from "@follow/components/ui/scroll-area/hooks.js"
import { ScrollArea } from "@follow/components/ui/scroll-area/index.js"
import { ResponsiveSelect } from "@follow/components/ui/select/responsive.js"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@follow/components/ui/table/index.jsx"
import {
  Tooltip,
  TooltipContent,
  TooltipPortal,
  TooltipTrigger,
} from "@follow/components/ui/tooltip/index.js"
import { EllipsisHorizontalTextWithTooltip } from "@follow/components/ui/typography/index.js"
import { getView, getViewList } from "@follow/constants"
import { IN_ELECTRON } from "@follow/shared/constants"
import { getFeedById } from "@follow/store/feed/getter"
import { useFeedById, usePrefetchFeedAnalytics } from "@follow/store/feed/hooks"
import { getSubscriptionByFeedId } from "@follow/store/subscription/getter"
import {
  useAllFeedSubscriptionIds,
  useSubscriptionByFeedId,
} from "@follow/store/subscription/hooks"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { clsx, formatNumber, sortByAlphabet } from "@follow/utils/utils"
import { useVirtualizer } from "@tanstack/react-virtual"
import { AnimatePresence, m } from "motion/react"
import type { FC } from "react"
import { memo, useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import { useIsInMASReview } from "~/atoms/server-configs"
import { RelativeDay } from "~/components/ui/datetime"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu/dropdown-menu"
import { useDialog } from "~/components/ui/modal/stacked/hooks"
import { useBatchUpdateSubscription } from "~/hooks/biz/useSubscriptionActions"
import { useAuthQuery } from "~/hooks/common"
import { useRss, useRssCommands } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { matchesAge, useAgeFilter } from "~/lib/feed-age"
import { setAutoDiscovery, useCandidates } from "~/lib/feed-discovery"
import { UrlBuilder } from "~/lib/url-builder"
import { FeedAgeFilter } from "~/modules/discover/FeedAgeFilter"
import { FeedIcon } from "~/modules/feed/feed-icon"
import { useConfirmUnsubscribeSubscriptionModal } from "~/modules/modal/hooks/useConfirmUnsubscribeSubscriptionModal"
import { SettingModalContentPortal } from "~/modules/settings/modal/layout"
import { Queries } from "~/queries"

import { Failure, FeedMaintenance } from "./FeedMaintenance"

type SortField = "name" | "view" | "date" | "subscriptionCount" | "updatesPerWeek"
type SortDirection = "asc" | "desc"
type FeedFilter = "all" | "rsshub"

export const SettingFeeds = () => {
  const inMas = useIsInMASReview()
  const account = useIsLoggedIn() || !IN_ELECTRON
  return (
    <div className="space-y-4 pb-8">
      {IN_ELECTRON && <HubBackup />}
      {IN_ELECTRON && <DeviceFeeds showEmpty={!account} />}
      {account && <SubscriptionFeedsSection />}
      {account && !inMas && <FeedClaimedSection />}
    </div>
  )
}

function DeviceFeeds({ showEmpty }: { showEmpty: boolean }) {
  const { t } = useTranslation()
  const feeds = useRss((state) => state.feeds)
  const { run, busy } = useRssCommands()
  const [active, setActive] = useState("")
  const loggedIn = useIsLoggedIn()
  const { filter } = useAgeFilter()
  const { enabled, results } = useCandidates()
  const filtered = feeds.filter((f) => matchesAge(f, filter))
  if (!showEmpty && !feeds.length) return null
  return (
    <section data-testid="device-feed-settings" className="mt-4 space-y-3">
      <h3 className="text-sm font-semibold text-text-secondary">
        {t("device_rss.sources")} · {feeds.length}
      </h3>
      {!feeds.length && <p className="text-sm text-text-secondary">{t("device_rss.empty")}</p>}
      <FeedAgeFilter />
      {loggedIn && !!feeds.length && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setAutoDiscovery(e.target.checked)}
          />
          {t("feed_care.auto")}
        </label>
      )}
      {!!feeds.length && !filtered.length && (
        <p className="text-sm text-text-secondary">{t("feed_care.emptyFilter")}</p>
      )}
      {filtered.map((feed) => (
        <div
          key={feed.id}
          className="space-y-3 rounded-xl border border-fill-secondary p-3 text-sm"
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-36 flex-1">
              <p className="truncate font-medium">{feed.title}</p>
              <p className="truncate text-xs text-text-secondary">
                {t(feed.home.startsWith("rsshub:") ? "device_rss.via_folo" : "device_rss.via_url")}{" "}
                · {feed.home}
                {feed.category && <span> · {feed.category}</span>}
              </p>
              <p className="text-xs text-text-secondary">
                {feed.latest
                  ? `${t("feed_care.latest")} · ${new Date(feed.latest).toLocaleDateString()}`
                  : !feed.failed && t("feed_care.unknown")}
                {feed.archivePath && (
                  <span className={feed.archiveReason ? "ml-1 text-orange" : "ml-1 text-accent"}>
                    {t("feed_care.archive")}
                    {feed.archiveReason ? " !" : ""}
                  </span>
                )}
                {!!feed.paused && <span className="ml-1 text-orange">{t("feed_care.paused")}</span>}
                {feed.followLevel && feed.followLevel !== "normal" && (
                  <span className="ml-1 text-accent">{t(`follow_level.${feed.followLevel}`)}</span>
                )}
              </p>
              {!!feed.failed && (
                <p className="text-xs text-orange">
                  <Failure
                    reason={feed.reason ?? (feed.home.startsWith("rsshub:") ? "hub" : null)}
                  />
                </p>
              )}
            </div>
            <button
              type="button"
              data-testid="pause-feed"
              disabled={busy}
              className="text-accent"
              onClick={() => void run({ type: "pause", id: feed.id, paused: !feed.paused })}
            >
              {t(feed.paused ? "feed_care.resume" : "feed_care.pause")}
            </button>
            <button
              type="button"
              disabled={busy || !!feed.paused}
              className="text-accent disabled:opacity-40"
              onClick={() => void run({ type: "refresh", id: feed.id })}
            >
              {t("entry_list_header.refresh")}
            </button>
            <button
              type="button"
              data-testid="maintain-feed"
              className="text-accent"
              aria-expanded={active === feed.id}
              onClick={() => setActive(active === feed.id ? "" : feed.id)}
            >
              {t(active === feed.id ? "feed_care.collapse" : "feed_care.manage")}
              {!!results[feed.id]?.length &&
                !!feed.failed &&
                loggedIn &&
                ` · ${results[feed.id]!.length}`}
            </button>
            <button
              type="button"
              disabled={busy}
              className="text-text-secondary hover:text-red"
              onClick={() => {
                if (window.confirm(t("device_rss.confirm", { name: feed.title })))
                  void run({ type: "remove", id: feed.id })
              }}
            >
              {t("device_rss.remove")}
            </button>
          </div>
          {active === feed.id && <FeedMaintenance feed={feed} />}
        </div>
      ))}
    </section>
  )
}

// In a narrow table the subscription date gives up its column so the names stay readable
const GRID_COLS_CLASSNAME =
  "grid-cols-[30px_auto_100px_150px_60px_60px] @max-[640px]:grid-cols-[30px_auto_100px_60px_60px]"
const DATE_COLUMN_CLASSNAME = "@max-[640px]:hidden"

const SubscriptionFeedsSection = () => {
  const { t } = useTranslation("settings")
  const allFeeds = useAllFeedSubscriptionIds()
  const [selectedFeeds, setSelectedFeeds] = useState<Set<string>>(() => new Set())
  const [sortField, setSortField] = useState<SortField>("name")
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc")
  const [filter, setFilter] = useState<FeedFilter>("all")

  // Calculate RSSHub feeds count
  const rsshubFeedsCount = useMemo(() => {
    return allFeeds.filter((feedId) => {
      const feed = getFeedById(feedId)
      return Boolean(feed?.url?.startsWith("rsshub://"))
    }).length
  }, [allFeeds])

  // Filter feeds based on selected filter
  const filteredFeeds = useMemo(() => {
    if (filter === "all") {
      return allFeeds
    }
    return allFeeds.filter((feedId) => {
      const feed = getFeedById(feedId)
      return Boolean(feed?.url?.startsWith("rsshub://"))
    })
  }, [allFeeds, filter])

  // Clean up selectedFeeds when filter changes
  const filteredFeedsSet = useMemo(() => new Set(filteredFeeds), [filteredFeeds])

  // Clean selected feeds that are not in current filter
  useEffect(() => {
    setSelectedFeeds((prev) => {
      const cleaned = new Set<string>()
      prev.forEach((feedId) => {
        if (filteredFeedsSet.has(feedId)) {
          cleaned.add(feedId)
        }
      })
      return cleaned
    })
  }, [filteredFeedsSet])

  const handleSort = useCallback(
    (field: SortField) => {
      if (sortField === field) {
        setSortDirection(sortDirection === "asc" ? "desc" : "asc")
      } else {
        setSortField(field)
        setSortDirection("asc")
      }
    },
    [sortField, sortDirection],
  )

  const handleSelectAll = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedFeeds(new Set(filteredFeeds))
      } else {
        setSelectedFeeds(new Set())
      }
    },
    [filteredFeeds],
  )

  const handleSelectFeed = useCallback((feedId: string, checked: boolean) => {
    setSelectedFeeds((prev) => {
      const newSet = new Set(prev)
      if (checked) {
        newSet.add(feedId)
      } else {
        newSet.delete(feedId)
      }
      return newSet
    })
  }, [])

  const isAllSelected = filteredFeeds.length > 0 && selectedFeeds.size === filteredFeeds.length

  const presentDeleteSubscription = useConfirmUnsubscribeSubscriptionModal()
  const handleBatchUnsubscribe = useCallback(() => {
    const feedIds = Array.from(selectedFeeds)
    presentDeleteSubscription(feedIds, () => setSelectedFeeds(new Set()))
  }, [presentDeleteSubscription, selectedFeeds, setSelectedFeeds])

  return (
    <section className="relative mt-4">
      <div className="mb-2 flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold">{t("feeds.subscription")}</h2>
        {allFeeds.length > 0 && (
          <ResponsiveSelect
            size="sm"
            triggerClassName="w-36"
            value={filter}
            onValueChange={(value) => setFilter(value as FeedFilter)}
            items={[
              {
                label: t("feeds.filter.all", { count: allFeeds.length }),
                value: "all",
              },
              {
                label: t("feeds.filter.rsshub", { count: rsshubFeedsCount }),
                value: "rsshub",
              },
            ]}
          />
        )}
      </div>

      {filteredFeeds.length > 0 && (
        <div className="mt-6 space-y-0.5 @container">
          {/* Header - Sticky */}
          <div
            className={clsx(
              "sticky top-0 z-20 grid h-7 gap-3 border-b border-border bg-background/80 px-1 pb-1.5 text-xs font-medium text-text-secondary backdrop-blur-sm",
              GRID_COLS_CLASSNAME,
            )}
          >
            <div className="flex items-center justify-center">
              <Checkbox size="sm" checked={isAllSelected} onCheckedChange={handleSelectAll} />
            </div>
            <button
              type="button"
              className="text-left transition-colors hover:text-text"
              onClick={() => handleSort("name")}
            >
              {t("feeds.tableHeaders.name")}
              {sortField === "name" && (
                <span className="ml-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
              )}
            </button>
            <button
              type="button"
              className="ml-4 text-left transition-colors hover:text-text"
              onClick={() => handleSort("view")}
            >
              {t("feeds.tableHeaders.view")}
              {sortField === "view" && (
                <span className="ml-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
              )}
            </button>
            <button
              className={clsx(
                "text-center transition-colors hover:text-text",
                DATE_COLUMN_CLASSNAME,
              )}
              onClick={() => handleSort("date")}
              type="button"
            >
              {t("feeds.tableHeaders.date")}
              {sortField === "date" && (
                <span className="ml-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
              )}
            </button>
            <button
              className="text-nowrap text-center transition-colors hover:text-text"
              onClick={() => handleSort("subscriptionCount")}
              type="button"
            >
              {t("feeds.tableHeaders.followers")}
              {sortField === "subscriptionCount" && (
                <span className="ml-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
              )}
            </button>
            <button
              className="text-nowrap text-center transition-colors hover:text-text"
              onClick={() => handleSort("updatesPerWeek")}
              type="button"
            >
              {t("feeds.tableHeaders.updatesPerWeek")}
              {sortField === "updatesPerWeek" && (
                <span className="ml-1">{sortDirection === "asc" ? "↑" : "↓"}</span>
              )}
            </button>
          </div>

          {/* Feed List */}
          <div className="relative">
            <SortedFeedsList
              feeds={filteredFeeds}
              sortField={sortField}
              sortDirection={sortDirection}
              selectedFeeds={selectedFeeds}
              onSelect={handleSelectFeed}
            />
          </div>
        </div>
      )}

      {/* Sticky Action Bar at bottom when scrolled */}
      <AnimatePresence>
        {selectedFeeds.size > 0 && (
          <SettingModalContentPortal>
            <m.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              transition={Spring.presets.smooth}
              className="absolute inset-x-0 bottom-3 z-10 flex justify-center px-3"
            >
              <div
                className="relative overflow-hidden rounded-2xl backdrop-blur-2xl"
                style={{
                  backgroundImage:
                    "linear-gradient(to bottom right, rgba(var(--color-background) / 0.98), rgba(var(--color-background) / 0.95))",
                  borderWidth: "1px",
                  borderStyle: "solid",
                  borderColor: "hsl(var(--fo-a) / 0.2)",
                  boxShadow:
                    "0 8px 32px hsl(var(--fo-a) / 0.08), 0 4px 16px hsl(var(--fo-a) / 0.06), 0 2px 8px rgba(0, 0, 0, 0.1)",
                }}
              >
                {/* Inner glow layer */}
                <div
                  className="absolute inset-0 rounded-2xl"
                  style={{
                    background:
                      "linear-gradient(to bottom right, hsl(var(--fo-a) / 0.05), transparent, hsl(var(--fo-a) / 0.05))",
                  }}
                />

                {/* Content */}
                <div className="relative flex items-center justify-between gap-4 px-5 py-3">
                  <span className="text-sm text-text-secondary">
                    {t("feeds.tableSelected.item", { count: selectedFeeds.size })}
                  </span>

                  <div className="flex items-center gap-3">
                    <button
                      className="cursor-button text-xs text-accent transition-colors hover:text-accent/80"
                      type="button"
                      onClick={() => setSelectedFeeds(new Set())}
                    >
                      {t("feeds.tableSelected.clear")}
                    </button>

                    <div
                      className="h-4 w-px"
                      style={{
                        background:
                          "linear-gradient(to bottom, transparent, hsl(var(--fo-a) / 0.2), transparent)",
                      }}
                    />

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <MotionButtonBase
                          className="text-xs text-accent transition-colors hover:text-accent/80"
                          type="button"
                        >
                          {t("feeds.tableSelected.moveToView.action")}
                        </MotionButtonBase>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent side="top">
                        <ViewSelector selectedFeeds={selectedFeeds} />
                      </DropdownMenuContent>
                    </DropdownMenu>

                    <MotionButtonBase
                      data-testid="feeds-batch-unsubscribe"
                      className="text-xs text-red transition-colors hover:text-red/80"
                      type="button"
                      onClick={handleBatchUnsubscribe}
                    >
                      {t("feeds.tableSelected.unsubscribe")}
                    </MotionButtonBase>
                  </div>
                </div>
              </div>
            </m.div>
          </SettingModalContentPortal>
        )}
      </AnimatePresence>
    </section>
  )
}

const SortedFeedsList: FC<{
  feeds: string[]
  sortField: SortField
  sortDirection: SortDirection
  selectedFeeds: Set<string>
  onSelect: (feedId: string, checked: boolean) => void
}> = ({ feeds, sortField, sortDirection, selectedFeeds, onSelect }) => {
  const scrollContainerElement = useScrollViewElement()

  const sortedFeedIds = useMemo(() => {
    switch (sortField) {
      case "date": {
        return feeds.sort((a, b) => {
          const aSubscription = getSubscriptionByFeedId(a)
          const bSubscription = getSubscriptionByFeedId(b)
          if (!aSubscription || !bSubscription) return 0
          if (!aSubscription.createdAt || !bSubscription.createdAt) return 0
          const aDate = new Date(aSubscription.createdAt)
          const bDate = new Date(bSubscription.createdAt)
          return sortDirection === "asc"
            ? aDate.getTime() - bDate.getTime()
            : bDate.getTime() - aDate.getTime()
        })
      }
      case "view": {
        return feeds.sort((a, b) => {
          const aSubscription = getSubscriptionByFeedId(a)
          const bSubscription = getSubscriptionByFeedId(b)
          if (!aSubscription || !bSubscription) return 0
          return sortDirection === "asc"
            ? aSubscription.view - bSubscription.view
            : bSubscription.view - aSubscription.view
        })
      }
      case "name": {
        return feeds.sort((a, b) => {
          const aSubscription = getSubscriptionByFeedId(a)
          const bSubscription = getSubscriptionByFeedId(b)
          if (!aSubscription || !bSubscription) return 0
          const aFeed = getFeedById(a)
          const bFeed = getFeedById(b)
          if (!aFeed || !bFeed) return 0
          const aCompareTitle = aSubscription.title || aFeed.title || ""
          const bCompareTitle = bSubscription.title || bFeed.title || ""
          return sortDirection === "asc"
            ? sortByAlphabet(aCompareTitle, bCompareTitle)
            : sortByAlphabet(bCompareTitle, aCompareTitle)
        })
      }
      case "updatesPerWeek": {
        return feeds.sort((a, b) => {
          const aSubscription = getSubscriptionByFeedId(a)
          const bSubscription = getSubscriptionByFeedId(b)
          if (!aSubscription || !bSubscription) return 0
          const aFeed = getFeedById(a)
          const bFeed = getFeedById(b)
          if (!aFeed || !bFeed) return 0
          return sortDirection === "asc"
            ? (aFeed.updatesPerWeek || 0) - (bFeed.updatesPerWeek || 0)
            : (bFeed.updatesPerWeek || 0) - (aFeed.updatesPerWeek || 0)
        })
      }
      case "subscriptionCount": {
        return feeds.sort((a, b) => {
          const aSubscription = getSubscriptionByFeedId(a)
          const bSubscription = getSubscriptionByFeedId(b)
          if (!aSubscription || !bSubscription) return 0
          const aFeed = getFeedById(a)
          const bFeed = getFeedById(b)
          if (!aFeed || !bFeed) return 0
          return sortDirection === "asc"
            ? (aFeed.subscriptionCount || 0) - (bFeed.subscriptionCount || 0)
            : (bFeed.subscriptionCount || 0) - (aFeed.subscriptionCount || 0)
        })
      }
    }
  }, [feeds, sortDirection, sortField])

  const rowVirtualizer = useVirtualizer({
    count: sortedFeedIds.length,
    getScrollElement: () => scrollContainerElement,
    estimateSize: () => 38, // Estimated height of each feed item (h-9 = 36px + 2px gap)
    overscan: 5,
  })

  // Track visible feeds for analytics prefetching
  const virtualItems = rowVirtualizer.getVirtualItems()
  const visibleFeedIds = useMemo(() => {
    const feedIds: string[] = []
    virtualItems.forEach((item) => {
      const feedId = sortedFeedIds[item.index]
      if (feedId) {
        feedIds.push(feedId)
      }
    })
    return feedIds
  }, [virtualItems, sortedFeedIds])

  usePrefetchFeedAnalytics(visibleFeedIds)

  return (
    <div
      className="space-y-0.5"
      style={{
        height: `${rowVirtualizer.getTotalSize()}px`,
        width: "100%",
        position: "relative",
      }}
    >
      {virtualItems.map((virtualRow) => {
        const feedId = sortedFeedIds[virtualRow.index]
        if (!feedId) return null

        return (
          <div
            key={virtualRow.key}
            data-index={virtualRow.index}
            ref={rowVirtualizer.measureElement}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualRow.start}px)`,
            }}
          >
            <FeedListItem id={feedId} selected={selectedFeeds.has(feedId)} onSelect={onSelect} />
          </div>
        )
      })}
    </div>
  )
}

const ViewSelector: FC<{ selectedFeeds: Set<string> }> = ({ selectedFeeds }) => {
  const { t } = useTranslation("settings")
  const { t: tCommon } = useTranslation("common")
  const { mutate: batchUpdateSubscription } = useBatchUpdateSubscription()
  const { ask } = useDialog()
  return getViewList().map((view) => {
    return (
      <DropdownMenuItem
        key={view.view}
        icon={view.icon}
        onClick={() => {
          ask({
            title: t("feeds.tableSelected.moveToView.confirmTitle"),
            message: t("feeds.tableSelected.moveToView.confirm", { view: tCommon(view.name) }),
            onConfirm: () => {
              batchUpdateSubscription({
                feedIdList: Array.from(selectedFeeds),
                view: view.view,
              })
            },
          })
        }}
      >
        {tCommon(view.name)}
      </DropdownMenuItem>
    )
  })
}

const FeedListItem = memo(
  ({
    id,
    selected,
    onSelect,
  }: {
    id: string
    selected: boolean
    onSelect: (feedId: string, checked: boolean) => void
  }) => {
    const subscription = useSubscriptionByFeedId(id)
    const feed = useFeedById(id)
    const isCustomizeName = subscription?.title && feed?.title !== subscription?.title
    const { t } = useTranslation("settings")
    const { t: tCommon } = useTranslation("common")
    const isRSSHub = Boolean(feed?.url?.startsWith("rsshub://"))

    if (!subscription) return null

    return (
      <div
        data-id={id}
        data-testid={`settings-feed-row-${id}`}
        role="button"
        tabIndex={-1}
        className={clsx(
          "group relative grid h-9 w-full items-center gap-3 rounded-md px-1.5 transition-all",
          "content-visibility-auto contain-intrinsic-size-[auto_2.25rem]",
          GRID_COLS_CLASSNAME,
          "hover:bg-material-medium",

          selected && "bg-material-thick",
        )}
        onClick={() => onSelect(id, !selected)}
      >
        <div className="flex items-center justify-center">
          <Checkbox
            size="sm"
            checked={selected}
            onCheckedChange={(checked) => onSelect(id, !!checked)}
          />
        </div>
        <div className="flex min-w-0 items-center gap-1.5">
          <FeedIcon target={feed} size={14} />
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-1">
              {feed?.errorAt ? (
                <Tooltip>
                  <TooltipTrigger>
                    <EllipsisHorizontalTextWithTooltip className="text-sm font-medium leading-tight text-red">
                      {subscription.title || feed?.title}
                    </EllipsisHorizontalTextWithTooltip>
                  </TooltipTrigger>
                  <TooltipPortal>
                    <TooltipContent>
                      {feed?.errorMessage || t("feeds.tableRow.errorFallback")}
                    </TooltipContent>
                  </TooltipPortal>
                </Tooltip>
              ) : (
                <EllipsisHorizontalTextWithTooltip className="text-sm font-medium leading-tight text-text">
                  {subscription.title || feed?.title}
                </EllipsisHorizontalTextWithTooltip>
              )}
              {isRSSHub && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="inline-flex shrink-0 items-center gap-0.5 rounded bg-orange/20 px-1 py-0.5 text-[9px] font-semibold text-orange shadow-sm ring-1 ring-orange/30">
                      <RSSHubLogo className="size-2.5" />
                      <span>RSSHub</span>
                    </div>
                  </TooltipTrigger>
                  <TooltipPortal>
                    <TooltipContent>{tCommon("feed.powered_by_rsshub")}</TooltipContent>
                  </TooltipPortal>
                </Tooltip>
              )}
            </div>
            {isCustomizeName && (
              <EllipsisHorizontalTextWithTooltip className="text-left text-xs leading-tight text-text-secondary">
                {feed?.title}
              </EllipsisHorizontalTextWithTooltip>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 text-xs text-text opacity-80">
          {getView(subscription.view)!.icon}
          <span className="leading-tight">{tCommon(getView(subscription.view)!.name)}</span>
        </div>
        {!!subscription.createdAt && (
          <div
            className={clsx("whitespace-nowrap pr-1 text-center text-xs", DATE_COLUMN_CLASSNAME)}
          >
            <RelativeDay date={new Date(subscription.createdAt)} />
          </div>
        )}
        <div className="text-center text-xs">
          {feed?.subscriptionCount ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex items-center justify-center gap-0.5 text-text-secondary">
                  <i className="i-mgc-user-3-cute-re text-[10px]" />
                  <span className="text-[11px] tabular-nums">
                    {formatNumber(feed.subscriptionCount)}
                  </span>
                </div>
              </TooltipTrigger>
              <TooltipPortal>
                <TooltipContent>{t("feeds.tableRow.subscriptionCount")}</TooltipContent>
              </TooltipPortal>
            </Tooltip>
          ) : (
            <div className="text-[11px] text-text-secondary">--</div>
          )}
        </div>
        <div className="text-center text-xs">
          {feed?.updatesPerWeek ? (
            <div className="flex justify-center gap-0.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center justify-center gap-0.5 text-text-secondary">
                    <i className="i-mgc-safety-certificate-cute-re text-[10px]" />
                    <span className="text-[11px] tabular-nums">
                      {t("feeds.tableRow.updatesPerWeekValue", {
                        value: Math.round(feed.updatesPerWeek),
                      })}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipPortal>
                  <TooltipContent>{t("feeds.tableRow.updatesPerWeek")}</TooltipContent>
                </TooltipPortal>
              </Tooltip>
              {feed.latestEntryPublishedAt && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div className="text-[10px] text-text-secondary">
                      <i className="i-mgc-calendar-time-add-cute-re" />
                      <RelativeDay date={new Date(feed.latestEntryPublishedAt)} />
                    </div>
                  </TooltipTrigger>
                  <TooltipContent>{t("feeds.tableRow.latestEntryPublished")}</TooltipContent>
                </Tooltip>
              )}
            </div>
          ) : (
            <div className="text-[11px] text-text-secondary">--</div>
          )}
        </div>
      </div>
    )
  },
)

const FeedClaimedSection = () => {
  const { t } = useTranslation("settings")
  const claimedList = useAuthQuery(Queries.feed.claimedList())

  const numberFormatter = useMemo(() => new Intl.NumberFormat("en-US", {}), [])

  return (
    <section className="mt-4">
      <div>
        <h2 className="mb-2 text-lg font-semibold">{t("feeds.claim")}</h2>
      </div>
      <div className="mb-4 space-y-2 text-sm">
        <p>{t("feeds.claimTips")}</p>
      </div>
      <Divider className="mb-6 mt-8" />
      <div className="flex flex-1 flex-col">
        {claimedList.isLoading ? (
          <LoadingCircle size="large" className="center h-36" />
        ) : !claimedList.data?.length ? (
          <div className="mt-36 w-full text-center text-sm text-text-secondary">
            <p>{t("feeds.noFeeds")}</p>
          </div>
        ) : null}
        {claimedList.data?.length ? (
          <ScrollArea.ScrollArea viewportClassName="max-h-[380px]">
            <Table className="mt-4">
              <TableHeader className="border-b">
                <TableRow className="[&_*]:!font-semibold">
                  <TableHead className="w-16 text-center" size="sm">
                    {t("feeds.tableHeaders.name")}
                  </TableHead>
                  <TableHead className="text-center" size="sm">
                    {t("feeds.tableHeaders.subscriptionCount")}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="border-t-[12px] border-transparent">
                {claimedList.data?.map((row) => (
                  <TableRow key={row.feed.id} className="h-8">
                    <TableCell size="sm" width={200}>
                      <a
                        target="_blank"
                        href={UrlBuilder.shareFeed(row.feed.id)}
                        className="flex items-center"
                      >
                        <FeedIcon fallback target={row.feed} size={16} />
                        <EllipsisHorizontalTextWithTooltip className="inline-block max-w-[200px] truncate">
                          {row.feed.title}
                        </EllipsisHorizontalTextWithTooltip>
                      </a>
                    </TableCell>
                    <TableCell align="center" className="tabular-nums" size="sm">
                      {numberFormatter.format(row.subscriptionCount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollArea.ScrollArea>
        ) : null}
      </div>
    </section>
  )
}

function HubBackup() {
  const { t } = useTranslation()
  const [address, setAddress] = useState("")
  const [saved, setSaved] = useState<string>()
  const [error, setError] = useState(false)
  useEffect(() => {
    void deviceRequest({ type: "hubFallback" }).then((result) => {
      if (result.address !== undefined) {
        setAddress(result.address)
        setSaved(result.address)
      } else setError(true)
    })
  }, [])
  return (
    <details className="text-sm">
      <summary className="cursor-pointer font-medium">
        {t("device_rss.hub_fallback")} {saved}
      </summary>
      <p className="my-2 text-text-secondary">{t("device_rss.hub_fallback_hint")}</p>
      <form
        className="flex items-center gap-2"
        onSubmit={async (event) => {
          event.preventDefault()
          const result = await deviceRequest({ type: "hubFallback", url: address })
          setError(result.address === undefined)
          if (result.address !== undefined) {
            setAddress(result.address)
            setSaved(result.address)
          }
        }}
      >
        <input
          aria-label={t("device_rss.hub_fallback")}
          type="url"
          disabled={saved === undefined}
          className="min-w-0 flex-1 rounded-lg bg-fill-quaternary px-3 py-2"
          value={address}
          placeholder="https://rsshub.example.org"
          onChange={(e) => {
            setAddress(e.target.value)
            setError(false)
          }}
        />
        <Button type="submit" disabled={saved === undefined || saved === address}>
          {t("device_rss.hub_fallback_save")}
        </Button>
      </form>
      {error && (
        <p className="text-red" role="alert">
          {t("device_rss.hub_fallback_invalid")}
        </p>
      )}
    </details>
  )
}
