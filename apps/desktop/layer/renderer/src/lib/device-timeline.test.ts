import { afterEach, describe, expect, it, vi } from "vitest"

import { getNextExecutions } from "../modules/ai-task/next-execution"
import { recentTimelineText, timelineNeighbors, trackTimeline } from "./device-timeline"

vi.mock("@follow/store/entry/getter", () => ({ getEntry: vi.fn() }))
vi.mock("@follow/store/subscription/store", () => ({
  useSubscriptionStore: {
    getState: () => ({
      data: { pub: {}, private: { isPrivate: true }, hidden: { hideFromTimeline: true } },
    }),
  },
}))
vi.mock("@follow/store/entry/store", () => ({
  entryActions: {
    getFlattenMapEntries: () =>
      ["pub", "private", "hidden", "inbox", "dupe", "blocked"].map((id) => ({
        id,
        feedId: ["inbox", "dupe", "blocked"].includes(id) ? "pub" : id,
        title: id,
        url: id === "dupe" ? "same" : id,
        publishedAt: new Date(20),
        inboxHandle: id === "inbox" ? "secret" : null,
      })),
  },
}))
vi.mock("./device-rule-settings", () => ({
  deviceRequest: async () => ({
    recent: [{ id: "rss-a", url: "same", title: "local", published: 30, description: "test" }],
    excluded: ["blocked"],
  }),
}))
afterEach(() => vi.useRealTimers())
it("uses displayed rows for relative read actions only on reordered timelines", () => {
  const clear = trackTimeline(["priority", "newer", "older"], true)
  try {
    expect(timelineNeighbors("newer", "above")).toEqual(["priority"])
    expect(timelineNeighbors("newer", "below")).toEqual(["older"])
    expect(timelineNeighbors("priority", "above")).toEqual([])
    expect(timelineNeighbors("gone", "below")).toEqual([])
  } finally {
    clear()
  }
  expect(timelineNeighbors("newer", "above")).toBeUndefined()
})
describe("scheduled reading", () => {
  it("includes device-only subscriptions and public cloud entries exactly once", async () => {
    const text = await recentTimelineText()
    expect(text).toContain("local")
    expect(text).toContain("pub")
    expect(text).not.toMatch(/private|hidden|inbox|dupe|blocked/)
  })
  it("clamps to month end, restores the 31st, and never repeats a due time", () => {
    vi.useFakeTimers()
    const now = new Date(2025, 0, 31, 9)
    vi.setSystemTime(now)
    const timeOfDay = now.toISOString()
    expect(
      getNextExecutions({ type: "monthly", dayOfMonth: 31, timeOfDay }, 2).map((d) => d.date()),
    ).toEqual([28, 31])
    expect(getNextExecutions({ type: "once", date: timeOfDay }, 1)).toEqual([])
    expect(getNextExecutions({ type: "daily", timeOfDay }, 1)[0]!.date()).toBe(1)
  })
})
