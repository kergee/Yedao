import type { HtmlArticle, HtmlReadingStyle } from "@follow/shared/device-rss"
import { cssFileLimit, isOfflineCSS } from "@follow/shared/device-rss"
import { parseHTML } from "linkedom"

import { inlinePhoto } from "./offline-photos"
import { articleLink, escapeHTML as esc } from "./rss-content"

export interface HtmlLabels {
  lang: string
  archive: string
  original: string
  missing: string
  summary: string
  media: string
  untitled: string
  uncategorized: string
}

const css = `
:root{color-scheme:light dark;--paper:#fff;--ink:#232729;--muted:#686f72;--rule:#dee4e4;--tint:#f3f7f7;--accent:#00696b}
@media(prefers-color-scheme:dark){:root{--paper:#171a1c;--ink:#e6e9e9;--muted:#aab3b3;--rule:#3a4445;--tint:#22282b;--accent:#7dd5cf}}
body{margin:auto;max-width:46rem;padding:clamp(24px,6vw,70px) 5vw 12vh;background:var(--paper);color:var(--ink);font:17px/1.85 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
h1,h2,h3,h4{line-height:1.4;text-wrap:pretty}header{border-bottom:1px solid var(--rule);padding-bottom:1.35rem;margin-bottom:2rem}header h1{margin:.55rem 0 .8rem;font-size:clamp(1.65rem,4.5vw,2.2rem);letter-spacing:-.025em}
a{color:var(--accent);text-underline-offset:.18em}small,figcaption,caption,.meta,aside{color:var(--muted);font-size:.89rem}
img{height:auto;max-width:100%;display:block;margin:1.4em auto}figcaption{text-align:center}figure,blockquote{margin:1.5em 0}
blockquote{padding:0 1em;border-left:3px solid var(--accent)}hr{border:0;border-top:1px solid var(--rule);margin:2em 0}
pre,aside{padding:1em;border-radius:.55em;background:var(--tint)}pre,table,math[display=block]{overflow:auto;display:block}pre{tab-size:4;line-height:1.55}aside{margin-bottom:1.5rem}
code,kbd{font: .92em/1.6 ui-monospace,Consolas,monospace;background:var(--tint);padding:.1em .25em;border-radius:.2em}pre code{padding:0}
table{border-collapse:collapse}th,td{padding:.35em .8em;border:1px solid var(--rule);min-width:4em}th{background:var(--tint)}
nav{display:flex;gap:.5em;flex-wrap:wrap}nav a{padding:.22em .65em;background:var(--tint);border-radius:.4em;font-size:.87rem;text-decoration:none}
section{margin:2.6em 0}section h2{font-size:1.25em}section a{display:block;text-decoration:none;border-top:1px solid var(--rule);padding:.78em 0;font-weight:550}
section a:hover{text-decoration:underline}section a small{display:block;font-weight:400}section h2 small{font-weight:400}.missing{color:var(--muted);border:1px dashed var(--rule);display:block;text-align:center;padding:1em;margin:1em 0}
@media print{nav,header>a{display:none}pre{white-space:pre-wrap}img,pre,tr{break-inside:avoid}}
`

function readingCSS(style: HtmlReadingStyle) {
  const { fontSize, lineHeight, fontFamily, dark, accent } = style
  const family =
    typeof fontFamily === "string" && /^[\p{L}\p{M}\p{N} _.,'"-]{1,512}$/u.test(fontFamily)
      ? fontFamily
      : "system-ui,sans-serif"
  const color =
    typeof accent === "string" && /^(?:#[a-f\d]{6}|rgba?\([\d., %/]+\))$/i.test(accent)
      ? accent
      : "#ff622d"
  const size = Number.isFinite(fontSize) && fontSize >= 8 && fontSize <= 96 ? fontSize : 16
  const height =
    Number.isFinite(lineHeight) && lineHeight >= 1 && lineHeight <= 6 ? lineHeight : 1.75
  // Standalone HTML has no shadow host. Give the reader rules an equivalent,
  // article-only scope without exposing database identifiers or publisher CSS.
  // The scope root itself must match :scope, not the implicit descendant selector.
  const custom =
    typeof style.css === "string" &&
    Buffer.byteLength(style.css) <= cssFileLimit &&
    isOfflineCSS(style.css)
      ? style.css
          .replace(/:host(?:-context)?\(/gi, ":scope:is(")
          .replace(/:host\b/gi, ":scope")
          .replace(/<\//g, "<\\/")
      : ""
  return `
:root{color-scheme:${dark ? "dark" : "light"};--accent:${color};${
    dark
      ? "--paper:#1c1c1e;--ink:#e5e7eb;--muted:#aab3b3;--rule:#3a4445;--tint:#262629"
      : "--paper:#fff;--ink:#334155;--muted:#747474;--rule:#e2e8f0;--tint:#f8fafc"
  }}
body{max-width:36rem;font-family:${family};font-size:${size}px;line-height:${height}}
header h1{font-size:1.7rem;line-height:1.5}header{border:none}article{display:flow-root}
article a{font-weight:600;text-decoration:none}article a:hover{text-decoration:underline}
article table{display:table;width:100%}article div:has(> table){overflow:auto}
article pre{white-space:pre-wrap;border:1px solid var(--rule);background:var(--paper);color:var(--ink)}
article div:has(> pre){display:flow-root}article div:has(> pre) pre{margin-top:.5rem}article [data-photo-src]{display:block;margin:1.4em auto}
article img{margin:auto}article td,article th{min-width:0;border-width:0 0 1px}
@scope ([data-print-entry]) {
${custom}
}`
}

function start(title: string, lang: string, style?: HtmlReadingStyle) {
  return `<!doctype html>
<html lang="${esc(lang)}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><style>${css}${style ? readingCSS(style) : ""}</style></head><body>`
}
export function day(timestamp: number) {
  const d = new Date(timestamp)
  return timestamp > 0 && Number.isFinite(d.getTime())
    ? [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, "0"),
        String(d.getDate()).padStart(2, "0"),
      ].join("-")
    : ""
}
function byline(a: HtmlArticle) {
  return [...new Set([a.source, a.author, day(a.published)])]
    .filter(Boolean)
    .map((s) => esc(s!))
    .join(" · ")
}
function link(raw: string, base: string) {
  if (!raw) return ""
  try {
    const url = new URL(raw, base || undefined)
    return articleLink(url.href, "") ? esc(url.href) : ""
  } catch {
    return ""
  }
}
const tags = new Set(
  "p div h1 h2 h3 h4 h5 h6 blockquote ul ol li strong b em i s u del ins mark small kbd samp sub sup code pre table caption thead tbody tfoot tr td th figure figcaption dl dt dd details summary ruby rt rp time math mrow mn mi mo mtext msqrt mroot mfrac msup msub msubsup munder mover munderover mtable mtr mtd mspace".split(
    " ",
  ),
)
const omit = new Set(
  "script style template noscript object embed form input textarea button base meta link svg annotation annotation-xml".split(
    " ",
  ),
)

export function parseArticle(content: string, base: string, title?: string) {
  const { document } = parseHTML("<html><body></body></html>")
  document.body.innerHTML = content
  for (const node of document.body.querySelectorAll(
    "script,style,template,noscript,form,object,svg",
  ))
    node.remove()
  const images = new Map<Element, string>()
  for (const el of document.body.querySelectorAll("img")) {
    if (["width", "height"].some((k) => Number.parseInt(el.getAttribute(k) ?? "", 10) <= 2))
      continue
    const src =
      el.getAttribute("data-original") ||
      el.getAttribute("data-src") ||
      el.getAttribute("data-lazy-src") ||
      el.getAttribute("src") ||
      ""
    images.set(
      el,
      /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(src) ? src : articleLink(src, base),
    )
  }
  const urls = [...new Set([...images.values()].filter((src) => src.startsWith("http")))]
  const text = document.body.textContent?.trim() ?? ""
  const excerpt =
    ((!text || text === title?.trim()) && !images.size) ||
    /(?:\.{3}|…|阅读全文|查看全文|继续阅读|查看原文|阅读原文|read more|continue reading|full article|view original)[\s.>\]）)…»→]*$/i.test(
      text,
    )
  return { root: document.body, images, urls, excerpt, text }
}

type Parsed = ReturnType<typeof parseArticle>
// Yield image data separately so a long illustrated article never needs one huge Base64 string.
export function* articlePage(
  article: HtmlArticle,
  parsed: Parsed,
  l: HtmlLabels,
  photo: (src: string) => string | undefined,
  back = false,
  onMissing?: () => void,
  style?: HtmlReadingStyle,
): Generator<string> {
  const title = article.title || l.untitled
  const base = articleLink(article.url, "")
  const href = link(article.url, "")
  yield start(title, l.lang, style)
  const clip = /^(?:rss-)?clip-/.test(article.id)
  yield `<header>${back ? `<a href="../index.html">← ${esc(l.archive)}</a>` : ""}<h1>${esc(title)}</h1><div class="meta">${byline(article)}${href ? `　<a href="${href}" rel="noopener noreferrer">${esc(l.original)}</a>` : ""}</div></header>`
  yield style
    ? `<div data-print-entry="${clip ? "rss-clip-page" : "page"}"><article id="follow-entry-render" class="prose${style.dark ? " prose-invert" : ""}">`
    : "<article>"
  if (parsed.excerpt) yield `<aside>${esc(l.summary)}</aside>`
  // Emit only known elements and rebuilt attributes, never publisher CSS, event handlers or embeds.
  function* render(node: Node, depth: number): Generator<string> {
    if (depth > 90) return
    if (node.nodeType === 3) {
      let text = node.textContent ?? ""
      if (!node.parentElement?.closest("pre,code") && text.includes("caption")) {
        text = text.replace(/\[caption\s+(?:id|align|width)=[^\]]{0,400}\]|\[\/caption\]/gi, "")
      }
      yield esc(text)
      return
    }
    if (node.nodeType !== 1) return
    const el = node as Element
    const tag =
      style && el.localName === "p" && el.querySelector("img") ? "div" : el.localName.toLowerCase()
    if (omit.has(tag)) return
    if (tag === "br" || tag === "hr") {
      yield `<${tag}>`
      return
    }
    if (tag === "img") {
      const src = parsed.images.get(el)
      if (src === undefined) return
      const alt = esc(el.getAttribute("alt") || el.getAttribute("title") || "")
      const data = src.startsWith("data:")
        ? src.length < 34 * 1024 * 1024
          ? inlinePhoto(Buffer.from(src.slice(src.indexOf(",") + 1), "base64"))
          : undefined
        : src && photo(src)
      if (!data) onMissing?.()
      if (style && data) yield '<span data-photo-src="">'
      yield data
        ? `<img alt="${alt}" src="${data}">`
        : `<span class="missing">${esc(l.missing)} ${alt}</span>`
      if (style && data) yield "</span>"
      return
    }
    if (tag === "audio" || tag === "video" || tag === "iframe") {
      const url =
        link(
          el.getAttribute("src") || el.querySelector("source")?.getAttribute("src") || "",
          base,
        ) || href
      if (url) yield `<a href="${url}" rel="noopener noreferrer">${esc(l.media)}</a>`
      return
    }
    let attr = ""
    const target = tag === "a" && link(el.getAttribute("href") || "", base)
    if (target) attr = ` href="${target}" rel="noopener noreferrer"`
    if (tag === "td" || tag === "th")
      for (const key of ["rowspan", "colspan"]) {
        const span = el.getAttribute(key)
        if (span && /^[1-9]\d{0,2}$/.test(span)) attr += ` ${key}="${span}"`
      }
    if (tag === "math" && el.getAttribute("display") === "block") attr = ' display="block"'
    const keep = tags.has(tag) || target
    const wrap = style && (tag === "table" || tag === "pre")
    if (wrap) yield "<div>"
    if (keep) yield `<${tag}${attr}>`
    for (const child of el.childNodes) yield* render(child, depth + 1)
    if (keep) yield `</${tag}>`
    if (wrap) yield "</div>"
  }
  for (const child of parsed.root.childNodes) yield* render(child, 0)
  yield style ? "</article></div></body></html>" : "</article></body></html>"
}

export type ArchiveEntry = HtmlArticle & { directory: string; file: string }
export function archiveIndex(entries: ArchiveEntry[], l: HtmlLabels) {
  const groups = new Map<string, ArchiveEntry[]>()
  for (const entry of entries) {
    const key = entry.folder || l.uncategorized
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(entry)
  }
  const nav: string[] = [],
    sections: string[] = []
  for (const [name, items] of groups) {
    const id = `group-${sections.length}`
    nav.push(`<a href="#${id}">${esc(name)} · ${items.length}</a>`)
    const list = items
      .sort((a, b) => b.published - a.published)
      .map(
        (a) =>
          `<a href="${encodeURIComponent(a.directory)}/${encodeURIComponent(a.file)}">${esc(a.title || l.untitled)}<small>${byline(a)}</small></a>`,
      )
    sections.push(
      `<section id="${id}"><h2>${esc(name)} <small>${items.length}</small></h2>${list.join("\n")}</section>`,
    )
  }
  return `${start(l.archive, l.lang)}<header><h1>${esc(l.archive)} <small>${entries.length}</small></h1><nav>${nav.join("")}</nav></header>${sections.join("\n")}</body></html>`
}
