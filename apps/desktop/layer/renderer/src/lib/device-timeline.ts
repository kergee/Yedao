import type { RecentItem } from "@follow/shared/device-rss"
import { isDeviceId } from "@follow/shared/device-rss"
import { getEntry } from "@follow/store/entry/getter"
import { entryActions } from "@follow/store/entry/store"
import { useSubscriptionStore } from "@follow/store/subscription/store"

import { deviceRequest } from "./device-rule-settings"

let timeline: string[] = []
let byPosition = false
export function currentTimeline() {
  return [...timeline]
}
export function trackTimeline(ids: string[], positioned = false) {
  timeline = ids
  byPosition = positioned
  return () => {
    if (timeline === ids) {
      timeline = []
      byPosition = false
    }
  }
}
// Publication time no longer identifies what is above/below a row in a
// priority or grouped list. Never mark collapsed entries or a stale selection.
export function timelineNeighbors(entryId: string | undefined, position: "above" | "below") {
  if (!byPosition) return
  const index = entryId ? timeline.indexOf(entryId) : -1
  if (index < 0) return []
  return position === "above" ? timeline.slice(0, index) : timeline.slice(index + 1)
}
function excerpt(html: string) {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content.textContent?.trim().slice(0, 700) ?? ""
}
export function timelineText() {
  const feeds = useSubscriptionStore.getState().data
  return timeline
    .slice(0, 100)
    .map((id) => getEntry(id))
    .filter((e) => e && !e.inboxHandle && !feeds[e.feedId ?? ""]?.isPrivate)
    .slice(0, 20)
    .map((e) =>
      e ? [e.title, e.publishedAt, excerpt(e.description || e.content || "")].join("\n") : "",
    )
    .join("\n\n")
}

export async function recentTimelineText() {
  const { recent, excluded } = await deviceRequest({ type: "recent" })
  if (!recent) throw new Error("Local library unavailable")
  const feeds = useSubscriptionStore.getState().data
  const skip = new Set(excluded)
  const entries: RecentItem[] = [...recent]
  for (const e of Object.values(entryActions.getFlattenMapEntries())) {
    if (
      !e ||
      !e.feedId ||
      isDeviceId(e.id) ||
      isDeviceId(e.feedId) ||
      e.inboxHandle ||
      skip.has(e.id)
    )
      continue
    const feed = feeds[e.feedId]
    if (!feed || feed.isPrivate || feed.hideFromTimeline) continue
    const published = new Date(e.publishedAt).valueOf()
    if (!Number.isFinite(published)) continue
    entries.push({
      id: e.id,
      url: e.url || "",
      title: e.title || "",
      description: e.description || e.content || "",
      published,
    })
  }
  const seen = new Set<string>()
  const lines: string[] = []
  for (const item of entries.sort((a, b) => b.published - a.published)) {
    if (!Number.isFinite(new Date(item.published).valueOf())) continue
    const key = item.url || item.id
    if (seen.has(key)) continue
    seen.add(key)
    lines.push(
      [
        item.title?.slice(0, 500),
        new Date(item.published).toISOString(),
        isDeviceId(item.id) ? item.description?.slice(0, 700) : excerpt(item.description),
      ].join("\n"),
    )
    if (lines.length === 20) break
  }
  return lines.join("\n\n")
}
