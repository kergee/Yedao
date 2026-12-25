import type { DeviceResult } from "@follow/shared/device-rss"
import { parseHTML } from "linkedom"

import { webURL } from "./rss-content"
import { type downloadText, parseFeed } from "./rss-parser"

function candidates(html: string, base: URL) {
  const { document } = parseHTML(html)
  const links = new Set<string>()
  const root = document.querySelector("base[href]")?.getAttribute("href")
  const origin = root && URL.canParse(root, base) ? new URL(root, base) : base
  function add(value: string | null) {
    if (!value || links.size >= 6) return
    try {
      const url = webURL(value, origin.href)
      // A page cannot direct the desktop client to another host or port.
      if (url.origin === base.origin && url.href !== base.href) links.add(url.href)
    } catch {
      /* Ignore malformed links. */
    }
  }
  for (const el of document.querySelectorAll("link[href]")) {
    if (
      /\balternate\b/i.test(el.getAttribute("rel") || "") &&
      /^(?:application\/(?:atom\+xml|rss\+xml|feed\+json|rdf\+xml|xml)|text\/xml)(?:;|$)/i.test(
        el.getAttribute("type") || "",
      )
    )
      add(el.getAttribute("href"))
  }
  for (const el of document.querySelectorAll("a[href]")) {
    const href = el.getAttribute("href")!
    if (
      /(?:^|\/)(?:rss|feed|atom|index\.xml|(?:rss|feed|atom)\.(?:xml|json))\/?(?:[?#].*)?$/i.test(
        href,
      ) ||
      /^(?:RSS|Atom|JSON Feed)$/i.test(el.textContent?.trim() || "")
    )
      add(href)
    if (links.size >= 6) break
  }
  return [...links]
}

export async function discoverLocal(
  input: string,
  download: typeof downloadText,
  stop: AbortSignal,
  subscribed: (url: URL) => boolean,
): Promise<DeviceResult> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(16000)])
  let declared = 0
  const feeds: NonNullable<DeviceResult["feeds"]> = []
  async function read(url: URL, page: boolean): Promise<string[]> {
    const response = await download(
      url.href,
      {
        Accept:
          "application/rss+xml, application/atom+xml, application/feed+json, application/xml, text/html, */*",
      },
      AbortSignal.any([signal, AbortSignal.timeout(page ? 10000 : 4500)]),
    )
    if (response.status !== 200) throw new Error("invalid")
    const { text, base } = response
    if (
      page &&
      !/^\s*[{]/.test(text) &&
      /<(?:!doctype\s+html|html|head|body|link|a)\b/i.test(text.slice(0, 2048)) &&
      !/<(?:rss|feed|rdf:RDF)\b/i.test(text.slice(0, 2048))
    ) {
      const found = candidates(text, webURL(base))
      declared = found.length
      const defaults = ["/feed", "/atom.xml", "/rss.xml", "/rss", "/index.xml", "/feed.xml"]
        .map((path) => new URL(path, base).href)
        .filter((href) => href !== base && !found.includes(href))
      return [...found, ...defaults].slice(0, 6)
    }
    const { title, articles } = parseFeed(text, base, "preview", Date.now())
    if (!articles.length) throw new Error("empty")
    feeds.push({
      url: url.href,
      title: title || url.hostname,
      first: articles[0]!.title,
      count: articles.length,
      subscribed: subscribed(url),
    })
    return []
  }
  try {
    const url = webURL(input)
    const paths = await read(url, true)
    if (feeds.length) return { feeds }
    // Only guess common paths if none of the site's own feed links worked.
    for (const group of [paths.slice(0, declared), paths.slice(declared)]) {
      for (let i = 0; i < group.length && !signal.aborted; i += 3) {
        await Promise.allSettled(group.slice(i, i + 3).map((href) => read(webURL(href), false)))
        if (feeds.length) break
      }
      if (feeds.length) break
    }
    feeds.sort((a, b) => paths.indexOf(a.url) - paths.indexOf(b.url))
    if (feeds.length) return { feeds }
    return { error: "invalid", reason: signal.aborted ? "timeout" : "format" }
  } catch (error) {
    return {
      error: "invalid",
      reason:
        signal.aborted || (error instanceof Error && error.name === "TimeoutError")
          ? "timeout"
          : "invalid",
    }
  }
}
