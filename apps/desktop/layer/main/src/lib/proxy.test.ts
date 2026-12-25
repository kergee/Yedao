import { session } from "electron"
import { it, expect, vi } from "vitest"
import { applyNetwork, browserRules, currentNetwork } from "./proxy"
import { normalizeNetwork, storedNetwork } from "../network"
import { store } from "./store"
vi.mock("electron", () => ({ session: { defaultSession: { setProxy: vi.fn() } } }))
vi.mock("./store", () => ({ store: { get: vi.fn() } }))
const address = "http://127.0.0.1:7890"
it("migrates old routes without overriding a saved address", () => {
  const config = normalizeNetwork()
  const old = JSON.parse(JSON.stringify(config))
  delete old.other
  expect(storedNetwork(old, address)).toEqual({ ...config, address })
  expect(storedNetwork({ ...old, address }, "http://example.org").address).toBe(address)
  expect(storedNetwork(config, address).address).toBe("")
  vi.mocked(store.get).mockReturnValueOnce(undefined).mockReturnValueOnce(address)
  expect(currentNetwork().address).toBe(address)
})
it("orders DIRECT before the shared proxy and bypasses private hosts", () => {
  const rules = browserRules("auto", address)
  expect(rules.proxyRules).toBe("direct://," + address)
  expect(rules.proxyBypassRules).toContain("192.168.0.0/16")
  expect(rules.proxyBypassRules).toContain("*.local")
})
it("does not use the OS proxy in direct mode", () => {
  expect(browserRules("direct", address)).toEqual({ mode: "direct" })
  expect(browserRules("auto", "")).toEqual({ mode: "direct" })
})
it("does not fall back to direct in proxy-only mode", () => {
  expect(browserRules("proxy", address).proxyRules).toBe(address)
  expect(browserRules("proxy", "").proxyRules).not.toContain("direct")
})
it("updates the session on changes without resetting identical rules", async () => {
  const next = { ...normalizeNetwork(), address }
  await applyNetwork(next)
  await applyNetwork(next)
  expect(session.defaultSession.setProxy).toHaveBeenCalledTimes(1)
  await applyNetwork({ ...next, other: "direct" })
  expect(session.defaultSession.setProxy).toHaveBeenLastCalledWith({ mode: "direct" })
})
