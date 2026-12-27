import { setTimeout as delay } from "node:timers/promises"
import { session, WebContentsView } from "electron"

import { browserRules, currentNetwork } from "./lib/proxy"
import { findProxy } from "./network"
import {
  isXArticle,
  parseRenderedClip,
  publicAddress,
  xStatus,
  type RenderArticle,
} from "./web-clip"

// Reuse at most two isolated, memory-only partitions. Each slot is cleared between pages.
const busy = new Set<number>()
const blockedTypes = new Set(["subFrame", "media", "object", "webSocket", "ping", "cspReport"])
const world = 1001

function makeSession(slot: number) {
  const ses = session.fromPartition("article-reader-" + slot, { cache: false })
  ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.on("will-download", (event) => event.preventDefault())
  ses.webRequest.onBeforeRequest((_request, done) => done({ cancel: true }))
  return ses
}
const sessions: Electron.Session[] = []

// Read the DOM in an isolated world. No page script, native bridge, session cookies or
// untrusted selectors are injected into the application window.
const inspect = `(() => {
  const body = document.body
  if (!body || document.readyState === "loading") return null
  const locked = !!document.querySelector('input[type="password"],iframe[src*="captcha"]') ||
    /^(?:just a moment|access denied|attention required|sign in|log in|请稍候|人机验证|安全验证|登录)(?:[ .…!！|]|$)/i.test(document.title.trim())
  const article = document.querySelector("article")
  const heading = article?.querySelector("h1")
  const main = article || document.querySelector('main,[itemprop="articleBody"],.entry-content,.post-content') || body
  return {url:location.href, locked, long:!!heading, post:!!article?.querySelector('[data-testid="tweetText"]'), length:main.innerText.trim().length}
})()`

const snapshot = `(() => {
  const root = document.documentElement.cloneNode(true)
  root.querySelectorAll("script,style,link,template,noscript,iframe,form,object,embed,video,audio,button,svg,nav,footer,aside,[hidden],[aria-hidden=true]").forEach(n => n.remove())
  const html = root.outerHTML
  return html.length <= 4000000 ? html : ""
})()`

type CheckAddress = Parameters<RenderArticle>[1]
async function visit(
  ses: Electron.Session,
  url: URL,
  allowed: CheckAddress,
  proxy: string,
  signal: AbortSignal,
) {
  const status = xStatus(url)
  const isX = !!status || isXArticle(url)
  const hosts = new Map<string, Promise<boolean>>()
  let requests = 0
  let denied = false
  const permit = async (d: Electron.OnBeforeRequestListenerDetails) => {
    if (
      signal.aborted ||
      ++requests > 350 ||
      blockedTypes.has(d.resourceType) ||
      !["GET", "HEAD", "OPTIONS"].includes(d.method)
    )
      return false
    const main = d.resourceType === "mainFrame"
    const target = main ? publicAddress(d.url) : new URL(d.url)
    if (
      !["http:", "https:"].includes(target.protocol) ||
      target.username ||
      target.password ||
      target.port ||
      (url.protocol === "https:" && target.protocol !== "https:")
    )
      return false
    if (isX && !/(?:^|\.)(?:x|twimg|twitter)\.com$/i.test(target.hostname)) return false
    if (main && isX && (status ? xStatus(target)?.id !== status.id : !isXArticle(target)))
      return false
    if (!hosts.has(target.origin)) {
      if (hosts.size >= 48) return false
      hosts.set(
        target.origin,
        allowed(target).catch(() => false),
      )
    }
    return hosts.get(target.origin)!
  }
  await ses.setProxy(browserRules(proxy ? "proxy" : "direct", proxy))
  signal.throwIfAborted()
  ses.webRequest.onBeforeRequest((details, done) => {
    void permit(details)
      .catch(() => false)
      .then((ok) => {
        if (!ok && details.resourceType === "mainFrame") denied = true
        done({ cancel: signal.aborted || !ok })
      })
  })

  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      disableDialogs: true,
      backgroundThrottling: false,
      devTools: false,
    },
  })
  const page = view.webContents
  // Electron can leave an evaluation pending if its document is destroyed during load.
  // Release both DOM reads on cancellation, timeout, or renderer exit.
  const closed = new Promise<null>((resolve) => {
    page.once("destroyed", () => resolve(null))
    signal.addEventListener("abort", () => resolve(null), { once: true })
  })
  const evaluate = (code: string) =>
    Promise.race([closed, page.executeJavaScriptInIsolatedWorld(world, [{ code }])])
  const close = () => {
    if (!page.isDestroyed()) page.close({ waitForBeforeUnload: false })
  }
  signal.addEventListener("abort", close, { once: true })
  try {
    view.setBounds({ x: 0, y: 0, width: 1200, height: 950 })
    page.setAudioMuted(true)
    page.setWindowOpenHandler(() => ({ action: "deny" }))
    page.setWebRTCIPHandlingPolicy("disable_non_proxied_udp")
    page.on("will-navigate", (event) => event.preventDefault())
    page.on("will-prevent-unload", (event) => event.preventDefault())
    page.on("did-navigate", (_e, _url, code) => {
      if (code >= 400) denied = true
    })
    let failed = false
    void page.loadURL(url.href).catch(() => {
      failed = true
    })
    let previous = -1
    let stable = 0
    let shortPost = 0
    while (!signal.aborted && !page.isDestroyed()) {
      await delay(450, undefined, { signal })
      if (denied) return null
      if (failed) return
      const state: {
        url: string
        locked: boolean
        long: boolean
        post: boolean
        length: number
      } | null = await evaluate(inspect).catch(() => null)
      if (!state || state.url === "about:blank") continue
      if (state.locked) return null
      if (isX && !state.long) {
        if (/\/i\/(?:jf\/)?(?:flow|onboarding)|\/login/.test(new URL(state.url).pathname))
          return null
        // A rendered short post can use the public preview instead of waiting out both routes.
        shortPost = state.post ? shortPost + 1 : 0
        if (shortPost >= 8) return null
        continue
      }
      if (state.length < 60) continue
      stable = state.length === previous ? stable + 1 : 0
      previous = state.length
      if (stable < 2) continue
      const html: string | null = await evaluate(snapshot)
      if (signal.aborted || page.isDestroyed()) return
      if (state.url !== page.getURL()) continue
      if (!html) return null
      try {
        return parseRenderedClip(url, state.url, html)
      } catch {
        if (stable >= 5) return
      }
    }
  } finally {
    signal.removeEventListener("abort", close)
    close()
  }
}

async function attempt(
  slot: number,
  url: URL,
  allowed: CheckAddress,
  proxy: string,
  stop: AbortSignal,
  timeout: number,
  canRetry = false,
) {
  const ses = (sessions[slot] ??= makeSession(slot))
  const controller = new AbortController()
  const signal = AbortSignal.any([stop, controller.signal, AbortSignal.timeout(timeout)])
  try {
    await ses.clearData()
    signal.throwIfAborted()
    if (canRetry && (xStatus(url) || isXArticle(url))) {
      // The HTML shell can succeed while X's script CDN is unreachable. Retry the page
      // immediately only on connection failures, not an HTTP denial or failed analytics.
      ses.webRequest.onErrorOccurred(({ resourceType, url: failedURL, error }) => {
        if (
          resourceType === "script" &&
          new URL(failedURL).hostname === "abs.twimg.com" &&
          /^net::ERR_(CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT)|NAME_NOT_RESOLVED|TIMED_OUT)$/.test(
            error,
          )
        )
          controller.abort()
      })
    }
    return await visit(ses, url, allowed, proxy, signal)
  } catch {
    return undefined
  } finally {
    controller.abort()
    ses.webRequest.onErrorOccurred(null)
    ses.webRequest.onBeforeRequest((_request, done) => done({ cancel: true }))
    await Promise.allSettled([ses.closeAllConnections(), ses.clearData()])
  }
}

export const renderArticle: RenderArticle = async (url, allowed, stop) => {
  const slot = [0, 1].find((id) => !busy.has(id))
  if (slot === undefined || stop.aborted) return
  busy.add(slot)
  try {
    const { rss, address } = currentNetwork()
    const proxy = rss === "direct" ? "" : await findProxy(address)
    if (rss !== "proxy") {
      const result = await attempt(slot, url, allowed, "", stop, proxy ? 6000 : 30000, !!proxy)
      // A denied navigation or explicit HTTP rejection is final.
      if (result !== undefined) return result ?? undefined
    }
    if (!proxy || stop.aborted) return
    return (await attempt(slot, url, allowed, proxy, stop, 30000)) ?? undefined
  } finally {
    busy.delete(slot)
  }
}
