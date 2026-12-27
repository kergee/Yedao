import type { HtmlReadingStyle } from "@follow/shared/device-rss"
import { cssFileLimit, isOfflineCSS } from "@follow/shared/device-rss"

import { getUISettings } from "~/atoms/settings/ui"

export function parseReaderCSS(text: string) {
  if (new TextEncoder().encode(text).length > cssFileLimit || !isOfflineCSS(text)) return null
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(text)
  // Serialize parsed rules so comments (which can contain private notes) stay local.
  const css = Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n")
  if (!css && text.replace(/\/\*[\s\S]*?\*\//g, "").trim()) return null
  return isOfflineCSS(css) && new TextEncoder().encode(css).length <= cssFileLimit ? css : null
}

export function getReadingStyle(): HtmlReadingStyle {
  const { contentFontSize, contentLineHeight, readerFontFamily, customCSS } = getUISettings()
  const probe = document.createElement("span")
  probe.className = "text-accent"
  probe.style.fontFamily = readerFontFamily
  document.body.append(probe)
  const { color: accent, fontFamily } = getComputedStyle(probe)
  probe.remove()
  return {
    fontSize: contentFontSize || 16,
    lineHeight: contentLineHeight ? contentLineHeight * (1.75 / 1.5) : 1.75,
    fontFamily,
    accent,
    dark: document.documentElement.classList.contains("dark"),
    css: parseReaderCSS(customCSS || "") ?? "",
  }
}
