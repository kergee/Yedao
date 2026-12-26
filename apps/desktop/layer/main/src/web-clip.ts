import { createHash } from "node:crypto"
import type { DeviceResult, WebClip } from "@follow/shared/device-rss"
import { readabilityFromHtml } from "@follow-app/readability"
import { parseHTML } from "linkedom"

import { articleMarkup, webURL } from "./rss-content"
import type { downloadText } from "./rss-parser"

const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim()
const digest = (s: string) => createHash("sha256").update(s).digest("hex")

// Ignore navigation fragments and tracking tags, but retain meaningful queries such as ?id=.
export function clipKey(value: string) {
  const u = webURL(value)
  for (const name of [...u.searchParams.keys()])
    if (/^(utm_.*|fbclid|gclid|msclkid)$/i.test(name)) u.searchParams.delete(name)
  return u.origin + u.pathname.replace(/\/$/, "") + u.search
}
export const clipId = (url: string) => "clip-" + digest(clipKey(url))

function publicAddress(value: string) {
  const u = webURL(value)
  if (
    u.port ||
    !u.hostname.includes(".") ||
    u.hostname.endsWith(".local") ||
    [...u.searchParams.keys()].some((k) =>
      /^(?:access_token|token|auth|authorization|password|key|api_key|secret|sig|signature|cookie)$/i.test(
        k,
      ),
    )
  )
    throw new Error("blocked")
  return u
}

export function cleanClipContent(html: string, base: string) {
  if (!html || html.length > 4_000_000) throw new Error("size")
  const { document } = parseHTML("<html><body></body></html>")
  document.body.innerHTML = html
  document.body
    .querySelectorAll(
      "script,style,template,iframe,form,object,embed,noscript,nav,footer,aside,button,svg,[hidden],[aria-hidden=true],.advertisement,.ad-banner,.share-buttons",
    )
    .forEach((n) => n.remove())
  const text = clean(document.body.textContent)
  const content = articleMarkup(document.body, base, Infinity)
  if (!content || content.length > 4_000_000) throw new Error("empty")
  return { text, content }
}

export function parseClip(html: string, base: string): WebClip {
  const url = publicAddress(base)
  if (/^\s*(?:<\?xml[^>]*>\s*)?<(rss|feed|rdf:RDF)\b/i.test(html)) throw new Error("feed")
  const { document } = parseHTML(html)
  const meta = (key: string) =>
    clean(
      document
        .querySelector(`meta[property="${key}"],meta[name="${key}"]`)
        ?.getAttribute("content"),
    )
  const container = document.querySelector(
    'article,[itemprop="articleBody"],.entry-content,.post-content,main',
  )
  let article: ReturnType<typeof readabilityFromHtml> = null
  try {
    article = readabilityFromHtml(url.href, html)
  } catch {
    // Some pages contain malformed links. Rebuild only allowlisted article markup below.
  }
  const title = clean(
    meta("og:title") ||
      container?.querySelector("h1")?.textContent ||
      article?.title ||
      document.querySelector("title")?.textContent ||
      url.hostname,
  ).slice(0, 1000)
  const author = clean(
    meta("author") || article?.byline || document.querySelector('[rel="author"]')?.textContent,
  ).slice(0, 180)
  const date =
    meta("article:published_time") ||
    meta("datePublished") ||
    meta("pubdate") ||
    document
      .querySelector('article time[datetime],time[itemprop="datePublished"],time[datetime]')
      ?.getAttribute("datetime") ||
    article?.publishedTime ||
    ""
  const stamp = Date.parse(date)
  const published = Number.isFinite(stamp) && stamp > 0 ? stamp : 0
  const markup = article?.content || container?.innerHTML
  if (
    !markup ||
    /^(just a moment|access denied|attention required|请稍候|安全验证|人机验证|登录|sign in|log in)(?:[ .…!！|]|$)/i.test(
      title,
    )
  )
    throw new Error("empty")
  const { text, content } = cleanClipContent(markup, url.href)
  const imageCount = content.match(/<img /g)?.length || 0
  if ((text.length < 12 || text === title) && !imageCount) throw new Error("empty")
  return {
    id: clipId(url.href),
    title,
    source: meta("og:site_name").slice(0, 150) || url.hostname,
    author: author || undefined,
    published,
    content,
    url: url.href,
    imageCount,
  }
}

export async function previewClip(
  input: string,
  download: typeof downloadText,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
): Promise<DeviceResult> {
  let url: URL
  try {
    url = publicAddress(input)
  } catch {
    return { reason: "invalid" }
  }
  const signal = AbortSignal.any([stop, AbortSignal.timeout(20000)])
  try {
    const page = await download(
      url.href,
      { Accept: "text/html,application/xhtml+xml" },
      signal,
      "rss",
      async (target) => {
        publicAddress(target.href)
        return allowed(target)
      },
    )
    if (page.status !== 200) return { reason: "network" }
    if (/(?:rss|atom)\+xml/i.test(page.mime)) return { reason: "feed" }
    if (page.mime && !/^(text\/html|application\/xhtml\+xml)\b/i.test(page.mime))
      return { reason: "format" }
    try {
      return { clip: parseClip(page.text, page.base) }
    } catch (e) {
      return { reason: e instanceof Error && e.message === "feed" ? "feed" : "empty" }
    }
  } catch (e) {
    const reason = e instanceof Error ? e.message : ""
    return {
      reason: signal.aborted
        ? "timeout"
        : reason === "blocked"
          ? "invalid"
          : reason === "size"
            ? "size"
            : "network",
    }
  }
}
