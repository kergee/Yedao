import { entryActions } from "@follow/store/entry/store"
import { useCallback, useMemo, useState } from "react"

import { groupBySource } from "../source-groups"

export function useSourceRows(
  ids: string[],
  scope: string | undefined,
  priority: ReadonlySet<string>,
) {
  const [expansion, setExpansion] = useState<{ scope?: string; keys: Set<string> }>(() => ({
    scope,
    keys: new Set(),
  }))
  if (expansion.scope !== scope) setExpansion({ scope, keys: new Set() })
  const toggle = useCallback((key: string) => {
    setExpansion((previous) => {
      const keys = new Set(previous.keys)
      if (keys.has(key)) keys.delete(key)
      else keys.add(key)
      return { ...previous, keys }
    })
  }, [])
  return useMemo(() => {
    if (!scope) return
    const { entriesIds, headings } = groupBySource(
      ids,
      entryActions.getFlattenMapEntries(),
      expansion.keys,
      priority,
    )
    return { entriesIds, sources: { headings, toggle } }
  }, [ids, scope, expansion.keys, toggle, priority])
}
