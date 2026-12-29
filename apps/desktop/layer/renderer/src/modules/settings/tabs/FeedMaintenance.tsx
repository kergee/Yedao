import type { DeviceFeed, DeviceResult, FollowLevel } from "@follow/shared/device-rss"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useRssCommands } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { discoverAgain, useCandidates } from "~/lib/feed-discovery"

const codes = [
  "timeout",
  "format",
  "redirect",
  "network",
  "size",
  "dns",
  "tls",
  "duplicate",
  "busy",
  "empty",
] as const
export function Failure({ reason }: { reason?: string | null }) {
  const { t } = useTranslation()
  const code = codes.find((v) => v === reason)
  if (reason === "wechatBlocked") return t("wechat.blocked")
  if (reason === "hub") return t("device_rss.hub")
  return code
    ? t(`feed_care.${code}`)
    : reason?.startsWith("HTTP ")
      ? reason
      : t("device_rss.failed")
}

export function FeedMaintenance({ feed }: { feed: DeviceFeed }) {
  const { t } = useTranslation()
  const loggedIn = useIsLoggedIn()
  const [keyword, setKeyword] = useState(feed.title)
  const [url, setUrl] = useState("")
  const [result, setResult] = useState<DeviceResult>()
  const [loading, setLoading] = useState(false)
  const { run, busy } = useRssCommands()
  const choices = useCandidates((s) => s.results[feed.id])
  const pending = useCandidates((s) => s.pending[feed.id])
  const error = useCandidates((s) => s.errors[feed.id])
  const preview = result?.preview
  const change = (value: string) => {
    setUrl(value)
    setResult(undefined)
  }
  const check = async () => {
    setLoading(true)
    try {
      setResult(await deviceRequest({ type: "probe", url: url.trim() }))
    } finally {
      setLoading(false)
    }
  }
  const replace = async () => {
    if (!preview || !window.confirm(t("feed_care.ask", { name: feed.title, url: url.trim() })))
      return
    const saved = await run({ type: "replace", id: feed.id, url: url.trim() })
    if (saved?.id) toast.success(t("feed_care.updated"))
  }
  const field = "min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
  return (
    <fieldset
      disabled={loading || busy}
      className="min-w-0 space-y-2 border-t border-border pt-3 text-xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          {t("follow_level.title")}
          <select
            className="rounded-md border border-border bg-background px-2 py-1 text-sm"
            data-testid="follow-level"
            value={feed.followLevel ?? "normal"}
            onChange={(event) =>
              void run({
                type: "setFollowLevel",
                id: feed.id,
                level: event.target.value as FollowLevel,
              })
            }
          >
            <option value="priority">{t("follow_level.priority")}</option>
            <option value="normal">{t("follow_level.normal")}</option>
            <option value="occasional">{t("follow_level.occasional")}</option>
          </select>
        </label>
        {feed.followLevel === "priority" && (
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              data-testid="priority-alerts"
              checked={!!feed.priorityAlerts}
              onChange={(event) =>
                void run({ type: "priorityAlerts", id: feed.id, enabled: event.target.checked })
              }
            />
            {t("follow_level.alerts")}
          </label>
        )}
      </div>
      <p className="text-text-secondary">
        {t(`follow_level.${feed.followLevel ?? "normal"}_hint`)}
        {!!feed.priorityAlerts && <> {t("follow_level.alerts_on")}</>}
      </p>
      {feed.home.startsWith("https://") && <ArchiveSettings feed={feed} />}
      {loggedIn ? (
        <div className="flex items-center gap-2">
          <input
            className={field}
            aria-label={t("feed_care.discoverTitle")}
            placeholder={t("feed_care.discoverTitle")}
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
          <button
            type="button"
            className="text-accent disabled:opacity-50"
            disabled={pending || !keyword.trim()}
            onClick={() => void discoverAgain(feed.id, keyword)}
          >
            {pending ? "…" : t("feed_care.lookup")}
          </button>
        </div>
      ) : (
        <p className="text-text-secondary">{t("feed_care.login")}</p>
      )}
      {loggedIn &&
        !pending &&
        (error ? (
          <p>{t("feed_care.lookupError")}</p>
        ) : (
          choices &&
          (choices.length ? (
            <div className="max-h-40 space-y-1 overflow-auto">
              {choices.map((c) => (
                <button
                  key={c.url}
                  type="button"
                  onClick={() => change(c.url)}
                  className="block w-full rounded-md bg-fill-quaternary p-2 text-left hover:bg-fill-secondary"
                >
                  <span className="block truncate font-medium">{c.title}</span>
                  <span className="block break-all text-text-secondary">{c.url}</span>
                </button>
              ))}
            </div>
          ) : (
            <p>{t("feed_care.noResults")}</p>
          ))
        ))}
      <div className="flex items-center gap-2">
        <input
          className={field}
          data-testid="replacement-url"
          placeholder={t("feed_care.replacement")}
          aria-label={t("feed_care.replacement")}
          value={url}
          onChange={(e) => change(e.target.value)}
        />
        <button
          type="button"
          data-testid="probe-feed"
          disabled={!url.trim()}
          className="text-accent disabled:opacity-50"
          onClick={() => void check()}
        >
          {loading ? "…" : t("feed_care.test")}
        </button>
      </div>
      {result?.error && (
        <p className="text-orange">
          <Failure reason={result.reason ?? result.error} />
        </p>
      )}
      {preview && (
        <div className="space-y-1 rounded-lg bg-fill-quaternary p-2">
          <p className="break-all">
            {preview.title} · {t("feed_care.found", { count: preview.count })} ·{" "}
            {preview.latest
              ? new Date(preview.latest).toLocaleDateString()
              : t("feed_care.unknown")}
          </p>
          <p className="truncate text-text-secondary">{preview.first}</p>
          <button
            type="button"
            data-testid="apply-feed"
            className="rounded-md bg-accent px-3 py-1.5 text-white"
            onClick={() => void replace()}
          >
            {t("feed_care.apply")}
          </button>
        </div>
      )}
    </fieldset>
  )
}

export function ArchiveSettings({ feed }: { feed: DeviceFeed }) {
  const { t } = useTranslation()
  const { run, busy } = useRssCommands()
  const [path, setPath] = useState(
    feed.home === "https://byvoid.com" ? "/zhs/blog/archive/" : "/archive/",
  )
  const [preview, setPreview] = useState<DeviceResult>()
  const [checking, setChecking] = useState(false)
  const test = async () => {
    setChecking(true)
    try {
      setPreview(await deviceRequest({ type: "archivePreview", id: feed.id, path: path.trim() }))
    } finally {
      setChecking(false)
    }
  }
  const save = async (value: string | null) => {
    const saved = await run({ type: "archive", id: feed.id, path: value })
    if (saved) {
      setPreview(undefined)
      toast.success(t(value ? "feed_care.archiveEnabled" : "feed_care.archiveOff"))
    }
  }
  const disabled = busy || checking
  return (
    <div className="space-y-2 rounded-lg bg-fill-quaternary p-3" data-testid="archive-settings">
      <div className="flex items-center justify-between gap-3">
        <span className="font-medium">{t("feed_care.archive")}</span>
        {feed.archivePath && (
          <button
            type="button"
            data-testid="archive-off"
            disabled={busy}
            className="text-accent"
            onClick={() => void save(null)}
          >
            {t("feed_care.disable")}
          </button>
        )}
      </div>
      {feed.archivePath ? (
        <div className="space-y-1 text-text-secondary">
          <p className="break-all">
            {feed.home}
            {feed.archivePath}
          </p>
          {feed.archiveChecked ? (
            <p>
              {t("feed_care.scanned", {
                time: new Date(feed.archiveChecked).toLocaleString(),
                n: feed.archiveAdded ?? 0,
              })}
            </p>
          ) : (
            <p>{t("feed_care.waiting")}</p>
          )}
          {feed.archiveReason && (
            <p className="text-orange">
              <Failure reason={feed.archiveReason} />
            </p>
          )}
        </div>
      ) : (
        <>
          <p className="text-text-secondary">{t("feed_care.archiveHint")}</p>
          <div className="flex items-center gap-2">
            <input
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
              value={path}
              aria-label={t("feed_care.archiveUrl")}
              placeholder={t("feed_care.archiveUrl")}
              data-testid="archive-url"
              disabled={disabled}
              onChange={(e) => {
                setPath(e.target.value)
                setPreview(undefined)
              }}
            />
            <button
              type="button"
              data-testid="archive-test"
              disabled={disabled || !path.trim()}
              className="text-accent disabled:opacity-50"
              onClick={() => void test()}
            >
              {checking ? "…" : t("feed_care.test")}
            </button>
          </div>
          {preview?.error && (
            <p className="text-orange">
              {preview.reason === "empty" || preview.reason === "format" ? (
                t("feed_care.noArchive")
              ) : (
                <Failure reason={preview.reason} />
              )}
            </p>
          )}
          {preview?.preview && (
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 truncate">
                {t("feed_care.found", { count: preview.preview.count })} · {preview.preview.first}
              </p>
              <button
                type="button"
                data-testid="archive-on"
                disabled={disabled}
                className="rounded-md bg-accent px-3 py-1.5 text-white"
                onClick={() => void save(path.trim())}
              >
                {t("feed_care.enableArchive")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
