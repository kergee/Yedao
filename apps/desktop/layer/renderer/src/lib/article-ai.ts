import { isDeviceId } from "@follow/shared/device-rss"
import type { SupportedActionLanguage } from "@follow/shared/language"
import { isOnboardingEntry } from "@follow/store/constants/onboarding"
import { useEntry } from "@follow/store/entry/hooks"
import type { EntryModel } from "@follow/store/entry/types"
import { getSummary } from "@follow/store/summary/getters"
import { usePrefetchSummary as useCloudSummary } from "@follow/store/summary/hooks"
import {
  useEntryTranslation as useCloudTranslation,
  usePrefetchEntryTranslation as useCloudPrefetch,
} from "@follow/store/translation/hooks"
import { useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import { toast } from "sonner"
import { create } from "zustand"

import { useCloudAI, useDesktopByok, useDeviceOptions } from "./desktop-byok"
import { generate } from "./device-generation"
import { localArticleKind } from "./local-article-kind"
import { queryClient } from "./query-client"

function textOf(html: string) {
  const template = document.createElement("template")
  template.innerHTML = html
  template.content.querySelectorAll("script,style,noscript,iframe").forEach((el) => el.remove())
  template.content.querySelectorAll("br,p,li,h1,h2,h3,h4,div").forEach((el) => el.after("\n"))
  return template.content.textContent?.trim() || ""
}

type Translation = NonNullable<ReturnType<typeof useCloudTranslation>>
const translations = create<Record<string, Translation & { sourceBody?: string | null }>>(
  () => ({}),
)
const identity = (id: string, lang: string) => {
  const { active, url, model } = useDesktopByok.getState()
  return JSON.stringify([id, lang, active, url, model])
}
export function useEntryTranslation(input: Parameters<typeof useCloudTranslation>[0]) {
  const cloud = useCloudAI() && !isDeviceId(input.entryId)
  const original = useCloudTranslation({ ...input, enabled: cloud && input.enabled })
  const device = useDesktopByok()
  const cached = translations((s) => s[identity(input.entryId, input.language)])
  const body = useEntry(input.entryId, (s) => s.content)
  if (cloud) return original
  if (cached?.sourceBody && body && cached.sourceBody !== body) return
  return device.enabled && input.enabled ? cached : undefined
}

export function usePrefetchEntryTranslation(input: Parameters<typeof useCloudPrefetch>[0]) {
  const cloud = useCloudAI()
  return useCloudPrefetch({
    ...input,
    entryIds: cloud ? input.entryIds?.filter((id) => !isDeviceId(id)) : [],
    enabled: cloud && input.enabled,
  })
}

// Exports can use an already generated summary but must never start a paid request.
export function getIntegrationSummary(entry: EntryModel, language: SupportedActionLanguage) {
  if (!useDesktopByok.getState().enabled) return getSummary(entry.id, language)
  const key = identity(entry.id, language)
  const read = (target: "content" | "readabilityContent") =>
    queryClient.getQueryData<string>([
      "device-summary",
      key,
      target,
      entry.title,
      entry[target] || entry.content,
    ])
  return {
    summary: read("content") ?? "",
    readabilitySummary: entry.readabilityContent ? (read("readabilityContent") ?? null) : null,
  }
}

function deviceSummaryQuery(
  entryId: string,
  actionLanguage: string,
  target: string,
  title: string | null | undefined,
  article: string | null | undefined,
) {
  return {
    queryKey: ["device-summary", identity(entryId, actionLanguage), target, title, article],
    networkMode: "always" as const,
    retry: false as const,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retryOnMount: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const text = textOf(article || "")
      const chunks = text.match(/[\s\S]{1,30000}/gu) ?? [""]
      const parts: string[] = []
      for (const chunk of chunks) {
        parts.push(
          await generate(
            `Summarize the main facts concisely in ${
              actionLanguage
            }. Only return the summary. No headings or links.`,
            `${title || ""}\n${chunk}`,
            true,
            signal,
            "summary",
          ),
        )
      }
      return parts.join("\n\n")
    },
  }
}

export function usePrefetchSummary(input: Parameters<typeof useCloudSummary>[0]) {
  const cloud = useCloudAI() && !isDeviceId(input.entryId)
  const device = useDesktopByok()
  const original = useCloudSummary({ ...input, enabled: cloud && input.enabled })
  const { entryId, target, actionLanguage } = input
  const article = useEntry(entryId, (s) => s[target] || s.content)
  const title = useEntry(entryId, (s) => s.title)
  const local = useQuery({
    ...deviceSummaryQuery(entryId, actionLanguage, target, title, article),
    enabled:
      device.enabled &&
      !!article &&
      !!input.enabled &&
      localArticleKind(entryId, article, title) !== "link",
  })
  return cloud ? original : local
}

export async function translateArticle(
  html: string,
  markdown: boolean,
  language: string,
  signal: AbortSignal,
) {
  const template = document.createElement("template")
  const nodes: Text[] = []
  if (!markdown) {
    template.innerHTML = html
    const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (
        n.textContent?.trim() &&
        !n.parentElement?.closest("script,style,noscript,pre,code,svg,math,iframe")
      )
        nodes.push(n as Text)
    }
  }
  const originals = markdown ? html.split(/\n{2,}/) : nodes.map((n) => n.data)
  const segments = originals.flatMap((s, i) =>
    (s.trim().match(/[\s\S]{1,2400}/gu) ?? []).map((text) => ({ i, text })),
  )
  const results = originals.map(() => "")
  while (segments.length) {
    let size = 0
    const batch: typeof segments = []
    while (segments.length && batch.length < 60 && size + segments[0]!.text.length <= 4500) {
      const item = segments.shift()!
      size += item.text.length
      batch.push(item)
    }
    const answer = await generate(
      `Translate each string into ${
        language
      }. Preserve order and array length, including repeated strings. Reply only with a JSON array of plain strings. No markup, commentary or code fences.`,
      JSON.stringify(batch.map((b) => b.text)),
      true,
      signal,
      "translation",
    )
    const parsed: unknown = JSON.parse(answer.replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, ""))
    if (
      !Array.isArray(parsed) ||
      parsed.length !== batch.length ||
      parsed.some((v) => typeof v !== "string" || !v.trim())
    )
      throw new Error("Invalid translation")
    batch.forEach((b, j) => {
      results[b.i] += parsed[j]
    })
  }
  function render(bilingual: boolean) {
    const texts = originals.map((s, i) => {
      const value = results[i]
      if (!value || value === s.trim()) return s
      const safe = markdown ? value.replace(/[\\\x60*_{}[\]()<>#+!|~]/g, "\\$&") : value
      return bilingual ? s + (markdown ? "\n\n" : " ") + safe : s.replace(s.trim(), () => safe)
    })
    if (markdown) return texts.join("\n\n")
    nodes.forEach((node, i) => {
      node.data = texts[i]!
    })
    return template.innerHTML
  }
  return { bilingual: render(true), single: render(false) }
}

function deviceTranslationQuery(
  key: string,
  entryId: string,
  language: string,
  target: string,
  title: string | null | undefined,
  body: string | null | undefined,
) {
  return {
    queryKey: ["device-translation", key, target, title, body],
    networkMode: "always" as const,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false as const,
    retryOnMount: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const translatedTitle = title
        ? await generate(
            `Translate this title into ${language}. Return only the title in plain text.`,
            title,
            true,
            signal,
            "translation",
          )
        : null
      const translated = await translateArticle(
        body || "",
        isOnboardingEntry(entryId),
        language,
        signal,
      )
      return { translatedTitle, translated }
    },
  }
}

export function useDeviceTranslation(
  entryId: string,
  language: string,
  enabled: boolean,
  target: "content" | "readabilityContent",
) {
  const device = useDesktopByok()
  const body = useEntry(entryId, (s) => s[target])
  const title = useEntry(entryId, (s) => s.title)
  const key = identity(entryId, language)
  const mode = useDeviceOptions((s) => s.mode)
  const response = useQuery({
    ...deviceTranslationQuery(key, entryId, language, target, title, body),
    enabled:
      device.enabled && enabled && !!body && localArticleKind(entryId, body, title) !== "link",
  })
  useEffect(() => {
    if (!response.data || !device.enabled || !enabled) return
    const { translated, translatedTitle } = response.data
    translations.setState({
      [key]: {
        sourceBody: target === "content" && isDeviceId(entryId) ? body : undefined,
        title: translatedTitle,
        description: null,
        content: null,
        readabilityContent: null,
        [target]: mode === "bilingual" ? translated.bilingual : translated.single,
      },
    })
  }, [body, device.enabled, enabled, entryId, key, mode, response.data, target])
  useEffect(() => {
    if (response.error && enabled && device.enabled)
      toast.error(response.error.message, { id: `byok-translation-${entryId}` })
  }, [response.error, enabled, device.enabled, entryId])
  return response
}

export async function prepareDeviceAI(
  item: { id: string; title: string; summary?: number; translation?: number },
  body: string,
  language: string,
  valid: () => boolean,
) {
  if (localArticleKind(item.id, body, item.title) === "link") return
  if (item.summary && valid())
    await queryClient.fetchQuery(deviceSummaryQuery(item.id, language, "content", item.title, body))
  if (item.translation && valid())
    await queryClient.fetchQuery(
      deviceTranslationQuery(
        identity(item.id, language),
        item.id,
        language,
        "content",
        item.title,
        body,
      ),
    )
}
