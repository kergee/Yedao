import { createHash } from "node:crypto"

import type { DeviceResult } from "@follow/shared/device-rss"
import { wechatArticle } from "@follow/shared/device-rss"

import { parseFeed, type downloadText } from "./rss-parser"

export interface WechatInfo {
  name: string
  text: string
  links: { label: string; href: string }[]
}
export interface AlbumPage {
  name: string
  label: string
  items: { title: string; url: string }[]
}
export type ReadWechat = (
  url: URL,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
  accept?: (info: WechatInfo, signal: AbortSignal) => Promise<boolean>,
) => Promise<AlbumPage | undefined>

// A mention or an unrelated article link is not a feed offer. Only consider
// explicit feed links and newsletter addresses in subscription text.
export function authorFeeds(info: WechatInfo) {
  const found = new Set<string>()
  function offer(raw: string, label: string) {
    if (found.size >= 3 || raw.length > 1024) return
    try {
      const u = new URL(raw)
      if (
        u.protocol !== "https:" ||
        u.username ||
        u.password ||
        u.port ||
        u.hostname === "mp.weixin.qq.com" ||
        !u.hostname.includes(".") ||
        u.search ||
        u.hash
      )
        return
      if (
        /^[\w-]+\.substack\.com$/i.test(u.hostname) &&
        u.pathname === "/" &&
        /订阅|subscribe|newsletter|Substack|RSS/i.test(label)
      )
        u.pathname = "/feed"
      else if (
        !/(?:^|\/)(?:rss|atom|feed|index\.xml|(?:rss|feed|atom)\.(?:xml|json))\/?$/i.test(
          u.pathname,
        ) &&
        !/\b(?:RSS|Atom|JSON Feed)\b/i.test(label)
      )
        return
      found.add(u.href)
    } catch {
      /* Not a URL. */
    }
  }
  for (const { label, href } of info.links) offer(href, label)
  const text = info.text
  for (const match of text.matchAll(
    /https:\/\/[a-z\d.-]+(?:\/[^\s<>"'，。、：；（）【】]*)?|(?<![\w.@/-])[\w-]+\.substack\.com\b\/?(?![\w/.?])/gi,
  )) {
    const raw = match[0].replace(/[).,;]+$/, "")
    const prefix = text.slice(Math.max(0, match.index - 48), match.index)
    if (!/(?:订阅|subscribe|newsletter|substack|\bRSS\b|\bAtom\b)/i.test(prefix)) continue
    offer(/^https:/i.test(raw) ? raw : "https://" + raw, prefix)
  }
  return [...found]
}

// Keep stable item IDs across link changes and reordered directories.
// JSON Feed goes through the existing parser, full-text loader, rules and local storage.
export function albumResponse(seed: URL, page: AlbumPage) {
  const title = page.label
    .replace(/\s*[·•]\s*目录\s*$/, "")
    .trim()
    .slice(0, 160)
  if (!title || !page.name.trim()) throw new Error("empty")
  const items = new Map<string, { id: string; url: string; title: string }>()
  let owner = ""
  for (const article of page.items) {
    const link = wechatArticle(article.url)
    if (!link || !article.title.trim()) continue
    const params = link.searchParams
    const biz = params.get("__biz")
    if (!biz || !params.get("mid") || !params.get("idx")) continue
    if (owner && owner !== biz) throw new Error("format")
    owner = biz
    const id = JSON.stringify([biz, params.get("mid"), params.get("idx")])
    items.set(id, { id, title: article.title.trim().slice(0, 500), url: link.href })
  }
  if (!items.size) throw new Error("empty")
  const name = title.includes(page.name) ? title : page.name + " · " + title
  const etag =
    "wechat-album:" +
    createHash("sha256")
      .update(JSON.stringify([owner, title]))
      .digest("hex")
  return {
    status: 200 as const,
    base: seed.href,
    mime: "application/feed+json",
    modified: "",
    etag,
    text: JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: name,
      items: [...items.values()].reverse().slice(0, 300),
    }),
  }
}

type Album = ReturnType<typeof albumResponse>
export class WechatFeeds {
  // A successful preview can be subscribed without a second page visit.
  private previews = new Map<string, { until: number; response: Album }>()
  constructor(
    private read: ReadWechat,
    private download: typeof downloadText,
    private allowed: (url: URL) => Promise<boolean>,
  ) {}
  async discover(
    seed: URL,
    signal: AbortSignal,
    subscribed: (url: URL, tag?: string) => boolean,
  ): Promise<DeviceResult> {
    let rss: DeviceResult | undefined
    try {
      const page = await this.read(seed, this.allowed, signal, async (info, stop) => {
        const budget = AbortSignal.any([stop, AbortSignal.timeout(11000)])
        for (const candidate of authorFeeds(info)) {
          if (budget.aborted) break
          try {
            const url = new URL(candidate)
            const data = await this.download(
              url.href,
              {
                Accept:
                  "application/rss+xml, application/atom+xml, application/feed+json, application/xml",
              },
              AbortSignal.any([budget, AbortSignal.timeout(6500)]),
              "rss",
              async (next) => next.origin === url.origin && this.allowed(next),
            )
            if (data.status !== 200 || budget.aborted) continue
            const { title, articles } = parseFeed(data.text, data.base, "preview", Date.now())
            if (!articles.length) continue
            rss = {
              feeds: [
                {
                  url: url.href,
                  title: title || info.name,
                  first: articles[0]!.title,
                  count: articles.length,
                  subscribed: subscribed(url),
                  wechat: "rss",
                },
              ],
            }
            return true
          } catch {
            /* Invalid or unavailable offers fall back to the public directory. */
          }
        }
        return false
      })
      if (rss) return rss
      if (!page || !page.items.length)
        return { error: "invalid", reason: page ? "wechatEmpty" : "wechatBlocked" }
      const response = albumResponse(seed, page)
      const { title, articles } = parseFeed(response.text, seed.href, "preview", Date.now())
      if (this.previews.size >= 8) this.previews.delete(this.previews.keys().next().value!)
      this.previews.set(seed.href, { until: Date.now() + 300000, response })
      return {
        feeds: [
          {
            url: seed.href,
            title,
            first: articles[0]!.title,
            count: articles.length,
            subscribed: subscribed(seed, response.etag),
            wechat: "album",
          },
        ],
      }
    } catch {
      return { error: "invalid", reason: "wechatBlocked" }
    }
  }
  async load(seed: URL, signal: AbortSignal, adding: boolean) {
    const cached = this.previews.get(seed.href)
    this.previews.delete(seed.href)
    if (adding && cached && cached.until > Date.now()) return cached.response
    const page = await this.read(seed, this.allowed, signal)
    if (!page) throw new Error("wechatBlocked")
    return albumResponse(seed, page)
  }
}
