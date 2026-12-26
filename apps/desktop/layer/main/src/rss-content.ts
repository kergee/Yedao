import type { LocalImage } from "@follow/shared/device-rss"

export function webURL(value: string, base?: string) {
  const url = new URL(value.trim(), base || undefined)
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.href.length > 4096
  )
    throw new Error("url")
  url.hash = ""
  return url
}

export function articleLink(value: string, base: string) {
  if (!value) return ""
  try {
    return webURL(value, base).href
  } catch {
    return ""
  }
}

// Keep image references separate from the plain text sent to models.
export function textWithImages(
  root: Pick<ParentNode, "querySelectorAll"> & { textContent: string | null },
  base: string,
  images: LocalImage[],
) {
  const seen = new Set<string>()
  const marker = "\u0000folo-photo\u0000"
  for (const node of root.querySelectorAll("img")) {
    if (images.length >= 48) break
    const src = articleLink(
      node.getAttribute("data-original") ||
        node.getAttribute("data-src") ||
        node.getAttribute("src") ||
        "",
      base,
    )
    if (
      !src ||
      seen.has(src) ||
      ["width", "height"].some((key) => Number.parseInt(node.getAttribute(key) ?? "", 10) <= 2)
    )
      continue
    seen.add(src)
    const text = node.getAttribute("alt") || node.getAttribute("title") || ""
    node.replaceWith(marker)
    images.push({ src, alt: text.slice(0, 250), offset: 0 })
  }
  const sections = (root.textContent ?? "")
    .replaceAll("\r", "")
    .replaceAll("\u00a0", " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .split(marker)
  let body = sections[0] ?? ""
  for (let i = 1; i < sections.length; i++) {
    const image = images[i - 1]
    if (image) image.offset = body.length
    body += `\n${sections[i]}`
  }
  return body
}

export const escapeHTML = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")

// Rebuild a small subset of markup instead of forwarding publisher HTML and attributes.
const allowed = new Set(
  "p div h1 h2 h3 h4 h5 h6 blockquote ul ol li strong b em i s u del code pre table thead tbody tr td th sup sub figure figcaption".split(
    " ",
  ),
)
export function articleMarkup(root: Element, base: string, imageLimit = 48) {
  const seen = new Set<string>()
  const render = (node: Node, depth: number): string => {
    if (depth > 60) return ""
    if (node.nodeType === 3) return escapeHTML(node.textContent ?? "")
    if (node.nodeType !== 1) return ""
    const el = node as Element
    const tag = el.localName.toLowerCase()
    if (tag === "img") {
      const src = articleLink(
        el.getAttribute("data-original") ||
          el.getAttribute("data-src") ||
          el.getAttribute("data-lazy-src") ||
          el.getAttribute("src") ||
          "",
        base,
      )
      if (
        !src ||
        seen.has(src) ||
        seen.size >= imageLimit ||
        ["width", "height"].some((k) => Number.parseInt(el.getAttribute(k) ?? "", 10) <= 2)
      )
        return ""
      seen.add(src)
      return `<img src="${escapeHTML(src)}" alt="${escapeHTML(el.getAttribute("alt") ?? "")}">`
    }
    if (tag === "br" || tag === "hr") return `<${tag}>`
    const children = Array.from(el.childNodes, (child) => render(child, depth + 1)).join("")
    if (tag === "a") {
      const href = articleLink(el.getAttribute("href") ?? "", base)
      return href ? `<a href="${escapeHTML(href)}">${children}</a>` : children
    }
    return allowed.has(tag) ? `<${tag}>${children}</${tag}>` : children
  }
  return Array.from(root.childNodes, (node) => render(node, 0)).join("")
}
