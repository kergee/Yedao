import type { DeviceFeed, DeviceItem, FolderAssignment } from "@follow/shared/device-rss"

export function groupFeeds(feeds: DeviceFeed[], folders: string[] = []) {
  const groups = new Map<string, DeviceFeed[]>()
  for (const feed of feeds) {
    const name = feed.category ?? ""
    const members = groups.get(name)
    if (members) members.push(feed)
    else groups.set(name, [feed])
  }
  for (const name of folders) if (!groups.has(name)) groups.set(name, [])
  const pending = groups.get("")
  if (pending) {
    groups.delete("")
    groups.set("", pending)
  }
  return groups
}

export const folderId = (name: string) =>
  `rss-group-${Array.from(name, (c) => c.codePointAt(0)!.toString(16)).join("-")}`

export function folderName(feeds: DeviceFeed[], id?: string) {
  if (!id?.startsWith("rss-group-")) return
  return Array.from(groupFeeds(feeds).keys()).find((name) => folderId(name) === id)
}

export function expandIds(feeds: DeviceFeed[], ids?: string[]) {
  if (!ids) return new Set(feeds.map((f) => f.id))
  const wanted = new Set(ids)
  for (const feed of feeds) if (wanted.has(folderId(feed.category ?? ""))) wanted.add(feed.id)
  return wanted
}

const clean = (s: string) =>
  s
    .replace(/(?:https?|rsshub):\/\/\S+|[\w.+-]+@[\w.-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90)

// The snapshot is newest first. Keep recent headlines and sample across the rest of the archive.
export function sampleFeeds(feeds: DeviceFeed[], items: DeviceItem[]) {
  const byFeed = new Map<string, Set<string>>()
  for (const item of items) {
    const title = clean(item.title)
    if (!title) continue
    const list = byFeed.get(item.feedId) ?? new Set<string>()
    list.add(title)
    byFeed.set(item.feedId, list)
  }
  return feeds.map(({ title, id }, index) => {
    const all = Array.from(byFeed.get(id) ?? [])
    const titles =
      all.length <= 12
        ? all
        : [
            ...all.slice(0, 5),
            ...Array.from(
              { length: 7 },
              (_, i) => all[5 + Math.round(((all.length - 6) * i) / 6)]!,
            ),
          ]
    return [index, clean(title), titles] as const
  })
}

function rows(text: string): unknown[] {
  const data: unknown = JSON.parse(
    text
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, ""),
  )
  if (!Array.isArray(data)) throw new Error("array")
  return data
}

const valid = (value: unknown, n: number): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= n && !/\p{Cc}/u.test(value)

export function keepManualFolders(feeds: DeviceFeed[], plan: FolderAssignment[]) {
  const pinned = new Map(
    feeds.filter((f) => f.manualFolder && f.category).map((f) => [f.id, f.category!]),
  )
  return plan.map((a) => (pinned.has(a.id) ? { ...a, folder: pinned.get(a.id)!, manual: true } : a))
}

export const batchSize = 24
export async function organizeFeeds(
  feeds: DeviceFeed[],
  items: DeviceItem[],
  language: string,
  ask: (prompt: string, input: string) => Promise<string>,
  progress: (step: number) => void,
) {
  const samples = sampleFeeds(feeds, items)
  const topics = new Map<number, string>()
  let step = 0
  for (let offset = 0; offset < samples.length; offset += batchSize) {
    const batch = samples.slice(offset, offset + batchSize)
    progress(++step)
    const answer = await ask(
      `Profile each RSS source from [index, source name, sampled headlines]. Identify its recurring subjects in a short phrase (under 80 characters) in ${
        language
      }. Weigh multiple posts over the name or a single recent headline. Use ? for insufficient evidence. Return only a JSON array [[index, phrase], ...] covering every supplied index once.`,
      JSON.stringify(batch),
    )
    const pending = new Set(batch.map((b) => b[0]))
    for (const row of rows(answer)) {
      if (!Array.isArray(row) || !pending.delete(row[0]) || !valid(row[1], 200))
        throw new Error("topic")
      topics.set(row[0], row[1].trim())
    }
    if (pending.size) throw new Error("missing")
  }
  const known = samples.filter(([i]) => topics.get(i) !== "?")
  const result: FolderAssignment[] = []
  if (known.length) {
    progress(++step)
    const answer = await ask(
      `Review the WHOLE set of RSS profiles [index, topic]. Design a small set of distinct, concise topical folders in ${
        language
      } reflecting these subjects. Aim for 5 to 10 folders for 60 feeds, fewer for small collections. Avoid grouping by platform/author. Put each index in exactly one best folder. Return only JSON [[folder name, [indices]], ...], ordered by relevance. Names under 32 characters.`,
      JSON.stringify(known.map(([i]) => [i, topics.get(i)])),
    )
    const pending = new Set(known.map(([i]) => i))
    for (const row of rows(answer)) {
      if (!Array.isArray(row) || !valid(row[0], 48) || !Array.isArray(row[1]) || !row[1].length)
        throw new Error("group")
      for (const i of row[1]) {
        if (!pending.delete(i)) throw new Error("index")
        result.push({ id: feeds[i]!.id, folder: row[0].trim(), topic: topics.get(i)! })
      }
    }
    if (pending.size) throw new Error("incomplete")
  }
  for (const [i, topic] of topics)
    if (topic === "?") result.push({ id: feeds[i]!.id, folder: "", topic: "" })
  if (!known.length) throw new Error("empty")
  return result
}
