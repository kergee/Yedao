import type { OpmlRow } from "@follow/shared/device-rss"
import { SaxesParser } from "saxes"

function label(value: string, limit: number) {
  return value
    .replace(/\p{Cc}/gu, " ")
    .trim()
    .slice(0, limit)
    .trim()
}

function similar(url: URL) {
  // Keep path case and the full query. Different keys may denote different feeds.
  return (
    (url.protocol === "rsshub:" ? "rsshub:" : "") +
    url.host +
    url.pathname.replace(/\/+$/, "") +
    url.search
  )
}

export function parseOpml(
  xml: string,
  known: { url: URL; title: string }[],
  sourceURL: (value: string) => URL | undefined,
) {
  if (typeof xml !== "string" || Buffer.byteLength(xml) > 5_000_000) throw new Error("size")
  const rows: OpmlRow[] = []
  const urls: (URL | undefined)[] = []
  const existing = new Map(known.map(({ url, title }) => [url.href, title]))
  const aliases = new Map(known.map(({ url, title }) => [similar(url), title]))
  const titles = new Map(
    known.filter((k) => k.title).map((k) => [k.title.trim().toLowerCase(), k.title]),
  )
  // A feed can move hosts and change its title. Only flag a unique, explicit
  // homepage match for review. A shared feed host is not proof of identity.
  const sites = new Map<string, string | null>()
  for (const { url, title } of known) {
    if (url.protocol !== "rsshub:") sites.set(url.host, sites.has(url.host) ? null : title)
  }
  function movedSite(home: string | undefined, feed: URL) {
    if (!home || feed.protocol === "rsshub:") return
    try {
      const site = sourceURL(home)
      if (
        site &&
        site.host !== feed.host &&
        site.pathname === "/" &&
        !site.search &&
        site.protocol !== "rsshub:"
      ) {
        return sites.get(site.host) ?? undefined
      }
    } catch {
      // An invalid optional homepage does not invalidate the feed itself.
    }
    return
  }
  const seen = new Set<string>()
  const stack: string[] = []
  const folders: string[] = []
  const parser = new SaxesParser()
  parser.on("doctype", () => {
    throw new Error("doctype")
  })
  parser.on("opentag", ({ name, attributes }) => {
    const tag = name.toLowerCase()
    if (stack.length > 64 || (!stack.length && tag !== "opml")) throw new Error("format")
    stack.push(tag)
    const folder = folders.at(-1) ?? ""
    folders.push(folder)
    if (stack[1] !== "body" || tag !== "outline") return
    const raw = attributes.xmlUrl ?? attributes.xmlurl ?? attributes.XMLURL
    const title = label(attributes.title?.trim() || attributes.text || "", 200)
    if (raw === undefined && attributes.type?.toLowerCase() !== "rss") {
      if (title) folders[folders.length - 1] = label(folder ? folder + " / " + title : title, 48)
      return
    }
    if (rows.length >= 20000) throw new Error("size")
    let url: URL | undefined
    try {
      if (/^(https?|rsshub):\/\//i.test(raw?.trim() ?? "")) url = sourceURL(raw!)
    } catch {
      // Keep an invalid row visible without echoing credentials or parser errors.
    }
    urls.push(url)
    if (!url) {
      rows.push({ title, folder, address: "", status: "invalid" })
      return
    }
    const match =
      aliases.get(similar(url)) ??
      (title ? titles.get(title.toLowerCase()) : undefined) ??
      movedSite(attributes.htmlUrl ?? attributes.htmlurl, url)
    const status = existing.has(url.href)
      ? "existing"
      : seen.has(url.href)
        ? "duplicate"
        : match !== undefined
          ? "possible"
          : "new"
    rows.push({
      title: title || url.hostname,
      folder,
      address: url.protocol + "//" + url.host + url.pathname + (url.search ? "?…" : ""),
      status,
      match: status === "possible" ? match : undefined,
    })
    seen.add(url.href)
    aliases.set(similar(url), title || url.hostname)
    if (title) titles.set(title.toLowerCase(), title)
  })
  parser.on("closetag", () => {
    stack.pop()
    folders.pop()
  })
  parser.write(xml).close()
  if (!rows.length) throw new Error("empty")
  return { rows, urls }
}
