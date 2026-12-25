import type { DeviceFeed, DeviceItem } from "@follow/shared/device-rss"
import { describe, expect, it, vi } from "vitest"

import {
  expandIds,
  folderId,
  groupFeeds,
  keepManualFolders,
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
  it("keeps manual choices in a new model preview without freezing other sources", () => {
    const plan = feeds.map((f) => ({ id: f.id, folder: "AI", topic: "topic" }))
    const next = keepManualFolders([{ ...feeds[0]!, manualFolder: 1 }, ...feeds.slice(1)], plan)
    expect(next.map((f) => f.folder)).toEqual(["Mixed", "AI", "AI"])
    expect(next[0]?.manual).toBe(true)
    expect(plan[0]?.folder).toBe("AI")
  })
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
  it("groups summaries from all batches in one request", async () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...feeds[0]!, id: String(i) }))
    const ask = vi
      .fn()
      .mockResolvedValueOnce(JSON.stringify(many.slice(0, 24).map((_, i) => [i, "science"])))
      .mockResolvedValueOnce('[[24,"?"]]')
      .mockResolvedValueOnce(JSON.stringify([["Science", many.slice(0, 24).map((_, i) => i)]]))
    const plan = await organizeFeeds(many, [], "en", ask, vi.fn())
    expect(plan).toHaveLength(25)
    expect(plan[24]?.folder).toBe("")
    expect(ask).toHaveBeenCalledTimes(3)
    expect(JSON.parse(ask.mock.calls[2]![1])).toHaveLength(24)
  })
  it.each(['[["A",[0,0,2]]]', '[["A",[0,1]]]', '[["A",[0,1,3]]]', "bad"])(
    "rejects an invalid partition %s",
    async (text) => {
      const ask = vi
        .fn()
        .mockResolvedValueOnce('[[0,"X"],[1,"Y"],[2,"Z"]]')
        .mockResolvedValueOnce(text)
      await expect(organizeFeeds(feeds, items, "en", ask, vi.fn())).rejects.toThrow()
    },
  )
})
