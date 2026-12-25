import { describe, expect, it } from "vitest"

import {
  applyRanking,
  digestInput,
  feedAddress,
  mergeRanking,
  rankLocally,
  topicsFromResponse,
} from "./timeline-insights"

const story = (id: string, title: string, text = "") => ({
  id,
  title,
  text,
  date: 10,
  source: "demo",
  url: "",
  feedId: "1",
})
const rules = ["校园", "开发", "人工智能", "开源", "重要", "笔记"].map((pattern) => ({
  pattern,
  id: pattern,
  patternType: "keyword" as const,
  color: "#123456",
  enabled: true,
  caseSensitive: false,
}))
describe("timeline insights", () => {
  it("retains short articles and samples large ones within a shared budget", () => {
    const text = `start${"x".repeat(150)}middle${"x".repeat(150)}finish`
    const output = digestInput([story("a", "1", text), story("b", "2", "short")], 95)
    expect(output[1]?.body).toBe("short")
    expect(output[0]?.body).toMatch(/start[\s\S]+middle[\s\S]+finish/)
    expect(output[0]?.body.length).toBeLessThanOrEqual(90)
  })
  it("prioritizes first Spotlight hit, suppresses duplicates, preserves every article", () => {
    const rows = rankLocally(
      [story("1", "开发者介绍工具"), story("2", "笔记", "校园"), story("3", "开发者介绍工具！")],
      [],
      rules,
      10,
    )
    expect(rows.map((r) => r.story.id)).toEqual(["2", "1", "3"])
    expect(rows[0]?.priority).toBe(6)
    expect(applyRanking(rows, "[1,1,0]")).toEqual(["1", "2", "3"])
    expect(() => applyRanking(rows, "[9]")).toThrow()
  })
  it("keeps private articles in place while filtering", () => {
    expect(mergeRanking(["a", "private", "b", "new"], ["gone", "b", "a"])).toEqual([
      "b",
      "private",
      "a",
      "new",
    ])
  })
  it("rejects urls and limits suggested keywords", () => {
    expect(
      topicsFromResponse(
        '[["https://fake","no"],["AI","interest"],["AI","tech"],["RSS","abc"],["教育","a"],["额外","b"]]',
      ),
    ).toEqual([
      ["AI", "tech"],
      ["RSS", "abc"],
      ["教育", "a"],
    ])
    expect(() => topicsFromResponse("garbage")).toThrow()
  })
  it("only accepts clean https feed urls", () => {
    expect(feedAddress("https://example.org/feed#abc")).toBe("https://example.org/feed")
    for (const s of [
      "https://127.0.0.1/feed",
      "http://blog.com",
      "https://user:pwd@host.com",
      "https://demo.local/feed",
      "https://demo.com/rss?token=123",
    ])
      expect(feedAddress(s)).toBeUndefined()
  })
})
