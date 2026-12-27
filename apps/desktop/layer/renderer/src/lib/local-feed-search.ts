import type { DeviceFeed } from "@follow/shared/device-rss"

function normalize(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
}

function hostname(home: string) {
  try {
    return new URL(home).hostname
  } catch {
    return ""
  }
}

export function searchLocalFeeds(feeds: DeviceFeed[], query: string, pending: string) {
  const term = normalize(query)
  if (!term) return []

  const matches: { feed: DeviceFeed; folder: string; site: string; rank: number }[] = []
  for (const feed of feeds) {
    const title = normalize(feed.title)
    const folder = feed.category || pending
    const host = hostname(feed.home)
    const site = feed.siteHost || host
    // A feed's display name takes precedence over its website and folder.
    let rank: number
    if (title === term) rank = 0
    else if (title.startsWith(term)) rank = 1
    else if (title.includes(term)) rank = 2
    else if (normalize(site).includes(term) || normalize(host).includes(term)) rank = 3
    else if (normalize(folder).includes(term)) rank = 4
    else continue
    matches.push({ feed, folder, site, rank })
  }
  return matches.sort((a, b) => a.rank - b.rank || a.feed.title.localeCompare(b.feed.title))
}
