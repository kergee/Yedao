import type { DeviceFeed, DeviceItem } from "@follow/shared/device-rss"
import { FOLLOW_FOLDERS } from "@follow/shared/device-rss"
import { describe, expect, it, vi } from "vitest"

import {
  chooseExistingFolder,
  expandIds,
  folderId,
  groupFeeds,
  prioritizeWithinDays,
  prepareOrganization,
  organizeFeeds,
  sampleFeeds,
} from "./smart-folders"
const feeds = [
  { id: "rss-f1", category: "Mixed", title: "A" },
  { id: "rss-f2", category: "Mixed", title: "B" },
  { id: "rss-f3", title: "C" },
] as DeviceFeed[]
const items = Array.from({ length: 30 }, (_, i) => ({
  title: `Post ${i} https://site.test`,
  feedId: "rss-f1",
  description: "private",
})) as DeviceItem[]
describe("follow levels", () => {
  it("uses one main scope for visible articles, unread totals and mark-all, preserving explicit folders", () => {
    const local: DeviceFeed[] = [
      { ...feeds[0]!, followLevel: "priority" },
      { ...feeds[1]!, followLevel: "occasional" },
      feeds[2]!,
    ]
    expect([...expandIds(local)]).toEqual(["rss-f1", "rss-f3"])
    expect(expandIds(local, [folderId("Mixed")])).toContain("rss-f2")
    expect(expandIds(local, ["rss-f2"])).toContain("rss-f2")
    expect(expandIds(local, [FOLLOW_FOLDERS.priority])).toEqual(
      new Set([FOLLOW_FOLDERS.priority, "rss-f1"]),
    )
    expect(expandIds(local, [FOLLOW_FOLDERS.occasional])).toEqual(
      new Set([FOLLOW_FOLDERS.occasional, "rss-f2"]),
    )
    expect(expandIds(local, [folderId("rss-priority")])).not.toContain("rss-f1")
    expect(expandIds(local, []).size).toBe(0)
  })

  it("keeps day boundaries and chronological order inside each level", () => {
    const sorted = ["a", "b", "c", "d", "e", "f"]
    const entries = Object.fromEntries(
      sorted.map((id, i) => [
        id,
        {
          publishedAt: new Date(2026, 11, i < 4 ? 29 : 28, 20 - i),
          feedId: ["b", "d", "f"].includes(id) ? "star" : "other",
        },
      ]),
    )
    expect(prioritizeWithinDays(sorted, entries, new Set(["star"]))).toEqual([
      "b",
      "d",
      "a",
      "c",
      "f",
      "e",
    ])
    expect(prioritizeWithinDays(sorted, entries, new Set())).toBe(sorted)
  })
})

describe("automatic classification of a new local subscription", () => {
  const feed = { ...feeds[2]!, title: "Coding <https://private.test/path> token=secret" }
  const snapshot = {
    feeds,
    folders: ["Mixed", "Development", "", "待识别"],
    items: [
      ...items,
      ...items.map((x) => ({ ...x, feedId: feed.id, title: "Tutorial " + x.title })),
    ],
  }

  it("sends only the new source's cleaned sample and once per real folder", async () => {
    const ask = vi.fn().mockResolvedValue('```json\n{"folder":2}\n```')
    expect(await chooseExistingFolder(feed, snapshot, ask)).toBe("Development")
    expect(ask).toHaveBeenCalledTimes(1)
    const data = JSON.parse(ask.mock.calls[0]![1])
    expect(data.folders).toEqual([
      [1, "Mixed"],
      [2, "Development"],
    ])
    expect(data.headlines).toHaveLength(12)
    expect(data.headlines.every((s: string) => s.startsWith("Tutorial"))).toBe(true)
    expect(JSON.stringify(data)).not.toMatch(/private|secret|site.test|rss-f/)
  })

  it.each([
    '{"folder":0}',
    '{"folder":-1}',
    '{"folder":3}',
    '{"folder":1.5}',
    '{"folder":"New"}',
    '{"folder":1,"other":2}',
    "null",
    "not JSON",
  ])("keeps the feed unclassified on %s", async (answer) => {
    expect(await chooseExistingFolder(feed, snapshot, async () => answer)).toBe("")
  })

  it("skips assigned feeds and empty lists and tolerates provider failure", async () => {
    const ask = vi.fn().mockRejectedValue(new Error("offline"))
    expect(await chooseExistingFolder(feed, { feeds: [feed], items }, ask)).toBe("")
    expect(await chooseExistingFolder(feeds[0]!, snapshot, ask)).toBe("")
    expect(ask).not.toHaveBeenCalled()
    expect(await chooseExistingFolder(feed, snapshot, ask)).toBe("")
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe("smart folders", () => {
  it("samples the archive without raw addresses, descriptions or duplicate headlines", () => {
    const data = sampleFeeds(feeds, [...items, ...items])
    expect(data[0]?.[2]).toHaveLength(12)
    expect(data[0]?.[2]).toContain("Post 29")
    expect(JSON.stringify(data)).not.toMatch(/site.test|private|rss-f/)
  })
  it("preserves membership when filtering by a folder or source", () => {
    expect(groupFeeds(feeds).size).toBe(2)
    expect(
      [...expandIds(feeds, [folderId("Mixed")])].filter((id) => id.startsWith("rss-f")),
    ).toEqual(["rss-f1", "rss-f2"])
    expect(expandIds(feeds, [folderId("")]).has("rss-f3")).toBe(true)
    expect(expandIds(feeds, ["rss-f1"]).has("rss-f2")).toBe(false)
  })
  const articles = feeds.map((f) => ({ feedId: f.id, title: "Recent title" })) as DeviceItem[]
  it("includes imported groups by default, preserving manually pinned sources only on request", async () => {
    const pinned = [{ ...feeds[0]!, manualFolder: 1 }, ...feeds.slice(1)]
    const input = prepareOrganization(pinned, articles.slice(0, 2), true)
    expect(input.samples).toEqual([
      [0, "B", ["Recent title"]],
      [1, "C", []],
    ])
    expect(prepareOrganization(pinned, articles.slice(0, 2)).samples).toHaveLength(3)
    expect(prepareOrganization(pinned, []).total).toBe(2)
    const ask = vi
      .fn()
      .mockResolvedValueOnce('[[0,"Science"]]')
      .mockResolvedValueOnce('[["Books",[0]]]')
    const { plan } = await organizeFeeds(input, "en", ask, vi.fn())
    expect(plan).toHaveLength(3)
    expect(plan.find((a) => a.id === "rss-f1")).toMatchObject({ folder: "Mixed", manual: true })
    expect(plan.find((a) => a.id === "rss-f2")).toMatchObject({ folder: "Books" })
    expect(plan.find((a) => a.id === "rss-f3")).toMatchObject({ folder: "" })
  })

  it("uses only site hints without headlines and ignores old categories and feed endpoints", async () => {
    const imported = feeds.map((f) => ({
      ...f,
      manualFolder: 1,
      category: "Old label",
      paused: 1,
      topic: "Old topic",
      home: "https://secret.invalid/path?token=abc",
    }))
    const input = prepareOrganization(imported, articles.slice(0, 1))
    expect(input.withoutTitles).toEqual(new Set(["rss-f2", "rss-f3"]))
    const ask = vi
      .fn()
      .mockResolvedValueOnce('[[0,"Coding"],[1,"Books"],[2,"?"]]')
      .mockResolvedValueOnce('[["Dev",[0]],["Reading",[1]]]')
    const result = await organizeFeeds(input, "en", ask, vi.fn(), new Map(), {
      "rss-f1": { host: "notneeded.org" },
      "rss-f2": { host: "books.org", description: "Short fiction" },
    })
    expect(JSON.parse(ask.mock.calls[0]![1])).toEqual([
      [0, "A", ["Recent title"]],
      [1, "B", [], { host: "books.org", description: "Short fiction" }],
      [2, "C", []],
    ])
    expect(JSON.stringify(ask.mock.calls)).not.toMatch(
      /Old label|Old topic|token=|secret.invalid|notneeded.org/,
    )
    expect(result.plan.map((a) => a.folder)).toEqual(["Dev", "Reading", ""])
    expect(result.review).toEqual(new Set(["rss-f3"]))
    expect(result.plan.every((a) => !a.manual)).toBe(true)
    expect(prepareOrganization(imported, [], true).total).toBe(0)
  })
  it("can preview an all-unknown set without guessing or issuing a final grouping request", async () => {
    const ask = vi.fn().mockResolvedValue('[[0,"?"],[1,"？"],[2,"待识别"]]')
    const result = await organizeFeeds(prepareOrganization(feeds, []), "zh-CN", ask, vi.fn())
    expect(ask).toHaveBeenCalledTimes(1)
    expect(result.review.size).toBe(3)
    expect(result.plan.every((a) => !a.folder)).toBe(true)
  })
  it("handles a large library and reuses valid batches on retry in the same session", async () => {
    const many = Array.from({ length: 145 }, (_, i) => ({
      ...feeds[0]!,
      id: String(i),
      manualFolder: i < 65 ? 1 : 0,
    }))
    const articles = many
      .slice(0, 137)
      .map((f) => ({ feedId: f.id, title: "Topic" })) as DeviceItem[]
    const input = prepareOrganization(many, articles)
    expect(input.total).toBe(8)
    expect(input.withoutTitles.size).toBe(8)
    const saved = new Map()
    const progress = vi.fn()
    let fail = true
    const ask = vi.fn(async (_prompt: string, data: string) => {
      const arr = JSON.parse(data) as [number, string, string[]?][]
      if (arr[0]!.length === 2) {
        if (fail) throw new Error("HTTP 429")
        return JSON.stringify({ folders: [{ name: "Books", ids: arr.map(([i]) => String(i)) }] })
      }
      return (
        "<think>...</think>\n```json\n" +
        JSON.stringify({ topics: arr.map(([i]) => ({ index: String(i), topic: "books" })) }) +
        "\n```"
      )
    })
    await expect(organizeFeeds(input, "en", ask, progress, saved)).rejects.toThrow("HTTP 429")
    fail = false
    const { plan, review } = await organizeFeeds(input, "en", ask, progress, saved)
    expect(progress.mock.calls.flat()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 8])
    expect(ask).toHaveBeenCalledTimes(9)
    expect(review.size).toBe(0)
    expect(new Set(plan.map((a) => a.id)).size).toBe(145)
    expect(plan.filter((a) => a.folder === "Books")).toHaveLength(145)
    expect(plan.filter((a) => a.manual)).toHaveLength(0)
  })

  it("keeps missing, uncertain and conflicting assignments for manual review", async () => {
    const input = prepareOrganization(feeds, articles)
    const ask = vi
      .fn()
      .mockResolvedValueOnce('[[0,"X"],["1","Y"],["2","Z"]]')
      .mockResolvedValueOnce('[["A",["0",2]],["B",[0]]]')
    const { plan, review } = await organizeFeeds(input, "en", ask, vi.fn())
    expect(review).toEqual(new Set(["rss-f1", "rss-f2"]))
    expect(plan.map((a) => a.folder)).toEqual(["A", "", ""])
    const incomplete = vi
      .fn()
      .mockResolvedValueOnce('[[0,"?"],[2,"X"]]')
      .mockResolvedValueOnce('[["AI",[2,2]]]')
    const next = await organizeFeeds(input, "en", incomplete, vi.fn())
    expect(next.review).toEqual(review)
    expect(next.plan.map((a) => a.folder)).toEqual(["AI", "", ""])
  })

  it.each(['[["A",[0,1,3]]]', '[["A",[1.5]]]', '[["A",[""]]]', '[["A",[]]]', "bad"])(
    "rejects an untrustworthy result %s",
    async (text) => {
      const ask = vi
        .fn()
        .mockResolvedValueOnce('[[0,"X"],[1,"Y"],[2,"Z"]]')
        .mockResolvedValueOnce(text)
      await expect(
        organizeFeeds(prepareOrganization(feeds, articles), "en", ask, vi.fn()),
      ).rejects.toThrow()
    },
  )
  it("does not keep invalid or empty results for the next attempt", async () => {
    const input = prepareOrganization(feeds, articles)
    const saved = new Map()
    const ask = vi.fn().mockResolvedValueOnce("not json").mockResolvedValueOnce('[[0,"?"]]')
    await expect(organizeFeeds(input, "en", ask, vi.fn(), saved)).rejects.toThrow("format")
    await expect(organizeFeeds(input, "en", ask, vi.fn(), saved)).rejects.toThrow("empty")
    expect(saved.size).toBe(0)
  })
})
