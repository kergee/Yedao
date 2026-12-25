import { describe, expect, it } from "vitest"

import { matchesAge } from "./feed-age"

describe("local feed inactivity", () => {
  const now = new Date(2024, 2, 31, 12)
  const feed = {
    title: "Demo",
    view: 0,
    id: "x",
    home: "",
    checked: now.getTime(),
    failed: 0,
    latest: new Date(2024, 1, 29, 12).getTime(),
  }
  it("clamps leap months and measures from publication", () => {
    expect(matchesAge(feed, "months1", now)).toBe(true)
    expect(matchesAge({ ...feed, latest: feed.latest + 1 }, "months1", now)).toBe(false)
    expect(matchesAge(feed, "months3", now)).toBe(false)
    expect(matchesAge({ ...feed, latest: new Date(2023, 8, 30).getTime() }, "months6", now)).toBe(
      true,
    )
    expect(matchesAge({ ...feed, latest: new Date(2023, 2, 31).getTime() }, "months12", now)).toBe(
      true,
    )
  })
  it("keeps failure and unknown dates out of age bands", () => {
    expect(matchesAge({ ...feed, failed: 1 }, "months1", now)).toBe(false)
    expect(matchesAge({ ...feed, latest: null }, "months1", now)).toBe(false)
    expect(matchesAge({ ...feed, latest: null }, "unknown", now)).toBe(true)
    expect(matchesAge({ ...feed, paused: 1 }, "paused", now)).toBe(true)
  })
})
