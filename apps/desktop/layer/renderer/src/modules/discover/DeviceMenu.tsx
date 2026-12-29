import { Button } from "@follow/components/ui/button/index.js"
import type { DeviceFeed, DeviceItem } from "@follow/shared/device-rss"
import { CLIP_TITLE_LIMIT } from "@follow/shared/device-rss"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  MENU_ITEM_SEPARATOR as divider,
  MenuItemText,
  useShowContextMenu,
} from "~/atoms/context-menu"
import { useCurrentModal, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { getRouteParams } from "~/hooks/biz/useRouteParams"
import { copyToClipboardWithFeedback } from "~/lib/clipboard"
import { useRss, useRssCommands } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"
import { discoverAgain } from "~/lib/feed-discovery"
import { folderId, groupFeeds } from "~/lib/smart-folders"
import { ArchiveSettings, Failure, FeedMaintenance } from "~/modules/settings/tabs/FeedMaintenance"

const item = (label: string, click: () => void, disabled = false) =>
  new MenuItemText({ label, click, disabled })

function NameForm({
  initial,
  save,
  folder = false,
  originalTitle,
}: {
  initial: string
  save: (name: string) => Promise<boolean>
  folder?: boolean
  originalTitle?: string
}) {
  const clip = originalTitle !== undefined
  const { dismiss } = useCurrentModal()
  const { t } = useTranslation()
  const [name, setName] = useState(initial)
  const [busy, setBusy] = useState(false)
  return (
    <form
      className={clip ? "space-y-3" : "flex gap-3"}
      onSubmit={async (e) => {
        e.preventDefault()
        if ((!clip && !name.trim()) || busy) return
        if (folder && name.trim() === t("smart.pending"))
          return toast.error(t("device_rss.invalid"))
        setBusy(true)
        try {
          if (await save(name.trim())) dismiss?.()
        } finally {
          setBusy(false)
        }
      }}
    >
      {clip && (
        <p className="max-h-24 select-text overflow-y-auto break-words text-sm text-text-secondary">
          {t("clip.original", { title: originalTitle })}
        </p>
      )}
      <input
        autoFocus
        data-testid={clip ? "rename-clip-title" : undefined}
        aria-label={clip ? t("clip.label") : t("device_menu.name")}
        placeholder={originalTitle}
        className={`min-w-0 flex-1 rounded-lg border border-border bg-background px-3 ${clip ? "h-9 w-full" : ""}`}
        value={name}
        maxLength={clip ? CLIP_TITLE_LIMIT : folder ? 48 : 200}
        onChange={(e) => setName(e.target.value)}
      />
      {clip && <p className="text-xs text-text-secondary">{t("clip.reset")}</p>}
      <Button
        data-testid={clip ? "save-clip-title" : undefined}
        type="submit"
        disabled={busy || (!clip && !name.trim()) || initial === name.trim()}
      >
        {t("device_menu.save")}
      </Button>
    </form>
  )
}

function FeedDetails({ id, edit }: { id: string; edit: boolean }) {
  const { t } = useTranslation()
  const feed = useRss((s) => s.feeds.find((f) => f.id === id))
  const { run } = useRssCommands()
  if (!feed) return <p>{t("feed_care.updated")}</p>
  const date = (n?: number | null) => (n ? new Date(n).toLocaleString() : t("feed_care.unknown"))
  return (
    <div className="max-h-[70vh] space-y-3 overflow-y-auto text-sm">
      {edit && (
        <NameForm
          initial={feed.title}
          save={async (title) => !!(await run({ type: "renameFeed", id, title }))}
        />
      )}
      <p className="break-all">
        {feed.home} · {feed.paused && t("feed_care.paused")}{" "}
        {feed.failed ? (
          <Failure reason={feed.reason} />
        ) : feed.lastCount === 0 || (!feed.savedCount && !!feed.checked) ? (
          t("feed_care.empty")
        ) : feed.checked ? (
          t("device_menu.ok")
        ) : (
          t("feed_care.waiting")
        )}
      </p>
      <p>
        {t("device_menu.stats", {
          n: feed.savedCount,
          check: date(feed.checked),
          latest: date(feed.latest),
        })}
      </p>
      <FeedMaintenance feed={feed} />
    </div>
  )
}

export function useDeviceMenu() {
  const { t } = useTranslation()
  const { present } = useModalStack()
  const show = useShowContextMenu()
  const { run } = useRssCommands()
  const logged = useIsLoggedIn()
  const read = (feeds: DeviceFeed[]) => {
    const sources = new Set(feeds.map((f) => f.id))
    const ids = useRss
      .getState()
      .items.filter((i) => sources.has(i.feedId) && !i.read)
      .map((i) => i.id)
    if (ids.length) void run({ type: "read", ids, value: true })
  }
  const create = () =>
    present({
      title: t("device_menu.new"),
      content: () => (
        <NameForm
          folder
          initial=""
          save={async (name) => !!(await run({ type: "folder", action: "create", name }))}
        />
      ),
    })
  function folderMenu(e: React.MouseEvent, name: string, members: DeviceFeed[]) {
    e.preventDefault()
    e.stopPropagation()
    const update = async (next?: string) => {
      const ok = await run({ type: "folder", action: next ? "rename" : "delete", name, next })
      if (ok && getRouteParams().feedId === folderId(name))
        navigateEntry({ feedId: next ? folderId(next) : null })
      return !!ok
    }
    void show(
      [
        item(t("device_menu.allRead"), () => read(members), !members.length),
        item(
          t("device_menu.refreshGroup"),
          () => void run({ type: "refresh", folder: name }),
          !members.some((f) => !f.paused),
        ),
        divider,
        name
          ? item(t("device_menu.rename"), () =>
              present({
                title: t("device_menu.rename"),
                content: () => <NameForm folder initial={name} save={update} />,
              }),
            )
          : null,
        item(t("device_menu.new"), create),
        name
          ? item(t("device_menu.delete"), () => {
              if (window.confirm(t("device_menu.confirm", { name }))) void update()
            })
          : null,
      ],
      e,
    )
  }
  function actions(f: DeviceFeed, compact = false) {
    const { feeds, folders } = useRss.getState()
    const groups = groupFeeds(feeds, folders)
    if (!groups.has("")) groups.set("", [])
    const current = f.category ?? ""
    const details = (edit = false) =>
      present({ title: f.title, content: () => <FeedDetails id={f.id} edit={edit} /> })
    const address = async (copy: boolean) => {
      const { address } = await deviceRequest({ type: "feedAddress", id: f.id })
      if (!address) return toast.error(t("device_rss.failed"))
      if (copy) return copyToClipboardWithFeedback(address)
      if (/^https?:\/\//i.test(address)) window.open(address, "_blank")
    }
    const site = f.siteHost && /^[\w.-]+$/.test(f.siteHost) ? `https://${f.siteHost}` : f.home
    const editActions = [
      item(t("device_menu.edit"), () => details(true)),
      new MenuItemText({
        label: t("follow_level.title"),
        submenu: [
          ...(["priority", "normal", "occasional"] as const).map(
            (level) =>
              new MenuItemText({
                label: t(`follow_level.${level}`),
                checked: level === (f.followLevel ?? "normal"),
                click: async () => {
                  if (level === (f.followLevel ?? "normal")) return
                  if (await run({ type: "setFollowLevel", id: f.id, level }))
                    toast.success(`${f.title} · ${t(`follow_level.${level}`)}`, {
                      description: t(`follow_level.${level}_hint`),
                    })
                },
              }),
          ),
          divider,
          new MenuItemText({
            label: t("follow_level.alerts"),
            checked: !!f.priorityAlerts,
            disabled: f.followLevel !== "priority",
            click: async () => {
              if (await run({ type: "priorityAlerts", id: f.id, enabled: !f.priorityAlerts }))
                toast.success(
                  t(f.priorityAlerts ? "follow_level.alerts_off" : "follow_level.alerts_on"),
                )
            },
          }),
        ],
      }),
      new MenuItemText({
        label: t("device_menu.move"),
        submenu: Array.from(groups.keys(), (folder) =>
          item(
            folder || t("smart.pending"),
            async () => {
              if (
                (await run({ type: "moveFeed", id: f.id, folder })) &&
                getRouteParams().feedId === folderId(current) &&
                groups.get(current)?.length === 1
              )
                navigateEntry({ feedId: folderId(folder) })
            },
            folder === current,
          ),
        ),
      }),
      item(
        t(f.paused ? "feed_care.resume" : "feed_care.pause"),
        () => void run({ type: "pause", id: f.id, paused: !f.paused }),
      ),
    ]
    if (compact) return editActions
    return [
      item(t("device_menu.read"), () => read([f])),
      item(t("device_menu.refresh"), () => void run({ type: "refresh", id: f.id }), !!f.paused),
      divider,
      ...editActions,
      divider,
      item(t("device_menu.check"), () => details()),
      item(t("device_menu.find"), () => {
        details()
        if (logged) void discoverAgain(f.id, f.title)
      }),
      f.home.startsWith("https://")
        ? item(t("feed_care.archive"), () =>
            present({ title: f.title, content: () => <LiveArchive id={f.id} /> }),
          )
        : null,
      divider,
      item(t("device_menu.open"), () => void address(false), !/^https?:\/\//.test(f.home)),
      item(t("device_menu.site"), () => window.open(site, "_blank"), !/^https?:\/\//.test(site)),
      item(t("device_menu.copy"), () => void address(true)),
      divider,
      item(t("device_rss.remove"), async () => {
        if (!window.confirm(t("device_rss.confirm", { name: f.title }))) return
        if (
          (await run({ type: "remove", id: f.id })) &&
          [f.id, folderId(current)].includes(getRouteParams().feedId ?? "")
        )
          navigateEntry({ feedId: null })
      }),
    ]
  }
  return {
    actions,
    renameClip: (clip: DeviceItem) =>
      present({
        title: t("clip.rename"),
        modalClassName: "w-full max-w-md",
        content: () => (
          <NameForm
            initial={clip.clipTitle ?? ""}
            originalTitle={clip.title ?? ""}
            save={async (title) => !!(await run({ type: "renameClip", id: clip.id, title }))}
          />
        ),
      }),
    folderMenu,
    feedMenu: (e: React.MouseEvent, f: DeviceFeed) => {
      e.preventDefault()
      e.stopPropagation()
      void show(actions(f), e)
    },
    newMenu: (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      void show([item(t("device_menu.new"), create)], e)
    },
  }
}
function LiveArchive({ id }: { id: string }) {
  const feed = useRss((s) => s.feeds.find((f) => f.id === id))
  return feed ? <ArchiveSettings feed={feed} /> : null
}
