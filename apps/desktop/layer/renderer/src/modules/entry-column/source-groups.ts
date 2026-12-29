type TimelineEntry = {
  feedId?: string | null
  inboxHandle?: string | null
  publishedAt?: number | Date | string | null
}

export type SourceHeading = {
  key: string
  feedId?: string
  inboxId?: string
  latest: number
  expandable: boolean
  expanded: boolean
  priority: boolean
}

export type SourceRows = {
  headings: Map<number, SourceHeading>
  toggle: (id: string) => void
}

// Use only IDs already admitted by the timeline (privacy, hidden and unread filters).
// Keep the flattened order identical for rendering, next/previous and keyboard navigation.
export function groupBySource(
  ids: readonly string[],
  entries: Record<string, TimelineEntry | null | undefined>,
  expanded: ReadonlySet<string>,
  priority?: ReadonlySet<string>,
) {
  const groups = new Map<
    string,
    { feedId?: string; inboxId?: string; rows: { id: string; time: number }[] }
  >()
  for (const id of new Set(ids)) {
    const entry = entries[id]
    if (!entry) continue
    const feedId = entry.feedId || undefined
    const inboxId = entry.inboxHandle || undefined
    const key = inboxId ? `inbox:${inboxId}` : feedId ? `feed:${feedId}` : `entry:${id}`
    let group = groups.get(key)
    if (!group) {
      group = { feedId, inboxId, rows: [] }
      groups.set(key, group)
    }
    const time = new Date(entry.publishedAt ?? 0).getTime()
    group.rows.push({ id, time: Number.isFinite(time) ? time : 0 })
  }

  for (const { rows } of groups.values()) rows.sort((a, b) => b.time - a.time)
  const isPriority = (g: { feedId?: string; inboxId?: string }) =>
    !g.inboxId && !!g.feedId && !!priority?.has(g.feedId)
  const ordered = [...groups].sort(
    ([, a], [, b]) =>
      Number(isPriority(b)) - Number(isPriority(a)) || b.rows[0]!.time - a.rows[0]!.time,
  )
  const headings = new Map<number, SourceHeading>()
  const entriesIds: string[] = []
  for (const [key, { feedId, inboxId, rows }] of ordered) {
    const open = expanded.has(key)
    headings.set(entriesIds.length, {
      key,
      feedId,
      inboxId,
      latest: rows[0]!.time,
      priority: isPriority({ feedId, inboxId }),
      expandable: rows.length > 2,
      expanded: open,
    })
    for (const row of open ? rows : rows.slice(0, 2)) entriesIds.push(row.id)
  }
  return { headings, entriesIds }
}
