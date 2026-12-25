import { Button } from "@follow/components/ui/button/index.js"
import { LoadingCircle } from "@follow/components/ui/loading/index.jsx"
import type { AlertSettings, DeviceRequest } from "@follow/shared/device-rss"
import { useActionRules, usePrefetchActions } from "@follow/store/action/hooks"
import { useMutation, useQuery } from "@tanstack/react-query"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Link } from "react-router"
import { toast } from "sonner"

import { useCurrentModal, useDialog } from "~/components/ui/modal/stacked/hooks"
import { deviceRequest } from "~/lib/device-rule-settings"
import { buildConditionSummary, getRuleDisplayName } from "~/modules/action/rule-summary"

import { SettingSwitch } from "../control"

type Request = Extract<DeviceRequest, { type: "alerts" }>

async function request(input: Request) {
  const { alerts, error } = await deviceRequest(input)
  if (!alerts) throw new Error(error)
  return alerts
}

export function LocalNotifications() {
  const { t } = useTranslation("settings")
  const { dismiss } = useCurrentModal()
  const { ask } = useDialog()
  const rulesQuery = usePrefetchActions()
  const rules = useActionRules()
  const active = rules
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => !rule.result.disabled && rule.result.newEntryNotification)
  const { data, refetch, isError } = useQuery({
    queryKey: ["local-alerts"],
    networkMode: "always",
    queryFn: () => request({ type: "alerts", operation: "read" }),
    retry: false,
    gcTime: 0,
  })
  useEffect(() => {
    const reload = () => void refetch()
    const ipc = window.electron!.ipcRenderer
    const updated = ipc.on("rss-updated", reload)
    const changed = ipc.on("local-alert-changed", reload)
    return () => {
      updated()
      changed()
    }
  }, [refetch])
  const { mutate, isPending } = useMutation({
    mutationFn: request,
    networkMode: "always",
    onSuccess: ({ history }, input) => {
      if (input.operation === "test") {
        if (history[0]?.status === "failed" || history[0]?.status === "unsupported")
          toast.error(t("notifications.local.failed"))
        else toast(t("notifications.local.submitted"))
      }
      void refetch()
    },
    onError: () => toast.error(t("notifications.local.error")),
  })
  if (!data)
    return isError ? (
      <button className="my-6 text-accent" onClick={() => void refetch()}>
        {t("notifications.local.error")} · {t("retry", { ns: "common" })}
      </button>
    ) : (
      <div className="center h-36">
        <LoadingCircle size="large" />
      </div>
    )

  const { settings, history, supported } = data
  const save = (patch: Partial<AlertSettings>) =>
    mutate({ type: "alerts", operation: "save", settings: { ...settings, ...patch } })
  const time = (key: "start" | "end", label: string) => (
    <label className="flex items-center gap-2 text-sm text-text-secondary">
      {label}
      <input
        type="time"
        aria-label={label}
        key={settings[key]}
        defaultValue={settings[key]}
        className="rounded-lg border border-border bg-background px-2 py-1 text-sm text-text"
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const input = e.currentTarget
          if (input.value === settings[key]) return
          if (!input.value || input.value === settings[key === "start" ? "end" : "start"]) {
            input.value = settings[key]
            toast.error(t("notifications.local.invalid"))
            return
          }
          const value = input.value
          input.value = settings[key]
          save({ [key]: value })
        }}
      />
    </label>
  )
  return (
    <section className="mt-4 space-y-7" data-testid="local-notifications">
      <div className="space-y-3">
        <SettingSwitch
          label={t("notifications.local.enabled")}
          checked={settings.enabled}
          onCheckedChange={(enabled) => save({ enabled })}
          disabled={isPending}
        />
        <p className="text-sm leading-relaxed text-text-secondary">
          {t("notifications.local.info")}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background p-4">
          <div className="flex min-w-48 flex-1 items-center gap-3">
            <i className="i-mgc-notification-cute-re size-5 shrink-0 text-accent" />
            <div>
              <div className="text-sm font-medium">{t("notifications.local.desktop")}</div>
              <div className="mt-1 text-xs text-text-secondary">
                {supported
                  ? t("notifications.local.testHint")
                  : t("notifications.local.unsupported")}
              </div>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={!supported || isPending}
            onClick={() => mutate({ type: "alerts", operation: "test" })}
          >
            <i className="i-mgc-finger-press-cute-re mr-1.5 size-4" />
            {t("notifications.test")}
          </Button>
        </div>
      </div>
      <div>
        <SettingSwitch
          label={t("notifications.local.quietHours")}
          checked={settings.quiet}
          onCheckedChange={(quiet) => save({ quiet })}
          disabled={isPending}
        />
        {settings.quiet && (
          <div className="mb-2 flex flex-wrap gap-4">
            {time("start", t("notifications.local.start"))}
            {time("end", t("notifications.local.end"))}
          </div>
        )}
        <p className="text-sm text-text-secondary">{t("notifications.local.quietHint")}</p>
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">
            {t("notifications.local.rules")} · {active.length}
          </h3>
          <Link to="/action" onClick={() => dismiss()} className="text-sm text-accent">
            {t("notifications.local.manage")} ›
          </Link>
        </div>
        {rulesQuery.isPending ? (
          <LoadingCircle size="small" />
        ) : rulesQuery.isError ? (
          <button className="text-sm text-accent" onClick={() => void rulesQuery.refetch()}>
            {t("actions.load_failed")} · {t("retry", { ns: "common" })}
          </button>
        ) : active.length ? (
          <div className="divide-y divide-fill-secondary rounded-xl border border-border">
            {active.map(({ rule, index }) => (
              <Link
                key={index}
                to="/action"
                state={{ notificationRule: index }}
                onClick={() => dismiss()}
                data-testid="alert-rule"
                className="flex items-center gap-3 px-4 py-3 hover:bg-fill-secondary/30"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {getRuleDisplayName(rule, index, t)}
                  </div>
                  <div className="mt-1 truncate text-xs text-text-secondary">
                    {buildConditionSummary(rule, t)}
                  </div>
                </div>
                <i className="i-mgc-right-cute-re size-4 shrink-0 text-text-tertiary" />
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-text-secondary">{t("notifications.local.noRules")}</p>
        )}
      </div>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">{t("notifications.local.history")}</h3>
          {!!history.length && (
            <button
              type="button"
              className="text-xs text-accent"
              disabled={isPending}
              onClick={() =>
                ask({
                  title: t("notifications.local.clear"),
                  message: t("notifications.local.confirm"),
                  variant: "danger",
                  onConfirm: () => mutate({ type: "alerts", operation: "clear" }),
                })
              }
            >
              {t("notifications.local.clear")}
            </button>
          )}
        </div>
        <p className="text-xs text-text-secondary">{t("notifications.local.historyHint")}</p>
        {!history.length ? (
          <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-text-secondary">
            {t("notifications.local.empty")}
          </div>
        ) : (
          <div className="max-h-80 divide-y divide-fill-secondary overflow-y-auto rounded-xl border border-border">
            {history.map((row) => (
              <div key={row.id} data-testid="alert-record" className="space-y-1 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                  <span>
                    {row.count
                      ? t("notifications.local.articles", { total: row.count })
                      : t("notifications.test")}
                  </span>
                  <time>{new Date(row.time).toLocaleString()}</time>
                  <span
                    className={
                      row.status === "failed" || row.status === "unsupported"
                        ? "ml-auto text-red"
                        : "ml-auto"
                    }
                  >
                    {t(`notifications.local.${row.status}`)}
                  </span>
                </div>
                <div className="whitespace-pre-line break-words text-sm">{row.body}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
