import { afterEach, describe, expect, it, vi } from "vitest"

afterEach(() => {
  vi.doUnmock("@follow/shared/constants")
  vi.resetModules()
})

describe("desktop preferences", () => {
  it("limits local controls to on-device display and direct integrations", async () => {
    vi.doMock("@follow/shared/constants", () => ({ IN_ELECTRON: true }))
    const { deviceIntegrations, isDevicePreference } = await import("./device-preferences")
    expect(deviceIntegrations).toHaveLength(10)
    expect(isDevicePreference("ui", "hideRecentReader")).toBe(true)
    expect(isDevicePreference("ui", "hideExtraBadge")).toBe(true)
    expect(isDevicePreference("general", "hidePrivateSubscriptionsInTimeline")).toBe(true)
    expect(isDevicePreference("general", "translation")).toBe(false)
    expect(isDevicePreference("integration", "enableCustomIntegration")).toBe(true)
    expect(isDevicePreference("integration", "unknown")).toBe(false)
    expect(isDevicePreference("ai", "enableObsidian")).toBe(false)
  })
  it("preserves the account controls on the web", async () => {
    vi.doMock("@follow/shared/constants", () => ({ IN_ELECTRON: false }))
    const { deviceIntegrations, deviceAppearance, deviceGeneral } =
      await import("./device-preferences")
    expect([...deviceIntegrations, ...deviceAppearance, ...deviceGeneral]).toEqual([])
  })
})
