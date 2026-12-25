import { publicHubRoute } from "@follow/shared/device-rss"

import { webURL } from "./rss-content"
import { downloadText, FeedBackoff } from "./rss-parser"

type Feed = { id: string; title?: string | null; siteUrl?: string | null }
type Entry = {
  id: string
  title?: string | null
  url?: string | null
  publishedAt?: Date | string | null
  description?: string | null
  content?: string | null
}
type Reader = {
  feeds: {
    get: (
      query: { url: string },
      options: { signal: AbortSignal; timeout: number },
    ) => Promise<{ data: { feed: Feed } }>
  }
  entries: {
    list: (
      query: { feedId: string; withContent: true; limit: number },
      options: { signal: AbortSignal },
    ) => Promise<{ data: { entries: Entry; feeds: { id: string } }[] }>
  }
}

// Let Folo resolve the route using its own instance policy. Never extract instance
// credentials or create an account subscription to make a local refresh succeed.
export async function readHubFeed(api: Reader, url: string, signal: AbortSignal, feedId?: string) {
  try {
    const feed: Feed = feedId
      ? { id: feedId }
      : (await api.feeds.get({ url }, { signal, timeout: 90000 })).data.feed
    if (!feed.id) throw new Error("feed")
    const { data } = await api.entries.list(
      { feedId: feed.id, withContent: true, limit: 50 },
      { signal },
    )
    if (!data.length || data.some((row) => row.feeds.id !== feed.id || !row.entries.id)) {
      throw new Error("entries")
    }
    const items = data.map(({ entries: item }) => ({
      id: item.id,
      title: item.title,
      url: item.url,
      date_published: item.publishedAt,
      content_html: item.content || item.description,
    }))
    const base = feed.siteUrl || items.find((i) => i.url)?.url
    if (!base) throw new Error("base")
    const text = JSON.stringify({
      version: "https://jsonfeed.org/version/1.1",
      title: feed.title,
      items,
    })
    if (Buffer.byteLength(text) > 5 * 1024 * 1024) throw new Error("size")
    return {
      status: 200 as const,
      base: webURL(base).href,
      text,
      mime: "application/feed+json",
      etag: "",
      modified: "",
    }
  } catch (error) {
    const status =
      error && typeof error === "object" && "status" in error ? error.status : undefined
    if (status === 429 || status === 503) throw new FeedBackoff(status, Date.now() + 900000)
    throw error
  }
}

export function fallbackOrigin(input: string) {
  if (input === "") return ""
  const url = new URL(input)
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error("origin")
  return url.origin
}

// User-selected fallback only. Never forward cookies, private routes or account identifiers.
export async function withHubFallback(
  route: string,
  signal: AbortSignal,
  origin: string,
  official: (stop: AbortSignal) => ReturnType<typeof readHubFeed>,
  direct: typeof downloadText = (url, headers, signal) => downloadText(url, headers, signal, "hub"),
) {
  const publicRoute = publicHubRoute(route)
  const canFallback = !!origin && !!publicRoute
  const stop = AbortSignal.any([signal, AbortSignal.timeout(canFallback ? 12000 : 45000)])
  try {
    return await official(stop)
  } catch (error) {
    const status =
      error && typeof error === "object" && "status" in error ? error.status : undefined
    if (
      !origin ||
      !publicRoute ||
      signal.aborted ||
      status === 402 ||
      status === 403 ||
      status === 429 ||
      (error instanceof FeedBackoff && error.message !== "HTTP 503")
    )
      throw error
    const target = new URL(fallbackOrigin(origin))
    target.pathname = `/${publicRoute.hostname}${publicRoute.pathname}`
    target.search = publicRoute.search
    const result = await direct(
      target.href,
      { Accept: "application/rss+xml, application/atom+xml, application/feed+json, */*" },
      signal,
    )
    if (result.status !== 200) throw new Error("hub")
    return result
  }
}
