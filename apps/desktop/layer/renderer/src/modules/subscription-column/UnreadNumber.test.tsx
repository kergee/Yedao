import { initializeDayjs } from "@follow/components/dayjs"
import { getStorageNS } from "@follow/utils/ns"
import * as React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { setRelaxedReading } from "~/atoms/relaxed-reading"

import { UnreadNumber } from "./UnreadNumber"

const settings = vi.hoisted(() => ({ showCount: true }))
vi.mock("~/atoms/settings/ui", () => ({ useUISettingKey: () => settings.showCount }))
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

describe("relaxed sidebar", () => {
  beforeAll(() => {
    vi.stubGlobal("React", React)
    initializeDayjs()
  })
  afterEach(() => {
    settings.showCount = true
    setRelaxedReading(false)
  })
  afterAll(() => vi.unstubAllGlobals())

  const time = "2026-01-01T10:00:00.000Z"
  const render = (unread: number, latest?: number | string | null) =>
    renderToStaticMarkup(<UnreadNumber unread={unread} latest={latest} />)

  it("replaces counts with dots and keeps the original preference when disabled", () => {
    expect(render(2345, time)).toContain(">2345<")
    setRelaxedReading(true)
    expect(localStorage.getItem(getStorageNS("relaxed-reading"))).toBe("true")
    expect(render(2345)).toContain("round-cute-fi")
    expect(render(2345, time)).not.toContain("2345")
    expect(render(2345, time)).toContain("round-cute-fi")
    setRelaxedReading(false)
    expect(render(2345, time)).toContain(">2345<")
    settings.showCount = false
    expect(render(2345, time)).toContain("round-cute-fi")
    expect(render(2345, time)).not.toContain("<time")
  })

  it("keeps the latest publication visible for fully read feeds without inventing dates", () => {
    setRelaxedReading(true)
    expect(render(0, Date.parse(time))).toContain(time)
    expect(render(0, time)).not.toContain("round-cute-fi")
    expect(render(0, null)).toBe("")
    expect(render(1, null)).not.toContain("<time")
    expect(render(1, "invalid")).not.toContain("<time")
  })
})
