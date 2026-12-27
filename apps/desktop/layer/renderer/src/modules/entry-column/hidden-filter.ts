import type { HiddenEntry } from "@follow/shared/device-rss"

export const periods = ["all", "today", "week", "month", "older"] as const
export type HiddenPeriod = (typeof periods)[number]
export const hiddenTitle = (item: HiddenEntry) => (item.star && item.clipTitle) || item.title || ""

export function filterHidden(
  entries: HiddenEntry[],
  names: Map<string, string>,
  period: HiddenPeriod,
  needle: string,
  bodyMatches?: Set<string>,
  now = new Date(),
) {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (period === "week") start.setDate(start.getDate() - 6)
  if (period === "month") start.setDate(start.getDate() - 29)
  if (period === "older") {
    const day = start.getDate()
    start.setDate(1)
    start.setMonth(start.getMonth() - 3)
    start.setDate(Math.min(day, new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate()))
  }
  return entries.filter((item) => {
    if (
      period !== "all" &&
      (period === "older" ? item.hiddenAt >= start.getTime() : item.hiddenAt < start.getTime())
    )
      return false
    return (
      !needle ||
      bodyMatches?.has(item.id) ||
      [item.title, item.clipTitle, names.get(item.feedId)].some((text) =>
        text?.toLowerCase().includes(needle),
      )
    )
  })
}
