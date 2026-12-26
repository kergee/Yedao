import { createHash } from "node:crypto"

import type { LocalArticle, LocalImage } from "@follow/shared/device-rss"
import { DOMParser, parseHTML } from "linkedom"

import { routedFetch } from "./network"
import { articleLink as link, articleMarkup, textWithImages, webURL } from "./rss-content"

const maxBytes = 5 * 1024 * 1024

function plain(value: string, images?: LocalImage[], base?: string) {
  if (!value) return ""
  const { document } = parseHTML(`<html><body>${value}</body></html>`)
  document.querySelectorAll("style,script,iframe,noscript,template").forEach((n) => n.remove())
  document
    .querySelectorAll("br,p,div,li,tr,blockquote,pre,h1,h2,h3,h4")
    .forEach((n) => n.after("\n"))
  if (images && base) return textWithImages(document.body, base, images)
  return (document.body.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim()
}

interface XmlNode {
  localName: string
  children: ArrayLike<XmlNode>
  textContent: string | null
  innerHTML: string
  getAttribute(name: string): string | null
}
const tag = (node: XmlNode) => node.localName.toLowerCase().split(":").at(-1)
const children = (node: XmlNode) => Array.from(node.children)
function child(node: XmlNode, name: string) {
  return children(node).find((n) => tag(n) === name)
}
function value(node: XmlNode, ...names: string[]) {
  for (const name of names) {
    const text = child(node, name)?.textContent?.trim()
    if (text) return text
  }
  return ""
}

// XML mode preserves entity references in attribute values.
function attribute(node: XmlNode | undefined, name: string) {
  const text = node?.getAttribute(name)
  if (!text || !text.includes("&")) return text
  return text.replace(/&(?:amp|quot|lt|gt|apos|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (entity) => {
    const names: Record<string, string> = {
      "&amp;": "&",
      "&quot;": '"',
      "&lt;": "<",
      "&gt;": ">",
      "&apos;": "'",
    }
    if (names[entity]) return names[entity]
    const code = entity.startsWith("&#x")
      ? Number.parseInt(entity.slice(3, -1), 16)
      : Number(entity.slice(2, -1))
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ""
  })
}
function xmlRoot(xml: string) {
  if (/<!ENTITY\s/i.test(xml) || /<!DOCTYPE\s/i.test(xml)) throw new Error("format")
  const root = new DOMParser().parseFromString(xml, "text/xml")
    .documentElement as unknown as XmlNode
  if (!root) throw new Error("format")
  return root
}

type FeedItem = {
  html?: string
  images?: LocalImage[]
  author?: string
  guid: string
  title: string
  date: string
  url: string
  body: string
}

function markup(value: string, base: string) {
  if (
    !/<(?:p|div|a|h[1-6]|pre|blockquote|ul|ol|table|figure)[\s>]/i.test(value) ||
    value.length > 250000
  )
    return undefined
  const { document } = parseHTML(`<html><body>${value}</body></html>`)
  document
    .querySelectorAll("style,script,iframe,noscript,template,svg,object")
    .forEach((n) => n.remove())
  return articleMarkup(document.body, base)
}
function xmlFeed(input: string, base: string) {
  const root = xmlRoot(input)
  const kind = tag(root)
  if (!kind || !["rss", "rdf", "feed"].includes(kind)) throw new Error("format")
  const channel = kind === "feed" ? root : child(root, "channel")
  if (!channel) throw new Error("format")
  const title = plain(value(channel, "title"))
  const nodes = children(kind === "rdf" ? root : channel).filter(
    (n) => tag(n) === "item" || tag(n) === "entry",
  )
  const home = link(attribute(root, "xml:base") ?? "", base) || base
  const items = nodes.slice(0, 300).map((item) => {
    const href = children(item).find(
      (n) => tag(n) === "link" && (!n.getAttribute("rel") || n.getAttribute("rel") === "alternate"),
    )
    const guid = value(item, "guid", "id") || item.getAttribute("rdf:about") || ""
    const body =
      child(item, "encoded") ??
      child(item, "content") ??
      child(item, "description") ??
      child(item, "summary")
    const text = body?.children.length ? body.innerHTML : (body?.textContent ?? "")
    const images: LocalImage[] = []
    const itemBase = link(attribute(item, "xml:base") ?? "", home) || home
    const url = link(
      attribute(href, "href") ||
        href?.textContent?.trim() ||
        (/^https?:\/\//i.test(guid) ? guid : ""),
      itemBase,
    )
    const articleURL = url || itemBase
    const bodyText =
      body?.getAttribute("type") === "text" ? text.trim() : plain(text, images, articleURL)
    if (!images.length) {
      const cover = children(item).find(
        (el) =>
          tag(el) === "thumbnail" ||
          (["content", "enclosure"].includes(tag(el) ?? "") &&
            (attribute(el, "type")?.startsWith("image/") || attribute(el, "medium") === "image")),
      )
      const src = link(attribute(cover, "url") || "", articleURL)
      if (src) images.push({ src, alt: "", offset: 0 })
    }
    return {
      images,
      guid,
      title: plain(value(item, "title")),
      author: value(child(item, "author") ?? item, "name") || value(item, "author", "creator"),
      date: value(item, "published", "pubdate", "date", "updated"),
      url,
      html: body?.getAttribute("type") === "text" ? undefined : markup(text, articleURL),
      body: bodyText,
    }
  })
  return { title, items }
}

function jsonFeed(input: string, base: string) {
  const data = JSON.parse(input) as {
    version?: string
    title?: string
    items?: Record<string, unknown>[]
  }
  if (!data.version?.startsWith("https://jsonfeed.org/version/") || !Array.isArray(data.items))
    throw new Error("format")
  return {
    title: String(data.title ?? ""),
    items: data.items.slice(0, 300).map((row) => {
      const url = link(String(row.url ?? row.external_url ?? ""), base)
      const images: LocalImage[] = []
      const body = row.content_text
        ? String(row.content_text)
        : plain(String(row.content_html ?? row.summary ?? ""), images, url || base)
      const cover = link(String(row.image ?? row.banner_image ?? ""), url || base)
      if (cover && !images.length) images.push({ src: cover, alt: "", offset: 0 })
      return {
        html: row.content_html ? markup(String(row.content_html), url || base) : undefined,
        guid: String(row.id ?? ""),
        title: String(row.title ?? ""),
        author: String(
          (
            (Array.isArray(row.authors) ? row.authors[0] : row.author) as
              { name?: string } | undefined
          )?.name ?? "",
        ),
        date: String(row.date_published ?? row.date_modified ?? ""),
        url,
        body,
        images,
      }
    }),
  }
}

export function feedArticleId(feed: string, guid: string) {
  return `${createHash("sha256").update(`${feed}\n${guid}`).digest("hex")}`
}

export function parseFeed(input: string, base: string, feed: string, now: number) {
  const { title, items } = input.trimStart().startsWith("{")
    ? jsonFeed(input, base)
    : xmlFeed(input, base)
  let latest: number | null = null
  const unique = new Map<string, LocalArticle>()
  for (const item of items as FeedItem[]) {
    if (!(item.title || item.body || item.url)) continue
    const guid =
      item.guid || item.url || [item.title, item.date, item.body.slice(0, 160)].join("\n")
    const id = feedArticleId(feed, guid)
    if (unique.has(id)) continue
    const time = Date.parse(item.date)
    if (Number.isFinite(time) && time > 0 && time <= now + 300000)
      latest = Math.max(latest ?? 0, time)
    unique.set(id, {
      html: item.html,
      images: item.images?.filter((image) => image.offset <= 250000),
      id,
      title: (item.title || item.body.slice(0, 100) || item.url).slice(0, 500),
      url: item.url,
      published:
        Number.isFinite(time) && time > 0 && time <= now + 300000 ? time : now - unique.size,
      body: item.body.slice(0, 250000),
      author: item.author?.slice(0, 500),
      source: title.slice(0, 200),
    })
  }
  return { title: title.slice(0, 200), articles: [...unique.values()], latest }
}

export class FeedBackoff extends Error {
  constructor(
    status: number,
    readonly until: number,
  ) {
    super(`HTTP ${status}`)
  }
}

// Only allow the same public object on Reeder's storage tenant.
export function reederRedirect(from: URL, to: URL) {
  return (
    from.origin === "https://reederapp.net" &&
    /^\/[\w-]+\.json$/.test(from.pathname) &&
    !from.search &&
    to.origin === "https://149ff8376a964c67a0af03641403af20.s3.pub1.infomaniak.cloud" &&
    !to.username &&
    !to.password &&
    !to.search &&
    to.pathname === `/feeds${from.pathname}`
  )
}

export async function downloadText(
  endpoint: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  service: "rss" | "hub" = "rss",
  allowPage?: (url: URL) => Promise<boolean>,
) {
  let url = webURL(endpoint)
  const limited = AbortSignal.any([signal, AbortSignal.timeout(30000)])
  for (let count = 0; count < 5; count++) {
    if (allowPage && !(await allowPage(url))) throw new Error("blocked")
    const response = await routedFetch(service, url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers,
      signal: limited,
      redirect: "manual",
    })
    if (response.status === 304) return { status: 304 as const }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()

      const location = response.headers.get("location")
      if (!location) throw new Error("redirect")
      const next = webURL(location, url.href)
      if (allowPage) {
        if (next.protocol !== "https:" && next.origin !== url.origin) throw new Error("redirect")
      } else if (reederRedirect(url, next)) {
        headers = { Accept: headers.Accept ?? "application/feed+json" }
      } else if (
        next.origin !== url.origin &&
        !(next.protocol === "https:" && next.hostname === url.hostname && url.protocol === "http:")
      )
        throw new Error("redirect")
      url = next
      continue
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()

      if (response.status === 429 || response.status === 503) {
        const after = response.headers.get("retry-after")?.trim()
        const retry =
          after && /^\d+$/.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after ?? "")
        throw new FeedBackoff(
          response.status,
          Math.max(Date.now() + 900000, Number.isFinite(retry) ? retry : 0),
        )
      }
      throw new Error(`HTTP ${response.status}`)
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const result = await reader.read()
      if (result.done) break
      size += result.value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        throw new Error("size")
      }
      chunks.push(result.value)
    }
    const data = Buffer.concat(chunks)
    const charset =
      response.headers.get("content-type")?.match(/charset=["']?([\w-]+)/i)?.[1] ||
      (allowPage &&
        data
          .subarray(0, 4096)
          .toString("latin1")
          .match(/<meta\b[^>]*charset\s*=\s*["']?([\w-]+)/i)?.[1]) ||
      data
        .subarray(0, 160)
        .toString()
        .match(/<\?xml[^>]*encoding=["']([\w-]+)/i)?.[1] ||
      "utf-8"
    let text: string
    try {
      text = new TextDecoder(charset).decode(data)
    } catch {
      text = data.toString("utf8")
    }
    return {
      status: 200 as const,
      base: url.href,
      mime: response.headers.get("content-type") ?? "",
      text,
      etag: response.headers.get("etag") ?? "",
      modified: response.headers.get("last-modified") ?? "",
    }
  }
  throw new Error("redirect")
}
