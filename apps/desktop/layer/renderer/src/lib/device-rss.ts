import { FeedViewType } from "@follow/constants"
import { IN_ELECTRON } from "@follow/shared/constants"
import type { DeviceItem, DeviceRequest, DeviceSnapshot } from "@follow/shared/device-rss"
import {
  FOLLOW_FOLDERS,
  HIDDEN_FOLDER,
  isDeviceId,
  isSavedClip,
  WEB_CLIP_FOLDER,
} from "@follow/shared/device-rss"
import { useCollectionStore } from "@follow/store/collection/store"
import { setDeviceActions } from "@follow/store/entry/device"
import { getEntry } from "@follow/store/entry/getter"
import { entryActions, entrySyncServices } from "@follow/store/entry/store"
import { getFeedById } from "@follow/store/feed/getter"
import { feedActions } from "@follow/store/feed/store"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { t as translate } from "i18next"
import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { create } from "zustand"

import { useGeneralSettingKey } from "~/atoms/settings/general"
import { ROUTE_FEED_PENDING } from "~/constants/app"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useRouteParams } from "~/hooks/biz/useRouteParams"

import { useDesktopByok } from "./desktop-byok"
import { generate } from "./device-generation"
import { deviceRequest as request, useDeviceFlags } from "./device-rule-settings"
import { matchesAge, useAgeFilter } from "./feed-age"
import { discoverAgain, useCandidates } from "./feed-discovery"
import { useOfflinePhotos } from "./offline-photos"
import {
  chooseExistingFolder,
  expandIds,
  folderId,
  folderName,
  groupFeeds,
  prioritizeWithinDays,
} from "./smart-folders"
const key = "byok:rss-destination"
export const useRss = create<DeviceSnapshot & { local: boolean; classifying: ReadonlySet<string> }>(
  () => ({
    feeds: [],
    items: [],
    classifying: new Set<string>(),
    local: IN_ELECTRON && localStorage.getItem(key) !== "cloud",
  }),
)
export function setDestination(local: boolean) {
  localStorage.setItem(key, local ? "device" : "cloud")
  useRss.setState({ local })
}
function hydrate({
  photos = useOfflinePhotos.getState().photos,
  feeds,
  items,
  hidden,
  aliases = {},
  folders = [],
  archives = [],
}: DeviceSnapshot) {
  useOfflinePhotos.setState({ photos })
  useDeviceFlags.setState({
    items: new Map(
      items
        .filter((i) => i.summary || i.translation || isSavedClip(i))
        .map((item) => [item.id, item]),
    ),
  })
  feedActions.upsertManyInSession([
    { id: WEB_CLIP_FOLDER, url: "", title: translate("clip.folder"), siteUrl: null },
    {
      id: FOLLOW_FOLDERS.priority,
      url: "",
      title: translate("follow_level.priority"),
      siteUrl: null,
    },
    {
      id: FOLLOW_FOLDERS.occasional,
      url: "",
      title: translate("follow_level.occasional"),
      siteUrl: null,
    },
    ...[...feeds, ...archives].map((f) => ({ id: f.id, url: "", title: f.title, siteUrl: null })),
    ...Array.from(groupFeeds(feeds, folders).keys(), (name) => ({
      id: folderId(name),
      url: "",
      title: name || translate("smart.pending"),
      siteUrl: null,
    })),
  ])
  const entries = entryActions.getFlattenMapEntries()
  entryActions.upsertManyInSession(
    items.map((i) => ({
      id: i.id,
      guid: i.id,
      title: (i.star && i.clipTitle) || i.title,
      author: i.author || undefined,
      url: i.url,
      feedId: i.feedId,
      description: i.description,
      publishedAt: new Date(i.published),
      insertedAt: new Date(i.added),
      read: !!i.read,
      content: entries[i.id]?.content,
    })),
  )
  const stars: ReturnType<typeof useCollectionStore.getState>["collections"] = {}
  for (const i of items)
    if (i.star)
      stars[i.id] = {
        entryId: i.id,
        feedId: i.feedId,
        view: FeedViewType.Articles,
        createdAt: new Date(i.added).toISOString(),
      }
  for (const [remote, id] of Object.entries(aliases)) if (stars[id]) stars[remote] = stars[id]
  useCollectionStore.setState({ deviceStars: stars })
  useRss.setState({ feeds, items, hidden, aliases, folders, archives })
}
let generation = 0
export async function reload() {
  const version = ++generation
  const { data } = await request({ type: "list" })
  if (data && version === generation) hydrate(data)
  return data
}
export async function setEntryHidden(id: string, hidden: boolean) {
  if (!isDeviceId(id)) return false
  const result = await request({ type: "hideEntry", id, hidden })
  if (result.error) {
    toast.error(translate("hidden_entries.error"))
    return false
  }
  await reload()
  return true
}
async function mark(ids: string[], value: boolean, type: "star" | "read" = "read") {
  const selected = new Set(ids)
  const state = useRss.getState()
  const changed = state.items.filter((i) => selected.has(i.id) && !!i[type] !== value)
  if (!changed.length) return
  const result = await request({ type, ids: changed.map((i) => i.id), value })
  if (result.error) throw new Error(translate("device_menu.saveFailed"))
  const { items } = useRss.getState()
  const next = items.map((i) => (selected.has(i.id) ? { ...i, [type]: Number(value) } : i))
  if (type === "read") {
    entryActions.markEntryReadStatusInSession({ entryIds: ids, read: value })
    useRss.setState({ items: next })
  } else hydrate({ ...useRss.getState(), items: next })
}
export async function saveFromCache(id: string, favorite: boolean, fetchMissing = false) {
  let entry = getEntry(id)
  if (fetchMissing && !entry?.content && !entry?.readabilityContent) {
    entry = (await entrySyncServices.fetchEntryDetail(id)) ?? entry
  }
  if (!entry || isDeviceId(id)) return
  const feed = getFeedById(entry.feedId)
  const content = entry.readabilityContent || entry.content || ""
  if (!content.trim()) return
  return request({
    type: "saveArticle",
    article: {
      remoteId: id,
      source: feed?.title || entry.author || "",
      feedUrl: feed?.url || undefined,
      title: entry.title || "",
      url: entry.url || "",
      published: entry.publishedAt.getTime(),
      content,
      favorite,
    },
  })
}

async function star(id: string, value: boolean) {
  if (isDeviceId(id)) return mark([id], value, "star")
  const local = useRss.getState().aliases?.[id]
  if (!value && local) return mark([local], false, "star")
  if (!value) return
  try {
    const result = await saveFromCache(id, true, true)
    if (result?.id) {
      await reload()
      return
    }
  } catch {
    /* Report a single failure without falling back to a cloud write. */
  }
  throw new Error(translate("device_menu.saveFailed"))
}
export function useRssStartup() {
  const loggedIn = useIsLoggedIn()
  const auto = useCandidates((s) => s.enabled)
  const feeds = useRss((s) => s.feeds)
  useEffect(() => {
    if (!loggedIn || !auto) return
    const failed = feeds.filter(
      (f) => !f.paused && f.failed && (f.failures ?? 0) >= 3 && !f.home.startsWith("rsshub:"),
    )
    let cancelled = false
    async function search() {
      for (const f of failed) {
        if (cancelled) return
        await discoverAgain(f.id, f.title, true)
      }
    }
    void search()
    return () => {
      cancelled = true
    }
  }, [auto, loggedIn, feeds])
  useEffect(() => {
    if (!IN_ELECTRON) return
    setDeviceActions({
      mark,
      star,
      batch: async ({ view, ids, startTime, endTime, insertedBefore }) => {
        if (view != null && view !== FeedViewType.Articles && view !== FeedViewType.All) return
        const state = useRss.getState()
        const sources = expandIds(state.feeds, ids)
        await mark(
          state.items
            .filter(
              (i) =>
                sources.has(i.feedId) &&
                i.published >= (startTime ?? 0) &&
                i.published <= (endTime ?? Infinity) &&
                i.added < (insertedBefore ?? Infinity),
            )
            .map((i) => i.id),
          true,
        )
      },
    })
    const dispose = window.electron!.ipcRenderer.on("rss-updated", () => void reload())
    void reload()
    return () => dispose()
  }, [loggedIn])
}
function setClassifying(id: string, active: boolean) {
  useRss.setState((state) => {
    const classifying = new Set(state.classifying)
    if (active) classifying.add(id)
    else classifying.delete(id)
    return { classifying }
  })
}

async function classifySubscription(id: string, data: DeviceSnapshot) {
  const feed = data.feeds.find((f) => f.id === id)
  if (!feed || feed.category != null) return
  const provider = useDesktopByok.getState()
  const enabled = provider.enabled && !!provider.model && !!provider.active
  const pending = translate("smart.pending")
  const saved = translate("device_rss.saved")
  if (!enabled || ![...groupFeeds(data.feeds, data.folders).keys()].some(Boolean)) {
    toast.success(saved, { description: pending })
    return
  }
  setClassifying(id, true)
  try {
    const folder = await chooseExistingFolder(feed, data, (system, content) =>
      generate(system, content, false, AbortSignal.timeout(20000), "organize"),
    )
    const current = useDesktopByok.getState()
    const selection = useRss.getState().feeds.find((f) => f.id === id)
    if (!selection || selection.category != null) return
    if (
      !folder ||
      !current.enabled ||
      current.active !== provider.active ||
      current.model !== provider.model ||
      current.url !== provider.url
    ) {
      toast.success(saved, { description: pending })
      return
    }
    const result = await request({ type: "moveFeed", id, folder, autoChecked: feed.checked })
    if (result.changed === 1) await reload()
    if (result.changed !== 0)
      toast.success(saved, { description: result.changed ? folder : pending })
  } finally {
    setClassifying(id, false)
  }
}

function showFeed(id: string, data: DeviceSnapshot) {
  const feed = data.feeds.find((f) => f.id === id)
  if (feed && !matchesAge(feed, useAgeFilter.getState().filter))
    useAgeFilter.setState({ filter: "all" })
  navigateEntry({ feedId: id, view: FeedViewType.Articles })
}
export function useRssCommands() {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  async function run(input: DeviceRequest) {
    if (busy) return
    setBusy(true)
    try {
      const result = await request(input)
      if (result.error) {
        toast.error(
          t(
            result.reason === "wechatBlocked"
              ? "wechat.blocked"
              : result.error === "duplicate"
                ? "feed_care.duplicate"
                : result.error === "busy"
                  ? "feed_care.busy"
                  : result.error === "hub"
                    ? "device_rss.hub"
                    : result.error === "route"
                      ? "device_rss.route"
                      : result.error === "retry"
                        ? "device_rss.retry"
                        : result.error === "invalid"
                          ? "device_rss.invalid"
                          : "device_rss.failed",
          ),
        )
        return
      }
      const snapshot = await reload()
      if (input.type === "add" && result.id) {
        const data = snapshot ?? useRss.getState()
        showFeed(result.id, data)
        // Open immediately. A slow provider must not block reading or later hijack navigation.
        if (result.added) void classifySubscription(result.id, data)
        else toast.success(t("device_rss.saved"))
      }
      return result
    } finally {
      setBusy(false)
    }
  }
  return { run, busy }
}
function match(item: DeviceItem, collection: boolean, active: Set<string>) {
  return collection ? !!item.star : active.has(item.feedId)
}
export function useDeviceTimeline(base: string[]) {
  const { feedId, entryId, isCollection, view } = useRouteParams()
  const { feeds, items } = useRss()
  const loggedIn = useIsLoggedIn()
  const only = isDeviceId(feedId) || (IN_ELECTRON && !!isCollection)
  const supported =
    only ||
    ((view === FeedViewType.Articles || view === FeedViewType.All) &&
      (isCollection || !feedId || feedId === ROUTE_FEED_PENDING))
  const unread = useGeneralSettingKey("unreadOnly")
  const order = useGeneralSettingKey("timelineSortOrder")
  const { run, busy } = useRssCommands()
  const priority = useMemo(
    () => new Set(feeds.filter((f) => f.followLevel === "priority").map((f) => f.id)),
    [feeds],
  )
  const prioritize = supported && !only && priority.size > 0 && !(order === "asc" && unread)
  const ids = useMemo(() => {
    if (feedId === HIDDEN_FOLDER) return []
    if (!supported && !items.length) return base
    const other = only ? [] : base.filter((id) => !isDeviceId(id))
    if (!supported) return other
    const active = expandIds(feeds, only && feedId ? [feedId] : undefined)
    const local = items
      .filter(
        (i) =>
          (feedId === WEB_CLIP_FOLDER ? isSavedClip(i) : match(i, !!isCollection, active)) &&
          (!unread || !i.read || isCollection || i.id === entryId),
      )
      .map((i) => i.id)
    if (!local.length) return other
    const data = entryActions.getFlattenMapEntries()
    const sign = order === "asc" && unread ? 1 : -1
    const sorted = [...other, ...local].sort(
      (a, b) => sign * (Number(data[a]?.publishedAt) - Number(data[b]?.publishedAt)),
    )
    return prioritize ? prioritizeWithinDays(sorted, data, priority) : sorted
  }, [
    supported,
    items,
    feeds,
    feedId,
    entryId,
    base,
    isCollection,
    unread,
    only,
    order,
    priority,
    prioritize,
  ])
  useEffect(() => {
    if (!entryId || !isDeviceId(entryId)) return
    let live = true
    void request({ type: "body", id: entryId }).then(({ body }) => {
      if (live && body !== undefined)
        entryActions.updateEntryContentInSession({ entryId, content: body || "<p></p>" })
    })
    return () => {
      live = false
    }
  }, [entryId, feeds])
  return {
    ids,
    priority,
    prioritize,
    only: only || (!loggedIn && supported && IN_ELECTRON),
    busy,
    refresh: async () => {
      if (supported && !isCollection && feedId !== HIDDEN_FOLDER) {
        if (feedId?.startsWith("rss-group-")) {
          const folder = folderName(feeds, feedId)
          if (folder !== undefined) await run({ type: "refresh", folder })
        } else await run({ type: "refresh", id: only ? feedId : undefined })
      }
    },
  }
}

export function useDeviceUnread(view: FeedViewType) {
  return useRss((s) => {
    if (view !== FeedViewType.Articles && view !== FeedViewType.All) return 0
    const feeds = expandIds(s.feeds)
    return s.items.reduce((n, i) => n + Number(!i.read && feeds.has(i.feedId)), 0)
  })
}
