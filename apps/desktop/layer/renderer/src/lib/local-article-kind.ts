import { isDeviceId } from "@follow/shared/device-rss"

const readMore =
  /(?:点[击此开]\s*)?(?:查看原文|阅读原文|打开原文|阅读全文|查看全文|继续阅读|原文链接|read more|continue reading|full article|view original|open original)[\s.>\]）)…»→↗。!！]*$/i

// Only inspect small local RSS bodies. A link or repeated title is not useful input for AI.
export function localArticleKind(id: string, html?: string | null, title?: string | null) {
  if (!isDeviceId(id) || !html || html.length > 16000) return "article"
  const template = document.createElement("template")
  template.innerHTML = html
  if (template.content.querySelector("video,audio,iframe")) return "article"
  const text = (template.content.textContent || "").replace(/\s+/g, " ").trim()
  const remaining = text.replace(readMore, "").trim()
  if (
    !template.content.querySelector("img") &&
    (!remaining || remaining === title?.trim() || /^https?:\/\/\S+$/i.test(remaining))
  )
    return "link"
  if (text && (remaining !== text || /(?:\.{3}|…)$/.test(text) || text.length < 300))
    return "excerpt"
  return "article"
}
