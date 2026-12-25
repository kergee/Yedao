import { Button } from "@follow/components/ui/button/index.js"
import type { FolderAssignment } from "@follow/shared/device-rss"
import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { useCurrentModal, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { useRouteParamsSelector } from "~/hooks/biz/useRouteParams"
import { useDesktopByok } from "~/lib/desktop-byok"
import { generate } from "~/lib/device-generation"
import { useRss, useRssCommands } from "~/lib/device-rss"
import { batchSize, keepManualFolders, organizeFeeds } from "~/lib/smart-folders"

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
  const [step, setStep] = useState(0)
  const [error, setError] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const { run, busy } = useRssCommands()
  const route = useRouteParamsSelector((s) => s.feedId)
  useEffect(() => () => abortRef.current?.abort(), [])
  const total = Math.ceil(feeds.length / batchSize) + 1
  const names = new Map(feeds.map((f) => [f.id, f.title]))
  const [choices, setChoices] = useState<string[]>([])
  function preview(rows: FolderAssignment[]) {
    const adjusted = keepManualFolders(feeds, rows)
    setChoices(Array.from(new Set([...adjusted.map((a) => a.folder).filter(Boolean), ""])))
    setError(false)
    setPlan(adjusted)
  }
  const folders = choices.filter((name) => plan?.some((a) => a.folder === name))
  async function start() {
    if (abortRef.current) return
    const controller = new AbortController()
    abortRef.current = controller
    setError(false)
    const initial = useDesktopByok.getState()
    try {
      preview(
        await organizeFeeds(
          feeds,
          items,
          i18n.language,
          (prompt, input) => {
            const current = useDesktopByok.getState()
            if (
              current.active !== initial.active ||
              current.url !== initial.url ||
              current.model !== initial.model
            )
              throw new Error("changed")
            return generate(prompt, input, false, controller.signal)
          },
          setStep,
        ),
      )
    } catch {
      setError(true)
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
                      <div className="truncate">
                        {names.get(a.id)}
                        {a.manual && (
                          <span className="ml-2 text-xs text-accent">{t("smart.manual")}</span>
                        )}
                      </div>
                      <p className="text-xs text-text-secondary">{a.topic}</p>
                    </div>
                    <select
                      aria-label={names.get(a.id)}
                      value={a.folder}
                      onChange={(e) =>
                        setPlan(
                          plan.map((v) =>
                            v.id === a.id
                              ? { ...v, folder: e.target.value, manual: !!e.target.value }
                              : v,
                          ),
                        )
                      }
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
        <p className="leading-relaxed text-text-secondary">
          {enabled && model
            ? t("smart.hint", { model, total, size: feeds.length })
            : t("smart.setup")}
        </p>
      )}
      {error && (
        <p role="alert" className="text-red">
          {t("smart.error")}
        </p>
      )}
      <div className="flex items-center justify-end gap-3">
        {!plan && feeds.some((f) => f.category) && (
          <button
            type="button"
            className="mr-auto text-accent disabled:opacity-50"
            data-testid="smart-current"
            disabled={!!step}
            onClick={() =>
              preview(
                feeds.map((f) => ({ id: f.id, folder: f.category ?? "", topic: f.topic ?? "" })),
              )
            }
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
          <Button data-testid="smart-start" disabled={!!step || !enabled || !model} onClick={start}>
            {step ? t("smart.progress", { step, total }) : t("smart.start")}
          </Button>
        )}
      </div>
    </div>
  )
}
