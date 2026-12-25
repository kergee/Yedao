import type { DeviceItem } from "@follow/shared/device-rss"
import type { SpotlightRule } from "@follow/shared/spotlight"
import { compileSpotlightRules } from "@follow/utils/spotlight"

export type Story = {
  id: string
  title: string
  source: string
  text: string
  date: number
  feedId: string
  url: string
}

export function sampleText(text: string, limit: number) {
  if (text.length <= limit) return text
  const size = Math.floor((limit - 6) / 3)
  const center = Math.floor((text.length - size) / 2)
  return [text.slice(0, size), text.slice(center, center + size), text.slice(-size)].join("\n…\n")
}

// Share the input budget across large stories after reserving space for the short ones.
export function digestInput(stories: Story[], budget = 48000) {
  const lengths = stories.map((s) => s.text.length).sort((a, b) => a - b)
  let limit = budget
  for (const [i, n] of lengths.entries()) {
    limit = Math.floor(budget / (lengths.length - i))
    if (n >= limit) break
    budget -= n
  }
  return stories.map(({ title, source, date, text }, i) => ({
    index: i + 1,
    title,
    source,
    date: date ? new Date(date).toISOString().slice(0, 10) : "",
    excerpted: text.length > limit,
    body: sampleText(text, limit),
  }))
}

export function cleanTopic(raw: string) {
  return raw
    .replace(/(?:https?|rsshub):\/\/\S+|[\w.+-]+@[\w.-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90)
}

export function articleKey(s: Story) {
  return s.title.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, "")
}

export function rankLocally(
  stories: Story[],
  items: DeviceItem[],
  rules: SpotlightRule[],
  now: number,
) {
  const patterns = compileSpotlightRules(rules)
  const history = new Map<string, number>()
  const stars = new Set<string>()
  for (const item of items) {
    if (item.star) stars.add(item.id)
    if (item.read || item.star)
      history.set(item.feedId, (history.get(item.feedId) ?? 0) + (item.star ? 5 : 1))
  }
  const seen = new Set<string>()
  const links = new Set<string>()
  return stories
    .map((story) => {
      const { title, text, id, date, feedId, url } = story
      const match = patterns.findIndex(({ regex }) => {
        regex.lastIndex = 0
        return regex.test(`${title}\n${text}`)
      })
      const key = articleKey(story)
      const duplicate = (key.length >= 6 && seen.has(key)) || (!!url && links.has(url))
      seen.add(key)
      links.add(url)
      const days = Math.max(0, (now - date) / 86400000)
      const priority = match < 0 ? 0 : patterns.length - match
      const saved = stars.has(id)
      const affinity = Math.min(10, Math.log2(1 + (history.get(feedId) ?? 0)) * 2)
      const score = priority * 9 + 20 / (1 + days / 4) + affinity + (saved ? 12 : 0)
      return { story, score, duplicate, priority, saved }
    })
    .sort((a, b) => Number(a.duplicate) - Number(b.duplicate) || b.score - a.score)
}

export function applyRanking(rows: ReturnType<typeof rankLocally>, response: string) {
  const candidates = rows.filter((r) => !r.duplicate).slice(0, 40)
  const order: unknown = JSON.parse(
    response.slice(response.indexOf("["), response.lastIndexOf("]") + 1),
  )
  if (
    !Array.isArray(order) ||
    !order.length ||
    order.some((n) => !Number.isInteger(n) || !candidates[n])
  )
    throw new Error("Invalid ranking")
  const unique = [...new Set<number>(order)]
  const boost = new Map(
    unique.map((index, pos) => [index, (24 * (unique.length - pos)) / unique.length]),
  )
  return rows
    .map((r, i) => ({ ...r, score: r.score + (boost.get(i) ?? 0) }))
    .sort((a, b) => Number(a.duplicate) - Number(b.duplicate) || b.score - a.score)
    .map((r) => r.story.id)
}

// Preserve private entries in place and never reinsert entries removed by a filter.
export function mergeRanking(visible: string[], order: string[]) {
  const current = new Set(visible)
  const ids = [...new Set(order.filter((id) => current.has(id)))]
  const ranked = new Set(ids)
  let i = 0
  return visible.map((id) => (ranked.has(id) ? ids[i++]! : id))
}

export function topicsFromResponse(response: string) {
  const rows: unknown = JSON.parse(
    response.slice(response.indexOf("["), response.lastIndexOf("]") + 1),
  )
  if (!Array.isArray(rows)) throw new Error("Invalid topics")
  const topics = new Map<string, string>()
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || typeof row[1] !== "string") continue
    const key = row[0].trim()
    if (!/^[\p{L}\p{N} +#-]{2,36}$/u.test(key) || !row[1].trim()) continue
    topics.set(key, cleanTopic(row[1]))
    if (topics.size === 3) break
  }
  if (!topics.size) throw new Error("Empty topics")
  return [...topics.entries()]
}

export function feedAddress(raw: string) {
  try {
    const url = new URL(raw)
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !url.hostname.includes(".") ||
      /(?:\.local|\.internal|\.localhost|\.\d+)\.?$/i.test(url.hostname) ||
      /token|secret|password|key=|auth=/i.test(url.search)
    )
      return
    url.hash = ""
    return url.href
  } catch {
    return
  }
}
