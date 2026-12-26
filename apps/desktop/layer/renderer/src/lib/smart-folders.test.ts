import type { DeviceFeed, DeviceItem } from "@follow/shared/device-rss"
import { describe, expect, it, vi } from "vitest"

import {
  expandIds,
  folderId,
  groupFeeds,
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
  it("skips fixed and empty sources, with the option to reclassify imported groups", async () => {
    const pinned = [{ ...feeds[0]!, manualFolder: 1 }, ...feeds.slice(1)]
    const input = prepareOrganization(pinned, articles.slice(0, 2))
    expect(input.samples).toEqual([[0, "B", ["Recent title"]]])
    expect(prepareOrganization(pinned, articles.slice(0, 2), false).samples).toHaveLength(2)
    expect(prepareOrganization(pinned, []).total).toBe(0)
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
    expect(input.total).toBe(4)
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
    expect(progress.mock.calls.flat()).toEqual([1, 2, 3, 4, 4])
    expect(ask).toHaveBeenCalledTimes(5)
    expect(review.size).toBe(0)
    expect(new Set(plan.map((a) => a.id)).size).toBe(145)
    expect(plan.filter((a) => a.folder === "Books")).toHaveLength(72)
    expect(plan.filter((a) => a.manual)).toHaveLength(65)
  })

  it("keeps missing, uncertain and conflicting assignments for manual review", async () => {
    const input = prepareOrganization(feeds, articles)
    const ask = vi
      .fn()
      .mockResolvedValueOnce('[[0,"X"],["1","Y"],["2","Z"]]')
      .mockResolvedValueOnce('[["A",["0",2]],["B",[0]]]')
    const { plan, review } = await organizeFeeds(input, "en", ask, vi.fn())
    expect(review).toEqual(new Set(["rss-f1", "rss-f2"]))
    expect(plan.map((a) => a.folder)).toEqual(["Mixed", "Mixed", "A"])
    const incomplete = vi
      .fn()
      .mockResolvedValueOnce('[[0,"?"],[2,"X"]]')
      .mockResolvedValueOnce('[["AI",[2,2]]]')
    const next = await organizeFeeds(input, "en", incomplete, vi.fn())
    expect(next.review).toEqual(review)
    expect(next.plan.map((a) => a.folder)).toEqual(["Mixed", "Mixed", "AI"])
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
