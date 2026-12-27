import { createHash } from "node:crypto"
import type { ClipPaste, DeviceResult, WebClip } from "@follow/shared/device-rss"
import { readabilityFromHtml } from "@follow-app/readability"
import { parseHTML } from "linkedom"

import { articleMarkup, escapeHTML, webURL } from "./rss-content"
import { FeedBackoff, type downloadText } from "./rss-parser"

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

export function publicAddress(value: string) {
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

export function xStatus(url: URL) {
  if (!/^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/i.test(url.hostname)) return
  const match =
    /^\/([a-z0-9_]{1,15}|i\/web)\/status\/(\d{1,20})(?:\/(?:photo|video)\/\d+)?\/?$/i.exec(
      url.pathname,
    )
  if (match) return { url: "https://x.com/" + match[1] + "/status/" + match[2], id: match[2]! }
}

function parseXPost(json: string, id: string): WebClip {
  if (json.length > 512_000) throw new Error("size")
  const data = JSON.parse(json)
  const status = xStatus(publicAddress(data.url))
  if (
    !status ||
    status.id !== id ||
    typeof data.html !== "string" ||
    typeof data.author_name !== "string"
  )
    throw new Error("empty")
  const { document } = parseHTML("<html><body></body></html>")
  document.body.innerHTML = data.html
  const quote = document.querySelector("blockquote.twitter-tweet")
  const paragraph = quote?.querySelector("p")
  if (!paragraph) throw new Error("empty")
  // Keep only the public post. Widget scripts, replies and linked articles are not part of it.
  const { content, text } = cleanClipContent(paragraph.outerHTML, status.url)
  if (!text) throw new Error("empty")
  const published = Date.parse(clean(quote?.querySelector("blockquote > a")?.textContent))
  document.body.innerHTML = content
  document.body.querySelectorAll("br").forEach((br) => br.replaceWith("\n"))
  const title = (document.body.textContent || text).trim().split("\n")[0]
  return {
    id: clipId(status.url),
    url: status.url,
    source: "X",
    isXPost: true,
    title: clean(title).slice(0, 100) || text.slice(0, 100),
    author: clean(data.author_name).slice(0, 180),
    published: Number.isFinite(published) && published > 0 ? published : 0,
    content,
    imageCount: content.match(/<img /g)?.length || 0,
  }
}

function pastedClip(url: URL, paste: ClipPaste): DeviceResult {
  if (typeof paste?.text !== "string" || typeof paste.html !== "string")
    return { reason: "invalid" }
  if (paste.text.length > 4_000_000) return { reason: "size" }
  const text = paste.text.trim().replace(/\r\n?/g, "\n")
  if (!text) return { reason: "empty" }
  let content = ""
  if (paste.html && paste.html.length <= 4_000_000) {
    try {
      const fragment = /<!--StartFragment-->([\s\S]*?)<!--EndFragment-->/i.exec(paste.html)?.[1]
      const rich = cleanClipContent(fragment ?? paste.html, url.href)
      // Clipboard HTML may include text outside the selection or omit part of the article.
      if (rich.text.replace(/\s/g, "") === text.replace(/\s/g, "")) content = rich.content
    } catch {
      // Plain text is sufficient when the browser's HTML cannot be safely rebuilt.
    }
  }
  if (!content) content = "<p>" + escapeHTML(text).replaceAll("\n", "<br>") + "</p>"
  if (content.length > 4_000_000) return { reason: "size" }
  const address = xStatus(url)?.url ?? url.href
  return {
    clip: {
      id: clipId(address),
      url: address,
      source: url.hostname,
      published: 0,
      title: clean(text.split("\n", 1)[0]).slice(0, 100) || url.hostname,
      content,
      imageCount: content.match(/<img /g)?.length || 0,
    },
  }
}

export type RenderArticle = (
  url: URL,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
) => Promise<WebClip | undefined>

export function isXArticle(url: URL) {
  return (
    /^(?:www\.)?x\.com$/i.test(url.hostname) && /^\/i\/article\/\d{1,20}\/?$/.test(url.pathname)
  )
}

// Never extract the surrounding timeline, a sign-in page, or a reply as the linked article.
export function parseRenderedClip(input: URL, location: string, html: string): WebClip {
  const final = publicAddress(location)
  if (!html || html.length > 4_000_000) throw new Error("size")
  const status = xStatus(input)
  if (!status && !isXArticle(input)) {
    const clip = parseClip(html, final.href)
    return { ...clip, rendered: true }
  }
  if (
    status
      ? xStatus(final)?.id !== status.id
      : final.pathname !== input.pathname || !isXArticle(final)
  )
    throw new Error("empty")

  const { document } = parseHTML(html)
  const article = document.querySelector("article")
  const heading = article?.querySelector("h1")
  const wrap = heading?.parentElement
  const body =
    wrap?.querySelector('[data-testid="twitterArticleRichTextView"]') ?? wrap?.lastElementChild
  const title = clean(heading?.textContent)
  if (
    !title ||
    !article ||
    !wrap ||
    !body ||
    body === heading ||
    !body.querySelector("p,h2,h3,pre,[data-block]")
  )
    throw new Error("empty")
  const holder = document.createElement("div")
  const cover = wrap.firstElementChild?.querySelector("img")
  if (cover && !body.contains(cover)) holder.append(cover.cloneNode(true))
  holder.append(body.cloneNode(true))
  // Keep inline illustrations but not avatars, trackers, or emoji images.
  holder.querySelectorAll("img").forEach((image) => {
    const src = image.getAttribute("src") ?? ""
    if (!/^https:\/\/pbs\.twimg\.com\/media\//i.test(src)) {
      image.replaceWith(image.getAttribute("alt") || "")
      return
    }
    image.removeAttribute("data-src")
    image.removeAttribute("data-original")
    image.removeAttribute("data-lazy-src")
  })
  const url = status?.url ?? input.href
  const { text, content } = cleanClipContent(holder.innerHTML, url)
  if (text.length < 80) throw new Error("empty")
  const byline = document.title.match(
    /^(?:X 上的 |X 上的「)?(.{1,150}?)(?:[：:]“| on X:|：|さんの)/,
  )?.[1]
  const author = clean(byline || article.querySelector('[data-testid="User-Name"] a')?.textContent)
  const date = Date.parse(article.querySelector("time")?.getAttribute("datetime") ?? "")
  return {
    id: clipId(url),
    url,
    title: title.slice(0, 1000),
    source: "X",
    author: author || undefined,
    published: Number.isFinite(date) && date > 0 ? date : 0,
    content,
    imageCount: content.match(/<img /g)?.length || 0,
    rendered: true,
  }
}

function textLength(clip: WebClip) {
  const { document } = parseHTML("<html><body></body></html>")
  document.body.innerHTML = clip.content
  return clean(document.body.textContent).length
}

export async function previewClip(
  input: string,
  download: typeof downloadText,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
  options: {
    paste?: ClipPaste
    articleOnly?: boolean
    minLength?: number
    render?: RenderArticle
  } = {},
): Promise<DeviceResult> {
  let url: URL
  try {
    url = publicAddress(input)
  } catch {
    return { reason: "invalid" }
  }
  if (options.paste !== undefined) return pastedClip(url, options.paste)
  const status = xStatus(url)
  const standalone = isXArticle(url)
  const render = async () => {
    if (stop.aborted || !options.render) return
    try {
      return await options.render(status ? new URL(status.url) : url, allowed, stop)
    } catch {
      // The static result, if any, remains usable after a failed browser attempt.
      return undefined
    }
  }
  if (status || standalone) {
    const clip = await render()
    if (stop.aborted) return { reason: "timeout" }
    if (clip) return { clip }
    if (standalone) return { reason: "xArticle" }
    if (options.articleOnly) return { reason: "empty" }
    return staticClip(url, download, allowed, stop)
  }

  const result = await staticClip(url, download, allowed, stop)
  if (stop.aborted || !options.render) return result
  const size = result.clip ? textLength(result.clip) : 0
  if (result.clip) {
    if (size >= (options.minLength ?? 80)) return result
  } else if (!["empty", "network", "timeout"].includes(result.reason ?? "")) return result
  const clip = await render()
  if (clip && !stop.aborted && textLength(clip) > size) return { clip }
  return result
}

async function staticClip(
  url: URL,
  download: typeof downloadText,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
): Promise<DeviceResult> {
  const status = xStatus(url)
  const signal = AbortSignal.any([stop, AbortSignal.timeout(20000)])
  try {
    if (status) {
      const embed = new URL("https://publish.x.com/oembed")
      embed.searchParams.set("url", status.url)
      embed.searchParams.set("omit_script", "true")
      embed.searchParams.set("hide_thread", "true")
      const response = await download(
        embed.href,
        { Accept: "application/json" },
        signal,
        "rss",
        async (target) => target.href === embed.href && allowed(target),
      )
      if (response.status !== 200) return { reason: "network" }
      try {
        return { clip: parseXPost(response.text, status.id) }
      } catch {
        return { reason: "empty" }
      }
    }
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
    if (/^HTTP \d{3}$/.test(reason) || e instanceof FeedBackoff)
      return { reason: status ? "empty" : "http" }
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
