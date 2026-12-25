import { parseHTML } from "linkedom"

import { webURL } from "./rss-content"
import type { downloadText } from "./rss-parser"
import { parseFeed } from "./rss-parser"

type Entry = { title: string; url: string; date: string }
const day = /^\d{4}-\d{2}-\d{2}$/
const clean = (s: string) => s.replace(/\s+/g, " ").trim()

export function archiveURL(home: string, path: string) {
  const url = webURL(path, home)
  if (
    !path.trim() ||
    !home.startsWith("https://") ||
    url.origin !== home ||
    url.search ||
    url.href.includes("?") ||
    path.includes("#")
  )
    throw new Error("format")
  return url
}

export function canonicalLink(value: string) {
  try {
    const u = webURL(value)
    return u.origin + u.pathname.replace(/\/$/, "") + u.search
  } catch {
    return value
  }
}

// Only dated post rows on the selected site are eligible. Never crawl pagination or external links.
export function archiveEntries(html: string, base: string, now: number) {
  const { document } = parseHTML(html)
  const found = new Map<string, Entry>()
  const origin = new URL(base).origin
  for (const row of document.querySelectorAll("tr,article,li:has(time),.post-item")) {
    const time = row.querySelector("time")
    const date = clean(
      time?.getAttribute("datetime") ||
        time?.textContent ||
        row.querySelector("td")?.textContent ||
        "",
    ).slice(0, 10)
    const link =
      row.querySelector("h1 a[href],h2 a[href],h3 a[href],a[rel=bookmark]") ??
      row.querySelector("a[href]")
    const title = clean(link?.textContent ?? "").slice(0, 500)
    const href = link?.getAttribute("href")
    if (!title || !href || !day.test(date)) continue
    const stamp = Date.parse(`${date}T00:00:00`)
    if (
      !Number.isFinite(stamp) ||
      stamp > now ||
      new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date
    )
      continue
    try {
      const url = webURL(href, base)
      const key = canonicalLink(url.href)
      if (url.origin !== origin || url.search || key === canonicalLink(base) || found.has(key))
        continue
      found.set(key, { title, url: url.href, date })
    } catch {
      continue
    }
  }
  const recent = [...found.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20)
  if (!recent.length) throw new Error("empty")
  return recent
}

export async function fetchArchive(
  download: typeof downloadText,
  target: URL,
  signal: AbortSignal,
) {
  const res = await download(target.href, { Accept: "text/html" }, signal)
  if (res.status !== 200 || new URL(res.base).origin !== target.origin) throw new Error("redirect")
  return archiveEntries(res.text, res.base, Date.now())
}

export async function fetchPost(
  download: typeof downloadText,
  entry: Entry,
  id: string,
  signal: AbortSignal,
) {
  const res = await download(entry.url, { Accept: "text/html" }, signal)
  if (res.status !== 200 || canonicalLink(res.base) !== canonicalLink(entry.url))
    throw new Error("redirect")
  const { document } = parseHTML(res.text)
  const content =
    document.querySelector(".post-body,.entry-content,[itemprop=articleBody],.post-content") ??
    document.querySelector("article")
  const stamp = document.querySelector("time[itemprop=datePublished],article time")
  const published = clean(stamp?.getAttribute("datetime") || stamp?.textContent || "")
  if (
    !content ||
    (published && day.test(published.slice(0, 10)) && published.slice(0, 10) !== entry.date)
  )
    throw new Error("format")
  content
    .querySelectorAll("nav,script,iframe,style,form,noscript,footer,button,aside")
    .forEach((n) => n.remove())
  const item = {
    id: entry.url,
    url: entry.url,
    title: entry.title,
    content_html: content.innerHTML,
    date_published: `${entry.date}T00:00:00`,
  }
  const { articles } = parseFeed(
    JSON.stringify({ version: "https://jsonfeed.org/version/1.1", items: [item] }),
    res.base,
    id,
    Date.now(),
  )
  const article = articles[0]
  if (!article || !article.body.trim()) throw new Error("empty")
  return article
}
