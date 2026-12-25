import { profile } from "./byok-api"
import type { Device } from "./desktop-byok"
import { providerStorage } from "./desktop-byok"
import { store } from "./lib/store"
import { applyNetwork, currentNetwork } from "./lib/proxy"
import { validateAlertSettings } from "./local-alerts"
import { storedNetwork } from "./network"
import { fallbackOrigin } from "./rsshub-reader"

const keys = [
  "alertSettings",
  "hubFallback",
  "network",
  "appearance",
  "cacheSizeLimit",
  "minimizeToTray",
  "eagleContextMenuEnabled",
  "proxy",
] as const
type Native = { device: Device; prefs: Partial<Pick<typeof store.store, (typeof keys)[number]>> }
export function readNative(): Native {
  const prefs = Object.fromEntries(keys.map((k) => [k, store.get(k)]))
  delete prefs.proxy
  prefs.network = currentNetwork()
  return { device: providerStorage().read(), prefs }
}
export function parseNative(text: string): Native {
  const { device, prefs }: Native = JSON.parse(text)
  if (
    !device ||
    typeof device.enabled !== "boolean" ||
    !Array.isArray(device.providers) ||
    !prefs ||
    typeof prefs !== "object" ||
    Array.isArray(prefs)
  )
    throw new Error("configuration")
  const seen = new Set<string>()
  for (const p of device.providers) {
    if (
      typeof p.provider !== "string" ||
      !/^(?:openai|google|openrouter|vercel-ai-gateway|deepseek|custom)(?::[a-f0-9-]{36})?$/.test(
        p.provider,
      ) ||
      seen.has(p.provider) ||
      typeof p.enabled !== "boolean"
    )
      throw new Error("provider")
    seen.add(p.provider)
    if (profile(p).url !== p.url) throw new Error("url")
  }
  if (device.active !== undefined && !seen.has(device.active)) throw new Error("active")
  for (const k of keys) {
    const value = prefs[k]
    if (value == null) continue
    if (k === "alertSettings") {
      prefs.alertSettings = validateAlertSettings(prefs.alertSettings)
      continue
    }
    if (k === "network") {
      prefs.network = storedNetwork(prefs.network, prefs.proxy)
      continue
    }
    if (k === "hubFallback") {
      if (typeof value !== "string") throw new Error("origin")
      fallbackOrigin(value)
      continue
    }
    const valid =
      k === "appearance"
        ? ["light", "dark", "system"].includes(String(value))
        : k === "cacheSizeLimit"
          ? typeof value === "number" && value >= 0
          : k === "proxy"
            ? typeof value === "string"
            : typeof value === "boolean"
    if (!valid) throw new Error("preference")
  }
  prefs.network = storedNetwork(prefs.network, prefs.proxy)
  delete prefs.proxy
  return { device, prefs }
}
export function writeNative(snapshot: Native) {
  providerStorage().store(snapshot.device)
  for (const k of keys) {
    const v = snapshot.prefs[k]
    if (v === undefined) store.delete(k)
    else store.set(k, v)
  }
  void applyNetwork(currentNetwork()).catch(() =>
    console.warn("Network settings will apply on restart"),
  )
}
