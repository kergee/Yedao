import { create } from "zustand"

import { followClient } from "~/lib/api-client"

type Choice = { title: string; url: string }
const opt = "byok:rediscover"
export const useCandidates = create<{
  enabled: boolean
  results: Record<string, Choice[]>
  pending: Record<string, boolean>
  errors: Record<string, boolean>
}>(() => ({ enabled: localStorage.getItem(opt) === "yes", results: {}, pending: {}, errors: {} }))
export function setAutoDiscovery(enabled: boolean) {
  localStorage.setItem(opt, enabled ? "yes" : "no")
  useCandidates.setState({ enabled })
}
export async function discoverAgain(id: string, keyword: string, automatic = false) {
  const day = 86400000
  const key = `${opt}:${id}`
  const state = useCandidates.getState()
  if (state.pending[id] || !keyword.trim()) return
  if (
    automatic &&
    (!state.enabled ||
      /[:@/?#=]/.test(keyword) ||
      Date.now() - Number(localStorage.getItem(key)) < day)
  )
    return
  localStorage.setItem(key, String(Date.now()))
  useCandidates.setState((s) => ({
    pending: { ...s.pending, [id]: true },
    errors: { ...s.errors, [id]: false },
  }))
  try {
    const { data } = await followClient.api.discover.discover({
      keyword: keyword.trim(),
      target: "feeds",
    })
    const choices: Choice[] = []
    for (const { feed } of data) {
      if (!feed || !URL.canParse(feed.url)) continue
      const u = new URL(feed.url)
      if (
        !["https:", "http:"].includes(u.protocol) ||
        u.password ||
        u.username ||
        choices.some((c) => c.url === feed.url)
      )
        continue
      choices.push({ title: feed.title || u.hostname, url: feed.url })
    }
    useCandidates.setState((s) => ({ results: { ...s.results, [id]: choices } }))
  } catch {
    useCandidates.setState((s) => ({ errors: { ...s.errors, [id]: true } }))
  } finally {
    useCandidates.setState((s) => ({ pending: { ...s.pending, [id]: false } }))
  }
}
