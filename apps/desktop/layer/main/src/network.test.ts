import { afterEach, it, expect, vi } from "vitest"
import { ProxyAgent } from "undici"
import {
  configureNetwork,
  normalizeNetwork,
  routedFetch,
  officialFetch,
  hubContext,
} from "./network"

const url = "https://example.org/"
const defaults = { ...normalizeNetwork(), address: "127.0.0.1:7890" }
afterEach(() => {
  vi.unstubAllGlobals()
  configureNetwork()
})
it("validates settings and defaults to auto", () => {
  expect(normalizeNetwork(defaults)).toEqual({
    address: "http://127.0.0.1:7890",
    rss: "auto",
    ai: "auto",
    official: "auto",
    hub: "auto",
    other: "auto",
  })
  for (const address of ["ftp://localhost", "http://x:y@foo", "http://abc/path", "127.0.0.1:70000"])
    expect(() => normalizeNetwork({ ...defaults, address })).toThrow()
})
it.each(["rss", "other"] as const)(
  "retries a failed %s connection via proxy exactly once",
  async (service) => {
    configureNetwork(defaults)
    const mock = vi
      .fn()
      .mockRejectedValueOnce({ cause: { code: "UND_ERR_CONNECT_TIMEOUT" } })
      .mockResolvedValueOnce(new Response("ok"))
    vi.stubGlobal("fetch", mock)
    expect(await (await routedFetch(service, url)).text()).toBe("ok")
    expect(mock.mock.calls[0]![1].dispatcher).not.toBeInstanceOf(ProxyAgent)
    expect(mock.mock.calls[1]![1].dispatcher).toBeInstanceOf(ProxyAgent)
  },
)
it("retries an anonymous photo GET on reset without replaying POSTs or changing direct mode", async () => {
  configureNetwork(defaults)
  const failed = { cause: { code: "ECONNRESET" } }
  const mock = vi
    .fn()
    .mockRejectedValueOnce(failed)
    .mockResolvedValueOnce(new Response("photo"))
    .mockRejectedValue(failed)
  vi.stubGlobal("fetch", mock)
  expect(await (await routedFetch("other", url, { credentials: "omit" })).text()).toBe("photo")
  expect(mock.mock.calls[1]![1].dispatcher).toBeInstanceOf(ProxyAgent)
  await expect(routedFetch("other", url, { method: "POST", credentials: "omit" })).rejects.toBe(
    failed,
  )
  configureNetwork({ ...defaults, other: "direct" })
  await expect(routedFetch("other", url, { credentials: "omit" })).rejects.toBe(failed)
  expect(mock).toHaveBeenCalledTimes(4)
})

it("isolates RSSHub, BYOK, direct and local connections", async () => {
  configureNetwork({ ...defaults, official: "direct", ai: "proxy", hub: "proxy" })
  const mock = vi.fn().mockResolvedValue(new Response("ok"))
  vi.stubGlobal("fetch", mock)
  await hubContext.run(true, () => officialFetch(url, {}))
  await officialFetch(url, {})
  await routedFetch("ai", url)
  await routedFetch("ai", "http://127.0.0.1:1234/v1")
  await routedFetch("hub", "https://192.168.1.1/")
  expect(mock.mock.calls.map((c) => c[1].dispatcher instanceof ProxyAgent)).toEqual([
    true,
    false,
    true,
    false,
    false,
  ])
})
it("does not replay quota, auth or ambiguous failures", async () => {
  configureNetwork(defaults)
  const mock = vi.fn()
  vi.stubGlobal("fetch", mock)
  for (const status of [401, 403, 429, 503]) {
    mock.mockResolvedValueOnce(new Response("", { status }))
    expect((await officialFetch(url, {})).status).toBe(status)
  }
  for (const code of ["UND_ERR_SOCKET", "CERT_HAS_EXPIRED", "ECONNRESET"]) {
    mock.mockRejectedValueOnce({ cause: { code } })
    await expect(routedFetch("ai", url, { method: "POST", body: "test" })).rejects.toMatchObject({
      cause: { code },
    })
  }
  expect(mock).toHaveBeenCalledTimes(7)
})
it("respects cancellation and does not loop on unavailable proxy", async () => {
  configureNetwork(defaults)
  const mock = vi.fn().mockRejectedValue({ cause: { code: "ECONNREFUSED" } })
  vi.stubGlobal("fetch", mock)
  await expect(officialFetch(url, { signal: AbortSignal.abort() })).rejects.toBeTruthy()
  expect(mock).toHaveBeenCalledTimes(1)
  await expect(officialFetch(url, {})).rejects.toBeTruthy()
  expect(mock).toHaveBeenCalledTimes(3)
})
