import { afterEach, expect, it, vi } from "vitest"

import { isGuestAccessibleSettingTab } from "./constants"

afterEach(() => {
  vi.unstubAllGlobals()
})

it("allows local desktop tabs with no session but keeps account data gated", () => {
  vi.stubGlobal("electron", {})
  for (const tab of [
    "cli",
    "feeds",
    "notifications",
    "general",
    "appearance",
    "ai",
    "shortcuts",
    "integration",
    "spotlight",
    "data-control",
    "about",
  ]) {
    expect(isGuestAccessibleSettingTab(tab), tab).toBe(true)
  }
  for (const tab of ["list", "account", "plan"]) {
    expect(isGuestAccessibleSettingTab(tab), tab).toBe(false)
  }
})
it("does not enable desktop controls for web guests", () => {
  vi.stubGlobal("electron", undefined)
  expect(isGuestAccessibleSettingTab("cli")).toBe(false)
  expect(isGuestAccessibleSettingTab("feeds")).toBe(false)
  expect(isGuestAccessibleSettingTab("notifications")).toBe(false)
})
