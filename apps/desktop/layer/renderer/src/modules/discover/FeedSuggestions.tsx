import { Button } from "@follow/components/ui/button/index.js"
import { getFeedById } from "@follow/store/feed/getter"
import { useSubscriptionStore } from "@follow/store/subscription/store"
import type { DiscoveryItem } from "@follow-app/client-sdk"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { getActionLanguage } from "~/atoms/settings/general"
import { getSpotlightSettings } from "~/atoms/settings/spotlight"
import { useCurrentModal } from "~/components/ui/modal/stacked/hooks"
import { followClient } from "~/lib/api-client"
import { generate } from "~/lib/device-generation"
import { useRss, useRssCommands } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { currentTimeline } from "~/lib/device-timeline"
import { cleanTopic, feedAddress, rankLocally, topicsFromResponse } from "~/lib/timeline-insights"
import { storiesFor } from "~/lib/timeline-source"

import { DiscoverFeedCard } from "./DiscoverFeedCard"

type Suggestion = {
  item: DiscoveryItem
  keyword: string
  title: string
  url: string
  first: string
}

async function interests(signal: AbortSignal) {
  const { items, feeds } = useRss.getState()
  const current = storiesFor(currentTimeline(), 40)
  const focus = rankLocally(current, items, getSpotlightSettings().spotlights, Date.now())
  const titles = (field: "star" | "read") =>
    items
      .filter((item) => item[field])
      .slice(0, 20)
      .map((item) => cleanTopic(item.title))
  const profile = {
    subscriptions: feeds.slice(0, 500).map((f) => cleanTopic([f.title, f.topic].join(" "))),
    favorites: titles("star"),
    read: titles("read"),
    relevant: focus
      .filter((row) => !row.duplicate)
      .slice(0, 10)
      .map((row) => cleanTopic(row.story.title)),
  }
  return topicsFromResponse(
    await generate(
      `Identify three different interests not adequately covered by existing subscriptions. Suggest concise, searchable public topic keywords for a feed directory. No URLs, private information or account names. Explain each gap in one sentence in ${getActionLanguage()}. Output ONLY JSON pairs [[keyword,reason],...].`,
      JSON.stringify(profile),
      true,
      signal,
      "suggestions",
    ),
  )
}

async function verified(topics: string[][], signal: AbortSignal) {
  const subscriptions = useSubscriptionStore.getState().data
  const seen = new Set(
    Object.keys(subscriptions).map((id) => feedAddress(getFeedById(id)?.url ?? "")),
  )
  const local = useRss.getState().feeds
  const results = await Promise.allSettled(
    topics.map(async ([keyword]) => {
      if (!keyword) return
      const { data } = await followClient.api.discover.discover({ keyword, target: "feeds" })
      let tries = 0
      for (const item of data) {
        signal.throwIfAborted()
        const { feed } = item
        if (!feed || item.docs || subscriptions[feed.id]) continue
        const url = feedAddress(feed.url)
        if (!url || seen.has(url)) continue
        seen.add(url)
        if (local.some((f) => f.siteHost === new URL(url).hostname && f.title === feed.title))
          continue
        const { preview } = await deviceRequest({ type: "probe", url, publicOnly: true })
        if (preview) return { item, keyword, title: preview.title, url, first: preview.first }
        if (++tries >= 3) break
      }
    }),
  )
  signal.throwIfAborted()
  const cards: Suggestion[] = []
  for (const result of results) {
    if (result.status === "fulfilled" && result.value) cards.push(result.value)
  }
  return { cards, failed: results.some((s) => s.status === "rejected") }
}

export function FeedSuggestions() {
  const { t } = useTranslation()
  const { dismiss } = useCurrentModal()
  const { run, busy } = useRssCommands()
  const [topics, setTopics] = useState<string[][]>([])
  const [results, setResults] = useState<Suggestion[]>([])
  const [info, setInfo] = useState("")
  const [pending, setPending] = useState(false)
  const controllerRef = useRef<AbortController | null>(null)
  useEffect(() => () => controllerRef.current?.abort(), [])
  async function search() {
    if (pending) return
    const task = new AbortController()
    controllerRef.current = task
    setPending(true)
    setInfo("")
    setResults([])
    try {
      if (!topics.length) {
        const next = await interests(task.signal)
        task.signal.throwIfAborted()
        setTopics(next)
      } else {
        const { cards, failed } = await verified(topics, task.signal)
        setResults(cards)
        if (failed) setInfo(t("timeline_ai.offline"))
        else if (!cards.length) setInfo(t("timeline_ai.none"))
      }
    } catch {
      if (!task.signal.aborted)
        setInfo(t(topics.length ? "timeline_ai.offline" : "timeline_ai.model"))
    } finally {
      if (!task.signal.aborted) setPending(false)
    }
  }
  return (
    <div className="w-[38rem] max-w-[82vw] space-y-4">
      <p className="text-sm text-text-secondary">
        {t(topics.length ? "timeline_ai.review" : "timeline_ai.notice")}
      </p>
      <div className="max-h-[54vh] space-y-3 overflow-y-auto">
        {topics.map(([keyword, reason]) => (
          <div key={keyword} className="text-sm">
            <strong className="mr-2 text-accent">{keyword}</strong>
            {reason}
          </div>
        ))}
        {results.map(({ keyword, item, url, title, first }) => (
          <div key={url} className="space-y-1">
            <div className="truncate text-sm text-text-secondary" title={first}>
              {keyword} · {t("timeline_ai.verified")} · {first}
            </div>
            <DiscoverFeedCard
              item={item}
              localAction={
                <Button
                  data-testid="suggest-add"
                  disabled={busy || pending}
                  onClick={async () => {
                    const saved = await run({ type: "add", url, title })
                    if (saved?.id) dismiss?.()
                  }}
                >
                  {t("device_rss.direct")}
                </Button>
              }
            />
          </div>
        ))}
      </div>
      {info && (
        <p role="status" className="text-sm text-text-secondary">
          {info}
        </p>
      )}
      <div className="flex justify-end">
        <Button
          data-testid="suggest-search"
          isLoading={pending}
          disabled={pending || busy}
          onClick={search}
        >
          {t(topics.length ? "timeline_ai.search" : "timeline_ai.generate")}
        </Button>
      </div>
    </div>
  )
}
