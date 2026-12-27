import { AsyncLocalStorage } from "node:async_hooks"
import { lookup } from "node:dns/promises"
import { connect, isIP } from "node:net"
import type { NetworkReport, NetworkService, NetworkSettings } from "@follow/shared/device-rss"
import { Agent, ProxyAgent } from "undici"

const defaults: NetworkSettings = {
  address: "",
  official: "auto",
  rss: "auto",
  hub: "auto",
  ai: "auto",
  other: "auto",
}
export const hubContext = new AsyncLocalStorage<boolean>()
export function normalizeNetwork(value: NetworkSettings = defaults): NetworkSettings {
  const address = value.address.trim()
  const result = { ...defaults }
  if (address) {
    const url = new URL(address.includes("://") ? address : "http://" + address)
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      !url.hostname ||
      url.port === "0"
    )
      throw Error("proxy")
    result.address = url.origin
  }
  // 1.0.2 profiles have no separate route for Chromium and images.
  for (const k of ["official", "rss", "hub", "ai", "other"] as const) {
    if (k === "other" && value.other === undefined) continue
    if (!["auto", "direct", "proxy"].includes(value[k])) throw Error("mode")
    result[k] = value[k]
  }
  return result
}
export function storedNetwork(value?: NetworkSettings, legacy?: string | null) {
  const config = normalizeNetwork(value)
  if (
    (!value || value.other === undefined) &&
    !config.address &&
    legacy &&
    /^https?:\/\//i.test(legacy)
  ) {
    return normalizeNetwork({ ...config, address: legacy.split(",")[0]! })
  }
  return config
}
let settings = defaults
export function configureNetwork(next?: NetworkSettings) {
  settings = normalizeNetwork(next)
}
function listening(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = connect({ host: "127.0.0.1", port })
    const done = (ok: boolean) => {
      socket.destroy()
      resolve(ok)
    }
    socket.setTimeout(400, () => done(false))
    socket.once("error", () => done(false))
    socket.once("connect", () => done(true))
  })
}
export async function findProxy(address: string) {
  if (address) return address
  for (const port of [7890, 7897]) if (await listening(port)) return "http://127.0.0.1:" + port
  return ""
}
const direct = new Agent({ connect: { timeout: 10000 } })
const quick = new Agent({ connect: { timeout: 2800 } })
let tunnel: ProxyAgent | undefined
let lastAddress = ""
function proxyAgent(address: string) {
  if (!address) throw Error("HTTP proxy unavailable")
  if (!tunnel || address !== lastAddress) {
    const next = new ProxyAgent({ uri: address, connect: { timeout: 8000 } })
    void tunnel?.close().catch(() => {})
    lastAddress = address
    tunnel = next
  }
  return tunnel
}
function local(host: string) {
  return (
    !host.includes(".") ||
    /(?:^|\.)(localhost|local|lan|internal)\.?$/i.test(host) ||
    /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[78]\d|9\d|1[01]\d|12[0-7])\.|\[)/.test(
      host,
    )
  )
}
function connectionFailure(e: unknown) {
  const cause = (e as { cause?: { code?: string } })?.cause
  // Only retry failures before an HTTP request could be sent. Never replay an
  // ambiguous write, a canceled stream or a response with an HTTP error status.
  return (
    [
      "ENOTFOUND",
      "EAI_AGAIN",
      "ECONNREFUSED",
      "ENETUNREACH",
      "EHOSTUNREACH",
      "UND_ERR_CONNECT_TIMEOUT",
    ].includes(cause?.code || "") ||
    ((cause as { syscall?: string })?.syscall === "connect" && cause?.code === "ETIMEDOUT")
  )
}
function send(url: string | URL, init: RequestInit, dispatcher: Agent | ProxyAgent) {
  return fetch(url, { ...init, dispatcher } as RequestInit)
}
export async function routedFetch(
  service: NetworkService,
  input: string | URL,
  init: RequestInit = {},
) {
  const url = new URL(input)
  const { address, [service]: mode } = settings
  if (local(url.hostname) || mode === "direct") return send(input, init, direct)
  if (mode === "auto") {
    try {
      return await send(input, init, quick)
    } catch (error) {
      // Anonymous, read-only image downloads can also retry a connection reset.
      const resetPhoto =
        service === "other" &&
        (init.method ?? "GET") === "GET" &&
        !init.body &&
        init.credentials === "omit" &&
        ["ECONNRESET", "UND_ERR_SOCKET"].includes(
          (error as { cause?: { code?: string } })?.cause?.code ?? "",
        )
      if (init.signal?.aborted || (!connectionFailure(error) && !resetPhoto)) throw error
      const proxy = await findProxy(address)
      if (!proxy) throw error
      return send(input, init, proxyAgent(proxy))
    }
  }
  return send(input, init, proxyAgent(await findProxy(address)))
}
export const officialFetch = (url: string, init: RequestInit) =>
  routedFetch(hubContext.getStore() ? "hub" : "official", url, init)
export const aiFetch = (url: string, init: RequestInit) => routedFetch("ai", url, init)

export async function diagnose(address: string): Promise<NetworkReport> {
  const host = "api.folo.is"
  const signal = AbortSignal.timeout(10000)
  async function probe(url: string, proxy: boolean) {
    if (proxy && !address) return "—"
    const start = Date.now()
    try {
      const res = await send(
        url,
        { signal, redirect: "manual" },
        proxy ? proxyAgent(address) : quick,
      )
      await res.body?.cancel()
      return res.status + " · " + (Date.now() - start) + " ms"
    } catch (e) {
      const code = (e as { cause?: { code?: string } })?.cause?.code
      return signal.aborted || code === "UND_ERR_CONNECT_TIMEOUT" ? "TIMEOUT" : code || "ERROR"
    }
  }
  async function reference() {
    try {
      const res = await send(
        "https://dns.google/resolve?name=api.folo.is&type=A",
        { signal, redirect: "error" },
        address ? proxyAgent(address) : quick,
      )
      const data = (await res.json()) as { Answer?: { data: string }[] }
      return data.Answer?.map((a) => a.data).filter((ip) => isIP(ip) === 4) || []
    } catch {
      return []
    }
  }
  const checks = Promise.all(
    ["https://api.folo.is/status/configs", "https://sspai.com/feed"].map(async (url) => {
      const [direct, proxy] = await Promise.all([probe(url, false), probe(url, true)])
      return { host: new URL(url).hostname, direct, proxy }
    }),
  )
  const localDNS = lookup(host, { all: true, family: 4 })
    .then((rows) => rows.map((row) => row.address))
    .catch(() => [])
  const [dns, remote, results] = await Promise.all([
    Promise.race([
      localDNS,
      new Promise<string[]>((resolve) =>
        signal.addEventListener("abort", () => resolve([]), { once: true }),
      ),
    ]),
    reference(),
    checks,
  ])
  return { dns, reference: remote, checks: results }
}
