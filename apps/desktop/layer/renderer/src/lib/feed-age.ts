import type { DeviceFeed } from "@follow/shared/device-rss"
import { create } from "zustand"

export const filters = [
  "all",
  "months1",
  "months3",
  "months6",
  "months12",
  "failedOnly",
  "unknown",
  "paused",
] as const
export type AgeFilter = (typeof filters)[number]
export const useAgeFilter = create<{ filter: AgeFilter }>(() => ({ filter: "all" }))

export function matchesAge(feed: DeviceFeed, filter: AgeFilter, now = new Date()) {
  switch (filter) {
    case "all":
      return true
    case "failedOnly":
      return !!feed.failed
    case "paused":
      return !!feed.paused
    case "unknown":
      return !feed.latest && !feed.failed
    default: {
      if (feed.failed || !feed.latest) return false
      const cutoff = new Date(now)
      const day = cutoff.getDate()
      cutoff.setDate(1)
      cutoff.setMonth(cutoff.getMonth() - Number(filter.slice(6)))
      cutoff.setDate(
        Math.min(day, new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate()),
      )
      return feed.latest <= cutoff.getTime()
    }
  }
}
