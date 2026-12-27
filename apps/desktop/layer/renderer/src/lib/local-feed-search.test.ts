import type { DeviceFeed } from "@follow/shared/device-rss"
import { describe, expect, it } from "vitest"

import { searchLocalFeeds } from "./local-feed-search"

const feeds = [
  { id: "folder", title: "News", category: "InfoQ 阅读", home: "https://news.example" },
  { id: "domain", title: "资讯", home: "https://www.infoq.cn/private?token=secret" },
  { id: "contains", title: "每日 InfoQ", siteHost: "daily.example", home: "rsshub://example" },
  { id: "prefix", title: "InfoQ - 软件开发", category: "AI与机器学习", paused: 1, home: "" },
  { id: "exact", title: "Info Q", home: "https://example.org" },
] as DeviceFeed[]

function ids(query: string) {
  return searchLocalFeeds(feeds, query, "待识别").map((match) => match.feed.id)
}

describe("local feed search", () => {
  it("ranks names before hosts and folders, ignoring case, spacing and character width", () => {
    expect(ids("  ｉＮｆＯ q ")).toEqual(["exact", "prefix", "contains", "domain", "folder"])
    expect(feeds[0]?.id).toBe("folder")
  })

  it("finds paused feeds, unassigned feeds and website aliases", () => {
    expect(ids("机器学习")).toEqual(["prefix"])
    expect(ids("待识别").sort()).toEqual(["contains", "domain", "exact"])
    expect(ids("DAILY.example")).toEqual(["contains"])
    expect(ids("infoq.cn")).toEqual(["domain"])
  })

  it("does not search URLs beyond the host or return results for empty queries", () => {
    expect(ids("secret")).toEqual([])
    expect(ids("private")).toEqual([])
    expect(ids("  ")).toEqual([])
  })
})
