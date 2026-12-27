import { isIP } from "node:net"
import type { FolderHint } from "@follow/shared/device-rss"
import { parseHTML } from "linkedom"
import type { downloadText } from "./rss-parser"

function origin(home: string) {
  try {
    const u = new URL(home)
    if (
      !["http:", "https:"].includes(u.protocol) ||
      u.username ||
      u.password ||
      u.port ||
      isIP(u.hostname) ||
      !/^[a-z\d.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
      /\.(?:local|localhost|internal|home|lan|intranet|arpa|onion|invalid|test|example)$/i.test(
        u.hostname,
      )
    )
      return
    return new URL(u.origin)
  } catch {
    return
  }
}

// Read a short, public description only. No article body, scripts, or feed parameters.
function description(html: string) {
  const head = html.slice(0, 128 * 1024).split(/<\/head\s*>|<body\b/i, 1)[0]!
  const { document } = parseHTML(head)
  for (const selector of [
    'meta[name="description"]',
    'meta[property="og:description"]',
    'meta[name="twitter:description"]',
  ]) {
    const value = document
      .querySelector(selector)
      ?.getAttribute("content")
      ?.slice(0, 1000)
      .replace(/<[^>]*>/g, " ")
      .replace(
        /(?:https?|rsshub):\/\/\S+|[\w.+-]+@[\w.-]+|\S*(?:password|key|secret|token|signature|auth)\s*=\s*\S+/gi,
        " ",
      )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 180)
    if (value) return value
  }
  return undefined
}

export async function collectFolderHints(
  sites: { id: string; home: string }[],
  download: typeof downloadText,
  allowed: (url: URL) => Promise<boolean>,
  stop: AbortSignal,
): Promise<Record<string, FolderHint>> {
  const origins = new Map<string, { url: URL; ids: string[] }>()
  for (const { id, home } of sites) {
    const url = origin(home)
    if (!url) continue
    const group = origins.get(url.origin) ?? { url, ids: [] }
    group.ids.push(id)
    origins.set(url.origin, group)
  }
  const queue = origins.values()
  const hints: Record<string, FolderHint> = Object.create(null)
  const budget = AbortSignal.any([stop, AbortSignal.timeout(15000)])
  async function worker() {
    for (const { url, ids } of queue) {
      if (budget.aborted) return
      const signal = AbortSignal.any([budget, AbortSignal.timeout(4000)])
      const host = url.hostname
      try {
        const valid = async (target: URL) => {
          if (
            signal.aborted ||
            !origin(target.href) ||
            target.hostname.replace(/^www\./, "") !== host.replace(/^www\./, "") ||
            target.search
          )
            return false
          const ok = await allowed(target)
          if (ok && !signal.aborted && target.hostname === host)
            for (const id of ids) hints[id] = { host }
          return ok && !signal.aborted
        }
        const result = await download(
          url.href,
          { Accept: "text/html,application/xhtml+xml" },
          signal,
          "rss",
          valid,
        )
        if (
          signal.aborted ||
          result.status !== 200 ||
          !/(?:text\/html|application\/xhtml\+xml)/i.test(result.mime)
        )
          continue
        const info = description(result.text)
        if (info) for (const id of ids) if (hints[id]) hints[id]!.description = info
      } catch {
        // An unavailable site must not block grouping. Keep only verified domain information.
      }
    }
  }
  const workers = Promise.all(Array.from({ length: Math.min(6, origins.size) }, worker))
  if (!budget.aborted) {
    let finish!: () => void
    const timeout = new Promise<void>((resolve) => {
      finish = resolve
    })
    budget.addEventListener("abort", finish, { once: true })
    try {
      await Promise.race([workers, timeout])
    } finally {
      budget.removeEventListener("abort", finish)
    }
  }
  return hints
}
