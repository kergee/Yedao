import { describe, expect, it } from "vitest"

import { groupBySource } from "./source-groups"

describe("source view", () => {
  const entries = {
    a1: { feedId: "rss-a", publishedAt: new Date(100) },
    a2: { feedId: "rss-a", publishedAt: new Date(200) },
    a3: { feedId: "rss-a", publishedAt: new Date(300) },
    b1: { feedId: "cloud", publishedAt: new Date(250).toISOString() },
    b2: { feedId: "cloud", publishedAt: 50 },
    b3: { feedId: "cloud", publishedAt: 30 },
  }
  const ids = ["a1", "b3", "a2", "b2", "b1", "a3"]

  it("orders groups and rows by newest publication independent of the timeline preference", () => {
    const { headings, entriesIds } = groupBySource(ids, entries, new Set())
    expect(entriesIds).toEqual(["a3", "a2", "b1", "b2"])
    expect([...headings.keys()]).toEqual([0, 2])
    expect(headings.get(0)).toMatchObject({
      latest: 300,
      feedId: "rss-a",
      expandable: true,
      expanded: false,
    })
    expect(ids[0]).toBe("a1")
  })

  it("puts priority sources first without changing their post order or expansion", () => {
    const { headings, entriesIds } = groupBySource(
      ids,
      entries,
      new Set(["feed:cloud"]),
      new Set(["cloud"]),
    )
    expect(entriesIds).toEqual(["b1", "b2", "b3", "a3", "a2"])
    expect(headings.get(0)).toMatchObject({ priority: true, expanded: true })
    expect(headings.get(3)?.priority).toBe(false)
  })

  it("expands just the requested source and updates keyboard navigation offsets", () => {
    const { headings, entriesIds } = groupBySource(ids, entries, new Set(["feed:rss-a"]))
    expect(entriesIds).toEqual(["a3", "a2", "a1", "b1", "b2"])
    expect(headings.get(0)?.expanded).toBe(true)
    expect(headings.get(3)?.feedId).toBe("cloud")
  })

  it("never reintroduces filtered rows, duplicates or unavailable records", () => {
    const result = groupBySource(["a1", "a2", "missing", "a2"], entries, new Set(["feed:rss-a"]))
    expect(result.entriesIds).toEqual(["a2", "a1"])
    expect(result.headings.get(0)?.expandable).toBe(false)
    expect(groupBySource([], entries, new Set()).headings.size).toBe(0)
  })

  it("does not merge an inbox with a feed sharing its ID or lose undated rows", () => {
    const mixed = {
      ...entries,
      inbox: { inboxHandle: "cloud", publishedAt: 300 },
      missing: { publishedAt: "invalid" },
      another: {},
      other: {},
    }
    const result = groupBySource(["b1", "inbox", "missing", "another", "other"], mixed, new Set())
    expect(result.entriesIds).toEqual(["inbox", "b1", "missing", "another", "other"])
    expect(result.headings.size).toBe(5)
  })
})
