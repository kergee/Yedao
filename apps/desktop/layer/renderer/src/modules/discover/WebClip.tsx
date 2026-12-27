import { Button } from "@follow/components/ui/button/index.js"
import { Input } from "@follow/components/ui/input/index.js"
import { IN_ELECTRON } from "@follow/shared/constants"
import type { ClipPaste, DeviceResult, WebClip } from "@follow/shared/device-rss"
import { CLIP_TITLE_LIMIT } from "@follow/shared/device-rss"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"

import { HTML } from "~/components/ui/markdown/HTML"
import { useModalStack } from "~/components/ui/modal/stacked/hooks"
import { reload } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { exportHtml } from "~/lib/html-export"
import { ReadingStyleOption } from "~/modules/entry-content/components/HtmlExportOptions"

function webAddress(input: string) {
  const s = input.trim()
  if (/^https?:\/\//i.test(s)) return s
  if (/^[^\s/:]+\.[^\s/:]+(?:\/\S*)?$/u.test(s)) return "https://" + s
  return ""
}

export function WebClipButton({ value }: { value: string }) {
  const { present } = useModalStack()
  const { t } = useTranslation()
  const url = webAddress(value)
  if (!IN_ELECTRON || (!url && value.trim())) return null
  return (
    <Button
      type="button"
      variant="outline"
      data-testid="web-clip"
      onClick={() =>
        present({
          title: t("clip.title"),
          modalClassName: "w-full max-w-2xl",
          content: () => <ClipDialog initial={url} />,
        })
      }
    >
      <i className="i-mgc-bookmark-cute-re mr-1.5 size-4" />
      {t("clip.title")}
    </Button>
  )
}

function ClipDialog({ initial }: { initial: string }) {
  const { t } = useTranslation()
  const [input, setInput] = useState(initial)
  const [target, setTarget] = useState(initial)
  const [attempt, retry] = useState(0)
  const [result, setResult] = useState<DeviceResult>()
  const [pasteOpen, setPasteOpen] = useState(false)
  const [paste, setPaste] = useState<ClipPaste>()
  const preview = (selection?: ClipPaste) => {
    const url = webAddress(input)
    setPasteOpen(false)
    setPaste(selection)
    setTarget(url)
    setResult(url ? undefined : { reason: "invalid" })
    retry((n) => n + 1)
  }
  const [saving, setSaving] = useState<"star" | "html">()
  useEffect(() => {
    if (!target) return
    let active = true
    let pending = true
    const ticket = crypto.randomUUID()
    void deviceRequest({ type: "clipWeb", url: target, paste, ticket }).then((res) => {
      pending = false
      if (active) setResult(res)
    })
    return () => {
      active = false
      if (pending) void deviceRequest({ type: "cancelClip", ticket })
    }
  }, [target, attempt, paste])
  const loading = !!target && !result
  const clip = result?.clip
  const message = () => {
    switch (result?.reason) {
      case "invalid":
        return t("clip.invalid")
      case "feed":
        return t("clip.feed")
      case "format":
        return t("clip.format")
      case "timeout":
        return t("feed_care.timeout")
      case "xArticle":
        return t("clip.xArticle")
      case "empty":
        return t("clip.empty")
      case "size":
        return t("clip.size")
      default:
        return t("clip.network")
    }
  }
  return (
    <div className="space-y-4" data-testid="clip-dialog">
      <form
        className="flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (loading || saving) return
          preview()
        }}
      >
        <Input
          className="min-w-0 flex-1"
          aria-label={t("clip.url")}
          data-testid="clip-url"
          placeholder="https://…"
          value={input}
          disabled={!!saving}
          onChange={(e) => {
            setInput(e.currentTarget.value)
            setPasteOpen(false)
            setPaste(undefined)
            setTarget("")
            setResult(undefined)
          }}
        />
        <Button
          buttonClassName="shrink-0 whitespace-nowrap"
          type="submit"
          variant="outline"
          disabled={!!saving || !input.trim() || loading}
          isLoading={loading}
        >
          {t("discover.preview")}
        </Button>
        <Button
          type="button"
          variant="outline"
          buttonClassName="shrink-0 whitespace-nowrap"
          data-testid="clip-paste-toggle"
          disabled={!!saving || !webAddress(input)}
          aria-expanded={pasteOpen}
          onClick={() => setPasteOpen(!pasteOpen)}
        >
          {t("clip.paste")}
        </Button>
      </form>
      {pasteOpen ? (
        <textarea
          autoFocus
          data-testid="clip-paste"
          className="w-full resize-none rounded-xl border border-fill-secondary bg-transparent p-3 text-sm"
          aria-label={t("clip.paste")}
          placeholder={t("clip.pasteHint")}
          rows={3}
          value=""
          onChange={() => {}}
          onPaste={(event) => {
            event.preventDefault()
            const text = event.clipboardData.getData("text/plain")
            const html = event.clipboardData.getData("text/html")
            preview({ text, html: html.length <= 4_000_000 ? html : "" })
          }}
        />
      ) : loading ? (
        <p role="status" className="text-sm text-text-secondary">
          {t("clip.reading")}
        </p>
      ) : clip ? (
        <ClipResult
          key={clip.id + attempt}
          clip={clip}
          initial={result}
          saving={saving}
          setSaving={setSaving}
        />
      ) : (
        <p role={result ? "alert" : undefined} className="text-sm text-text-secondary">
          {result ? message() : t("clip.hint")}
        </p>
      )}
    </div>
  )
}

function ClipResult({
  clip,
  initial,
  saving,
  setSaving,
}: {
  clip: WebClip
  initial: DeviceResult
  saving?: "star" | "html"
  setSaving: (s?: "star" | "html") => void
}) {
  const { t } = useTranslation()
  const [keepStyle, setKeepStyle] = useState(true)
  const [saved, setSaved] = useState<DeviceResult>()
  const missing = saved?.stats?.failed || 0
  const [title, setTitle] = useState(initial.clipTitle ?? "")
  const [savedTitle, setSavedTitle] = useState(initial.clipTitle ?? "")
  const [savedId, setSavedId] = useState(initial.alreadySaved ? initial.id : undefined)
  const done = !!savedId
  const changed = title.trim() !== savedTitle
  const [renamed, setRenamed] = useState(false)
  const save = async () => {
    setSaving("star")
    try {
      const clipTitle = title.trim()
      const renameOnly = savedId && !missing
      const res = await deviceRequest(
        renameOnly
          ? { type: "renameClip", id: savedId, title: clipTitle }
          : { type: "saveClip", article: clip, clipTitle: changed ? clipTitle : undefined },
      )
      setSaved(res)
      if (res.id) {
        setSavedId(res.id)
        setSavedTitle(clipTitle)
        setRenamed(!!renameOnly)
        await reload()
      }
    } finally {
      setSaving()
    }
  }
  return (
    <>
      {clip.isXPost && (
        <p role="note" className="text-sm text-text-secondary" data-testid="clip-post-notice">
          {t("clip.xPost")}
        </p>
      )}
      <div
        className="max-h-[40vh] overflow-y-auto rounded-xl border border-fill-secondary p-4"
        data-testid="clip-preview"
      >
        <h2 className="select-text break-words text-xl font-semibold">{clip.title}</h2>
        <p className="mb-4 mt-2 select-text break-words text-xs text-text-secondary">
          {[
            clip.source,
            clip.author,
            clip.rendered ? t("clip.rendered") : "",
            clip.published ? new Date(clip.published).toLocaleDateString() : "",
            clip.imageCount ? t("clip.photos", { count: clip.imageCount }) : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <HTML
          as="div"
          className="prose max-w-none select-text break-words text-sm leading-relaxed dark:prose-invert"
          noMedia
          baseUrl={clip.url}
        >
          {clip.content}
        </HTML>
      </div>
      <label className="flex items-center gap-3 text-sm">
        <span className="shrink-0">{t("clip.label")}</span>
        <Input
          data-testid="clip-title"
          className="min-w-0 flex-1"
          maxLength={CLIP_TITLE_LIMIT}
          placeholder={clip.title}
          value={title}
          disabled={!!saving}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
      </label>
      <p role="status" className="text-sm text-text-secondary" data-testid="clip-status">
        {saving === "star"
          ? done && !missing
            ? t("clip.rename")
            : t("clip.saving")
          : saved?.error
            ? t("clip.failed")
            : renamed && !changed
              ? t("clip.renamed")
              : done && changed
                ? t("clip.reset")
                : missing
                  ? t("clip.missing", { count: missing })
                  : saved?.reason === "hidden"
                    ? t("clip.hidden")
                    : saved?.id && !saved.alreadySaved
                      ? t("clip.saved")
                      : done
                        ? t("clip.already")
                        : t("clip.hint")}
      </p>
      <ReadingStyleOption checked={keepStyle} onChange={setKeepStyle} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          data-testid="clip-html"
          variant="outline"
          disabled={!!saving}
          isLoading={saving === "html"}
          onClick={async () => {
            setSaving("html")
            try {
              await exportHtml({ ...clip, title: title.trim() || clip.title }, false, keepStyle)
            } finally {
              setSaving()
            }
          }}
        >
          {t("html.save")}
        </Button>
        <Button
          data-testid="clip-star"
          disabled={!!saving || (done && !missing && !changed)}
          isLoading={saving === "star"}
          onClick={() => void save()}
        >
          <i
            className={
              done ? "i-mgc-star-cute-fi mr-1.5 size-4" : "i-mgc-star-cute-re mr-1.5 size-4"
            }
          />
          {missing
            ? t("clip.retry")
            : done && changed
              ? t("device_menu.save")
              : done
                ? t("clip.done")
                : t("clip.star")}
        </Button>
      </div>
    </>
  )
}
