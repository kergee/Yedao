import { Button } from "@follow/components/ui/button/index.js"
import type { FolderAssignment, FolderHint } from "@follow/shared/device-rss"
import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { useCurrentModal, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useRouteParamsSelector } from "~/hooks/biz/useRouteParams"
import { useDesktopByok } from "~/lib/desktop-byok"
import { generate } from "~/lib/device-generation"
import { deviceRequest } from "~/lib/device-rule-settings"
import { useRss, useRssCommands } from "~/lib/device-rss"
import type { TopicCache } from "~/lib/smart-folders"
import {
  currentFolder,
  OrganizationError,
  organizeFeeds,
  prepareOrganization,
} from "~/lib/smart-folders"

export function OrganizeButton() {
  const { t } = useTranslation()
  const { present } = useModalStack()
  return (
    <button
      type="button"
      data-testid="organize-feeds"
      className="ml-auto flex items-center gap-1 rounded-md px-1 text-xs font-normal text-accent hover:bg-fill-tertiary"
      onClick={() => present({ title: t("smart.organize"), content: () => <OrganizeDialog /> })}
    >
      <i className="i-mgc-magic-1-cute-re size-3.5" />
      {t("smart.action")}
    </button>
  )
}

function OrganizeDialog() {
  const { dismiss } = useCurrentModal()
  const { t, i18n } = useTranslation()
  const { enabled, model } = useDesktopByok()
  const [snapshot] = useState(() => useRss.getState())
  const { feeds, items } = snapshot
  const [plan, setPlan] = useState<FolderAssignment[]>()
  const [review, setReview] = useState(new Set<string>())
  const [keepManual, setKeepManual] = useState(false)
  const [generated, setGenerated] = useState(false)
  const siteInfo = useRef<Record<string, FolderHint> | undefined>(undefined)
  const [step, setStep] = useState(0)
  const [error, setError] = useState("")
  const abortRef = useRef<AbortController | null>(null)
  const { run, busy } = useRssCommands()
  const route = useRouteParamsSelector((s) => s.feedId)
  useEffect(() => () => abortRef.current?.abort(), [])
  const input = useMemo(
    () => prepareOrganization(feeds, items, keepManual),
    [feeds, items, keepManual],
  )
  const { total } = input
  const saved = useRef<{ scope: string; topics: TopicCache }>({ scope: "", topics: new Map() })
  const names = new Map(feeds.map((f) => [f.id, f.title]))
  const [choices, setChoices] = useState<string[]>([])
  function preview(rows: FolderAssignment[], uncertain = new Set<string>()) {
    const available = [
      ...rows.map((a) => a.folder),
      ...feeds.map((f) => f.category ?? ""),
      ...(snapshot.folders ?? []),
    ]
    setChoices(Array.from(new Set([...available.filter(Boolean), ""])))
    setError("")
    setReview(uncertain)
    setPlan(rows)
  }
  const folders = choices.filter((name) => plan?.some((a) => a.folder === name))
  async function start() {
    if (abortRef.current || !total) return
    const controller = new AbortController()
    abortRef.current = controller
    setError("")
    const scope = () => {
      const { active, url, model, enabled } = useDesktopByok.getState()
      return JSON.stringify([active, url, model, enabled, i18n.language, keepManual])
    }
    const initial = scope()
    if (initial !== saved.current.scope) saved.current = { scope: initial, topics: new Map() }
    let attempt = 0
    try {
      if (input.withoutTitles.size && !siteInfo.current) {
        setStep(-1)
        const ticket = crypto.randomUUID()
        const cancel = () => void deviceRequest({ type: "cancelFolderHints", ticket })
        controller.signal.addEventListener("abort", cancel, { once: true })
        try {
          const response = await deviceRequest({
            type: "folderHints",
            ticket,
            ids: [...input.withoutTitles],
          })
          if (controller.signal.aborted) return
          siteInfo.current = response.folderHints ?? {}
        } finally {
          controller.signal.removeEventListener("abort", cancel)
        }
      }
      const result = await organizeFeeds(
        input,
        i18n.language,
        async (prompt, data) => {
          if (scope() !== initial) throw new OrganizationError("changed")
          const text = await generate(prompt, data, false, controller.signal, "organize")
          if (scope() !== initial) throw new OrganizationError("changed")
          return text
        },
        (n) => {
          attempt = n
          setStep(n)
        },
        saved.current.topics,
        siteInfo.current,
      )
      if (!controller.signal.aborted) {
        setGenerated(true)
        preview(result.plan, result.review)
      }
    } catch (e) {
      if (controller.signal.aborted) return
      const code = e instanceof Error ? e.cause : undefined
      let reason = t("smart.requestError")
      if (e instanceof OrganizationError) reason = t(`smart.failure.${e.reason}` as const)
      else if (code === "changed") reason = t("smart.failure.changed")
      else if (code === "timeout") reason = t("smart.timeout")
      else if (code === "empty") reason = t("smart.noReply")
      else if (typeof code === "string" && /^HTTP \d{3}$/.test(code)) reason = code
      setError(t("smart.error", { step: attempt, total, reason }))
    } finally {
      setStep(0)
      abortRef.current = null
    }
  }
  async function apply() {
    if (!plan || busy) return
    if (
      await run({
        type: "organize",
        pruneFolders: generated ? snapshot.folders : undefined,
        assignments: folders.flatMap((name) => plan.filter((a) => a.folder === name)),
      })
    ) {
      if (route?.startsWith("rss-group-")) navigateEntry({ feedId: null })
      dismiss?.()
    }
  }
  return (
    <div className="w-[32rem] max-w-[80vw] space-y-4 text-sm">
      {plan ? (
        <div data-testid="smart-preview" className="max-h-[58vh] space-y-4 overflow-y-auto">
          {generated && <p className="text-xs text-text-secondary">{t("smart.prune")}</p>}
          {review.size > 0 && (
            <p className="text-sm text-accent" data-testid="smart-review">
              {t("smart.reviewHint", { size: review.size })}
            </p>
          )}
          {folders.map((folder) => (
            <section key={folder}>
              <h4 className="mb-1 font-semibold">
                {folder || t("smart.pending")} · {plan.filter((a) => a.folder === folder).length}
              </h4>
              {plan
                .filter((a) => a.folder === folder)
                .map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-3 border-b border-fill-tertiary py-2"
                  >
                    <div className="min-w-0">
                      <div className="break-words">
                        {names.get(a.id)}
                        {generated && input.withoutTitles.has(a.id) && (
                          <span className="ml-2 text-xs text-text-secondary">
                            {t("smart.metadata")}
                          </span>
                        )}
                        {review.has(a.id) && (
                          <span className="ml-2 text-xs text-accent">{t("smart.review")}</span>
                        )}
                        {a.manual && (
                          <span className="ml-2 text-xs text-accent">{t("smart.manual")}</span>
                        )}
                      </div>
                      <p className="text-xs text-text-secondary">{a.topic}</p>
                    </div>
                    <select
                      aria-label={names.get(a.id)}
                      value={a.folder}
                      onChange={(e) => {
                        if (review.has(a.id)) {
                          const next = new Set(review)
                          next.delete(a.id)
                          setReview(next)
                        }
                        setPlan(
                          plan.map((v) =>
                            v.id === a.id
                              ? { ...v, folder: e.target.value, manual: !!e.target.value }
                              : v,
                          ),
                        )
                      }}
                      className="max-w-40 rounded-md border border-fill-secondary bg-background p-1 text-xs"
                    >
                      {choices.map((name) => (
                        <option key={name} value={name}>
                          {name || t("smart.pending")}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-2 leading-relaxed text-text-secondary">
          <p>
            {!enabled || !model
              ? t("smart.setup")
              : !total
                ? t("smart.none")
                : t("smart.hint", {
                    model,
                    total,
                    size: feeds.length,
                    included: input.included.length,
                  })}
          </p>
          {enabled && model && input.withoutTitles.size > 0 && (
            <p className="mt-2 text-xs text-text-secondary" data-testid="smart-metadata">
              {t("smart.siteHint", { size: input.withoutTitles.size })}
            </p>
          )}
          {enabled && model && feeds.some((f) => f.manualFolder && f.category) && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                data-testid="smart-keep"
                checked={keepManual}
                disabled={!!step}
                onChange={(e) => {
                  setKeepManual(e.target.checked)
                  setError("")
                  saved.current.topics.clear()
                  siteInfo.current = undefined
                }}
              />
              {t("smart.keep")}
            </label>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        {!plan && feeds.some((f) => f.category) && (
          <button
            type="button"
            className="mr-auto text-accent disabled:opacity-50"
            data-testid="smart-current"
            disabled={!!step}
            onClick={() => preview(feeds.map(currentFolder))}
          >
            {t("smart.current")}
          </button>
        )}
        <button
          type="button"
          className="text-text-secondary"
          onClick={() => {
            abortRef.current?.abort()
            dismiss?.()
          }}
        >
          {t("smart.cancel")}
        </button>
        {plan ? (
          <Button data-testid="smart-apply" disabled={busy} onClick={apply}>
            {t("smart.apply")}
          </Button>
        ) : (
          <Button
            data-testid="smart-start"
            disabled={!!step || !enabled || !model || !total}
            onClick={start}
          >
            {step === -1
              ? t("smart.readingSites")
              : step
                ? t("smart.progress", { step, total })
                : error
                  ? t("smart.retry")
                  : t("smart.start")}
          </Button>
        )}
      </div>
    </div>
  )
}
