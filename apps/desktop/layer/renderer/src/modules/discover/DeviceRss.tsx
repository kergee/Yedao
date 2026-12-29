import { FeedViewType } from "@follow/constants"
import { IN_ELECTRON } from "@follow/shared/constants"
import type { DeviceFeed } from "@follow/shared/device-rss"
import { FOLLOW_FOLDERS } from "@follow/shared/device-rss"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { cn } from "@follow/utils/utils"
import { useLayoutEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useRelaxedReading } from "~/atoms/relaxed-reading"
import { useGeneralSettingKey } from "~/atoms/settings/general"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useRouteParamsSelector } from "~/hooks/biz/useRouteParams"
import { setDestination, useRss, useRssCommands } from "~/lib/device-rss"
import { matchesAge, useAgeFilter } from "~/lib/feed-age"
import { folderId, groupFeeds } from "~/lib/smart-folders"
import { useFeedListSort } from "~/modules/subscription-column/atom"
import { UnreadNumber } from "~/modules/subscription-column/UnreadNumber"

import { useDeviceMenu } from "./DeviceMenu"
import { LocalFeedSearch } from "./LocalFeedSearch"
import { OrganizeButton } from "./OrganizeButton"

export function Destination() {
  const { t } = useTranslation()
  const local = useRss((s) => s.local)
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div>
        <label htmlFor="rss-destination" className="text-sm font-medium">
          {t("device_rss.destination")}
        </label>
        <p className="mt-1 text-sm text-text-secondary">{t("smart.onSubscribe")}</p>
      </div>
      <select
        id="rss-destination"
        className="shrink-0 rounded-lg border border-fill-secondary bg-background px-3 py-1 text-sm text-text"
        value={local ? "device" : "cloud"}
        onChange={(e) => setDestination(e.target.value === "device")}
      >
        <option value="device">{t("device_rss.device")}</option>
        <option value="cloud">{t("device_rss.cloud")}</option>
      </select>
    </div>
  )
}

const feedDragType = "application/x-folo-device-feed"
const palette = [
  ["bg-purple", "border-purple/50"],
  ["bg-blue", "border-blue/50"],
  ["bg-teal", "border-teal/50"],
  ["bg-orange", "border-orange/50"],
  ["bg-red", "border-red/50"],
  ["bg-green", "border-green/50"],
  ["bg-indigo", "border-indigo/50"],
  ["bg-pink", "border-pink/50"],
  ["bg-brown", "border-brown/50"],
] as const

// Reveal the active feed without resetting the native disclosure on the first click of a double-click.
function revealFolder(folder: HTMLDetailsElement | null) {
  if (folder) folder.open = true
}

export function DeviceSources({ view }: { view: FeedViewType }) {
  const { t } = useTranslation()
  const { items, feeds, folders, classifying } = useRss()
  const menu = useDeviceMenu()
  const { filter } = useAgeFilter()
  const { by, order } = useFeedListSort()
  const filtered = new Set(feeds.filter((f) => matchesAge(f, filter)))
  const sorting = feeds.filter((f) => f.category == null && classifying.has(f.id))
  const groups = groupFeeds(
    feeds.filter((f) => !sorting.includes(f)),
    folders,
  )
  const feedId = useRouteParamsSelector((s) => s.feedId)
  const { run, busy } = useRssCommands()
  const [searchOpen, setSearchOpen] = useState(false)
  const searchButton = useRef<HTMLButtonElement>(null)
  const selectedFeed = useRef<HTMLButtonElement>(null)
  const [locating, setLocating] = useState<string>()
  function locateFeed(feed: DeviceFeed) {
    if (!filtered.has(feed)) useAgeFilter.setState({ filter: "all" })
    setSearchOpen(false)
    setLocating(feed.id)
    navigateEntry({ feedId: feed.id, view })
  }

  // Wait until navigation has revealed even a previously hidden, fully read feed.
  useLayoutEffect(() => {
    const button = selectedFeed.current
    if (!locating || locating !== feedId || !button) return
    revealFolder(button.closest("details"))
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: "center" })
    setLocating(undefined)
  }, [locating, feedId])

  // Follow the selected source to its final folder without moving keyboard focus.
  const activeFeed = feeds.find((f) => f.id === feedId)
  const placement =
    activeFeed && (classifying.has(activeFeed.id) ? null : (activeFeed.category ?? ""))
  useLayoutEffect(() => {
    const button = selectedFeed.current
    if (!button || placement === undefined) return
    revealFolder(button.closest("details"))
    button.scrollIntoView({ block: "nearest" })
  }, [feedId, placement])

  const [dragging, setDragging] = useState<string>()
  const [target, setTarget] = useState<string>()
  const dragged = dragging ? feeds.find((f) => f.id === dragging) : undefined
  if (dragged && !groups.has("")) groups.set("", [])
  const finishDrag = () => {
    setTarget(undefined)
    setDragging(undefined)
  }
  async function move(feed: DeviceFeed, folder: string) {
    const original = feed.category ?? ""
    if (original === folder || busy) return
    if (!(await run({ type: "moveFeed", id: feed.id, folder }))) return
    if (feedId === folderId(original) && groups.get(original)?.length === 1) {
      navigateEntry({ feedId: folderId(folder), view })
    }
    toast.success(t("smart.moved", { name: feed.title, folder: folder || t("smart.pending") }))
  }
  const hide = useGeneralSettingKey("hideAllReadSubscriptions")
  const unreadOnly = useGeneralSettingKey("unreadOnly")
  const relaxed = useRelaxedReading()
  if (
    !IN_ELECTRON ||
    !feeds.length ||
    (view !== FeedViewType.All && view !== FeedViewType.Articles)
  )
    return null
  const unread = new Map<string, number>()
  for (const item of items)
    if (!item.read) unread.set(item.feedId, (unread.get(item.feedId) ?? 0) + 1)
  const compare = (a: DeviceFeed, b: DeviceFeed) => {
    if ((a.followLevel === "priority") !== (b.followLevel === "priority"))
      return a.followLevel === "priority" ? -1 : 1
    const names = a.title.localeCompare(b.title, undefined, { numeric: true })
    return (
      (order === "asc" ? 1 : -1) *
      (by === "count" ? (unread.get(a.id) ?? 0) - (unread.get(b.id) ?? 0) || names : names)
    )
  }
  const renderFeed = (f: DeviceFeed, shortcut = false) => {
    const count = unread.get(f.id) ?? 0
    if (!shortcut && filter === "all" && hide && unreadOnly && !count && feedId !== f.id)
      return null
    const level = f.followLevel ?? "normal"
    const warning = f.failed || f.lastCount === 0 || (!f.savedCount && !!f.checked)
    return (
      <div
        key={f.id}
        onContextMenu={(e) => menu.feedMenu(e, f)}
        className={cn(
          "group/rss flex h-8 shrink-0 items-center rounded-md px-2.5 hover:bg-fill-tertiary",
          feedId === f.id && "bg-fill-secondary",
        )}
      >
        <button
          type="button"
          data-testid={shortcut ? "follow-feed" : "device-feed"}
          ref={!shortcut && feedId === f.id ? selectedFeed : undefined}
          draggable={!busy}
          onDragStart={(event) => {
            event.stopPropagation()
            event.dataTransfer.effectAllowed = "move"
            event.dataTransfer.setData(feedDragType, f.id)
            setDragging(f.id)
          }}
          onDragEnd={finishDrag}
          className="flex h-full min-w-0 flex-1 cursor-grab items-center gap-2 text-left text-sm active:cursor-grabbing"
          title={
            f.lastCount === 0 && !f.failed
              ? t("feed_care.empty")
              : f.failed
                ? t("device_rss.failed")
                : [f.topic, f.home].filter(Boolean).join("\n")
          }
          onClick={() => navigateEntry({ feedId: f.id, view })}
        >
          {warning && <i className="i-mingcute-warning-line size-4 shrink-0 text-orange" />}
          {level !== "normal" ? (
            <i
              className={cn(
                "size-4 shrink-0",
                level === "priority"
                  ? "i-mgc-star-cute-fi text-amber-500"
                  : "i-mingcute-moon-line text-text-secondary",
              )}
              title={t(`follow_level.${level}`)}
            />
          ) : (
            !warning && <i className="i-mgc-rss-cute-fi size-4 shrink-0 text-orange" />
          )}
          <span className="truncate">{f.title}</span>
          {!!f.priorityAlerts && (
            <i
              className="i-mgc-notification-cute-re size-3.5 shrink-0 text-text-secondary"
              title={t("follow_level.alerts")}
            />
          )}
          {!!f.manualFolder && (
            <span className="flex shrink-0 text-text-tertiary" title={t("smart.pinned")}>
              <i className="i-mingcute-pin-line size-3" />
            </span>
          )}
          {!!f.paused && (
            <span className="shrink-0 text-xs text-orange">{t("feed_care.paused")}</span>
          )}
          {filter !== "all" && !!f.latest && (
            <span className="ml-auto shrink-0 text-xs text-text-tertiary">
              {new Date(f.latest).toLocaleDateString()}
            </span>
          )}
          {filter === "all" && relaxed && (
            <UnreadNumber
              unread={level === "occasional" ? 0 : count}
              latest={f.latest}
              className="ml-auto"
            />
          )}
          {filter === "all" && !relaxed && level !== "occasional" && !!count && (
            <span className="ml-auto text-xs tabular-nums text-text-tertiary">{count}</span>
          )}
        </button>
      </div>
    )
  }
  return (
    <div className="mb-1 space-y-px" onClick={(e) => e.stopPropagation()}>
      {(["priority", "occasional"] as const).map((level) => {
        const id = FOLLOW_FOLDERS[level]
        const members = feeds.filter((feed) => feed.followLevel === level).sort(compare)
        const label = t(`follow_level.${level}`)
        const priority = level === "priority"
        return (
          <details key={id} className="group/follow">
            <summary
              className={cn(
                "flex h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2.5 text-sm hover:bg-fill-tertiary",
                feedId === id && "bg-fill-secondary",
              )}
              title={t(`follow_level.${level}_hint`)}
            >
              <button
                type="button"
                data-testid={`follow-${level}`}
                data-sub={id}
                data-active={feedId === id}
                className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
                onClick={(event) => {
                  event.preventDefault()
                  if (event.detail <= 1) navigateEntry({ feedId: id, entryId: null, view })
                }}
                onDoubleClick={(event) => {
                  const folder = event.currentTarget.closest("details")
                  if (folder && members.length) folder.open = !folder.open
                }}
              >
                <i
                  className={cn(
                    "size-4 shrink-0",
                    priority
                      ? "i-mgc-star-cute-re text-amber-500"
                      : "i-mingcute-moon-line text-text-secondary",
                  )}
                />
                <span className="truncate">{label}</span>
                {priority && (
                  <UnreadNumber
                    className="ml-auto"
                    unread={members.reduce((n, f) => n + (unread.get(f.id) ?? 0), 0)}
                  />
                )}
              </button>
              {!!members.length && (
                <i className="i-mgc-right-cute-re size-4 shrink-0 text-text-secondary transition-transform group-open/follow:rotate-90" />
              )}
            </summary>
            <div className="ml-[15px] border-l-2 border-border pl-1">
              {members.map((f) => renderFeed(f, true))}
            </div>
          </details>
        )
      })}
      <div
        onContextMenu={menu.newMenu}
        className="mt-1 flex h-6 items-center px-2.5 text-xs font-semibold text-text-secondary"
      >
        <span className="truncate">
          {t("smart.heading")} · {filter !== "all" && `${filtered.size}/`}
          {feeds.length}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            ref={searchButton}
            data-testid="local-feed-search-toggle"
            title={t("smart.search")}
            aria-label={t("smart.search")}
            aria-expanded={searchOpen}
            className={cn(
              "flex size-6 items-center justify-center rounded-md hover:bg-fill-tertiary hover:text-accent",
              searchOpen && "text-accent",
            )}
            onClick={() => setSearchOpen(!searchOpen)}
          >
            <i
              className={cn("size-4", searchOpen ? "i-mgc-close-cute-re" : "i-mgc-search-cute-re")}
            />
          </button>
          <OrganizeButton />
        </div>
      </div>
      {searchOpen && (
        <LocalFeedSearch
          feeds={feeds}
          onSelect={locateFeed}
          onClose={() => {
            setSearchOpen(false)
            searchButton.current?.focus()
          }}
        />
      )}
      {filter !== "all" && (
        <button
          type="button"
          onClick={() => useAgeFilter.setState({ filter: "all" })}
          title={t("feed_care.clear")}
          className="mx-2 flex items-center gap-2 rounded-md bg-accent/10 px-2 py-1 text-xs text-accent"
        >
          {t(`feed_care.${filter}`)} <i className="i-mgc-close-cute-re size-3" />
        </button>
      )}
      {!filtered.size && (
        <p className="p-2 text-xs text-text-secondary">{t("feed_care.emptyFilter")}</p>
      )}
      {sorting
        .filter((f) => filtered.has(f))
        .map((f) => (
          <div key={f.id} role="status">
            <span className="px-2.5 text-xs text-text-secondary">{t("smart.classifying")}</span>
            {renderFeed(f)}
          </div>
        ))}
      {Array.from(groups, ([name, group], index) => {
        const members = group.filter(
          (f) =>
            filtered.has(f) &&
            (filter !== "all" || !hide || !unreadOnly || unread.has(f.id) || f.id === feedId),
        )
        if (!members.length && !dragged && (group.length || filter !== "all")) return null
        const count = members.reduce((total, feed) => total + (unread.get(feed.id) ?? 0), 0)
        const id = folderId(name)
        const selected = members.some((f) => f.id === feedId)
        const [dot, line] = name ? palette[index % palette.length]! : ["bg-gray", "border-gray/50"]
        const label = name || t("smart.pending")
        return (
          <details
            key={name}
            ref={filter !== "all" || selected ? revealFolder : undefined}
            data-testid="device-category"
            className="group/folder"
            onDragOver={(event) => {
              if (!dragged || busy || !event.dataTransfer.types.includes(feedDragType)) return
              event.stopPropagation()
              if ((dragged.category ?? "") === name) {
                setTarget(undefined)
                return
              }
              event.preventDefault()
              event.dataTransfer.dropEffect = "move"
              setTarget(name)
            }}
            onDragLeave={(event) => {
              if (!(
                event.relatedTarget instanceof Node &&
                event.currentTarget.contains(event.relatedTarget)
              ))
                setTarget((prev) => (prev === name ? undefined : prev))
            }}
            onDrop={(event) => {
              if (!dragged || event.dataTransfer.getData(feedDragType) !== dragged.id) return
              event.preventDefault()
              event.stopPropagation()
              finishDrag()
              void move(dragged, name)
            }}
          >
            <summary
              onContextMenu={(e) => menu.folderMenu(e, name, group)}
              className={cn(
                "flex h-8 cursor-pointer list-none items-center gap-2 rounded-md px-2.5 text-sm hover:bg-fill-tertiary",
                feedId === id && "bg-fill-secondary",
                selected && "text-accent",
                target === name &&
                  "bg-accent/10 text-accent ring-1 ring-inset ring-accent hover:bg-accent/10",
              )}
            >
              <span className={cn("ml-0.5 size-2.5 shrink-0 rounded-full", dot)} />
              <button
                type="button"
                className="flex h-full min-w-0 flex-1 items-center gap-2 text-left"
                data-testid="folder-open"
                title={
                  relaxed ? label : t("smart.count", { label, size: group.length, unread: count })
                }
                onClick={(e) => {
                  e.preventDefault()
                  if (e.detail <= 1) navigateEntry({ feedId: id, view })
                }}
                onDoubleClick={(e) => {
                  const folder = e.currentTarget.closest("details")
                  if (folder) folder.open = !folder.open
                }}
              >
                <span className="truncate">{label}</span>
                <span className="ml-auto text-xs tabular-nums text-text-tertiary">
                  {members.length}
                </span>
              </button>
              <i className="i-mgc-right-cute-re size-4 shrink-0 text-text-secondary transition-transform group-open/folder:rotate-90" />
            </summary>
            <div className={cn("ml-[15px] border-l-2 pl-1", line)}>
              {members.sort(compare).map((f) => renderFeed(f))}
            </div>
          </details>
        )
      })}
    </div>
  )
}
export function useShowCloudSources() {
  const loggedIn = useIsLoggedIn()
  const count = useRss((s) => s.feeds.length)
  return loggedIn || !IN_ELECTRON || !count
}
