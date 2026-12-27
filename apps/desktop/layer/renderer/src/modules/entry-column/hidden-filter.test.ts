import type { HiddenEntry } from "@follow/shared/device-rss"
import { describe, expect, it } from "vitest"
import { filterHidden, hiddenTitle } from "./hidden-filter"
import type { HiddenPeriod } from "./hidden-filter"

const now = new Date(2026, 4, 31, 14)
const entries: HiddenEntry[] = [0, 6, 7, 29, 30, 92, 93].map((days) => ({
  id: String(days),
  feedId: "example",
  title: "Article " + days,
  clipTitle: days === 6 ? "Research" : null,
  star: days === 6 ? 1 : 0,
  read: 0,
  published: 0,
  hiddenAt: new Date(2026, 4, 31 - days, 5).getTime(),
}))
const names = new Map([["example", "News"]])
const find = (period: HiddenPeriod, q = "") =>
  filterHidden(entries, names, period, q, new Set(["92"]), now).map((i) => i.id)
describe("hidden entry filters", () => {
  it("uses local calendar days and clamps a short month", () => {
    expect(find("today")).toEqual(["0"])
    expect(find("week")).toEqual(["0", "6"])
    expect(find("month")).toEqual(["0", "6", "7", "29"])
    expect(find("older")).toEqual(["93"])
  })
  it("combines original and saved titles, feed names and body hits with time limits", () => {
    expect(find("week", "article 6")).toEqual(["6"])
    expect(find("month", "research")).toEqual(["6"])
    expect(find("today", "news")).toEqual(["0"])
    expect(find("all", "body")).toEqual(["92"])
    expect(hiddenTitle(entries[1]!)).toBe("Research")
  })
})
