import type { NetworkSettings } from "@follow/shared/device-rss"
import { session } from "electron"
import { configureNetwork, findProxy, normalizeNetwork, storedNetwork } from "../network"
import { store } from "./store"

export function currentNetwork() {
  return storedNetwork(store.get("network"), store.get("proxy"))
}

// Chromium handles renderer images, net.fetch, downloads and integrations.
// DIRECT must come first: a failed connection can fall through to the proxy.
export function browserRules(
  mode: NetworkSettings["other"],
  address: string,
): Electron.ProxyConfig {
  if (mode === "direct" || (!address && mode === "auto")) return { mode: "direct" }
  // No detected listener in proxy-only mode: fail closed until detection succeeds.
  const proxy = address || "http://127.0.0.1:1"
  return {
    mode: "fixed_servers",
    proxyRules: mode === "auto" ? "direct://," + proxy : proxy,
    proxyBypassRules:
      "<local>;localhost;*.localhost;*.local;*.lan;*.internal;0.0.0.0/8;10.0.0.0/8;100.64.0.0/10;127.0.0.0/8;169.254.0.0/16;172.16.0.0/12;192.168.0.0/16;::1/128;fc00::/7;fe80::/10",
  }
}
let previous = ""
let pending = Promise.resolve()
export function applyNetwork(config: NetworkSettings) {
  const task = pending.then(async () => {
    const address = config.other === "direct" ? "" : await findProxy(config.address)
    const rules = browserRules(config.other, address)
    const key = JSON.stringify(rules)
    if (key !== previous) {
      await session.defaultSession.setProxy(rules)
      previous = key
    }
    configureNetwork(config)
  })
  pending = task.catch(() => {})
  return task
}
export function updateProxy() {
  const refresh = () => {
    let config
    try {
      config = currentNetwork()
    } catch {
      config = normalizeNetwork()
    }
    void applyNetwork(config).catch(() => console.warn("Could not apply network settings"))
  }
  refresh()
  // Re-detect when Clash starts after the reader, or switches its listening port.
  setInterval(() => {
    if (!store.get("network")?.address) refresh()
  }, 30000).unref()
}
