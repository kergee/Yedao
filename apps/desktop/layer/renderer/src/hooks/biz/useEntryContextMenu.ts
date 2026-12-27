import type { FeedViewType } from "@follow/constants"
import { isDeviceId, isSavedClip } from "@follow/shared/device-rss"
import { useCallback, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import {
  MENU_ITEM_SEPARATOR,
  MenuItemSeparator,
  MenuItemText,
  useShowContextMenu,
} from "~/atoms/context-menu"
import { HIDE_ACTIONS_IN_ENTRY_CONTEXT_MENU, useEntryActions } from "~/hooks/biz/useEntryActions"
import { useFeedActions } from "~/hooks/biz/useFeedActions"
import { navigateEntry } from "~/hooks/biz/useNavigateEntry"
import { getRouteParams } from "~/hooks/biz/useRouteParams"
import { useContextMenu } from "~/hooks/common/useContextMenu"
import { copyToClipboardWithFeedback } from "~/lib/clipboard"
import { setEntryHidden, useRss } from "~/lib/device-rss"
import { COMMAND_ID } from "~/modules/command/commands/id"
import { useDeviceMenu } from "~/modules/discover/DeviceMenu"

export function useEntryContextMenu({
  entryId,
  view,
  feedId,
}: {
  entryId: string
  view: FeedViewType
  feedId: string
}) {
  const { t } = useTranslation("common")
  const showContextMenu = useShowContextMenu()

  const actionConfigs = useEntryActions({ entryId, view })
  const menu = useDeviceMenu()
  const feedItems = useFeedActions({ feedId, view, type: "entryList" })

  const [isContextMenuOpen, setIsContextMenuOpen] = useState(false)

  const buildMenuItems = useCallback(() => {
    const actions = actionConfigs.filter((item) => {
      if (item instanceof MenuItemSeparator) return true

      return !HIDE_ACTIONS_IN_ENTRY_CONTEXT_MENU.includes(item.id)
    })
    const split = actions.findIndex(
      (item) => !(item instanceof MenuItemSeparator) && item.id === COMMAND_ID.entry.readBelow,
    )
    const at = split < 0 ? actions.length : split + 1
    const localFeed = isDeviceId(entryId)
      ? useRss.getState().feeds.find((f) => f.id === feedId)
      : undefined
    const clip = isDeviceId(entryId)
      ? useRss.getState().items.find((i) => i.id === entryId && isSavedClip(i))
      : undefined
    return [
      ...actions.slice(0, at),
      clip
        ? new MenuItemText({
            label: t("clip.rename", { ns: "app" }),
            click: () => {
              menu.renameClip(clip)
            },
          })
        : null,
      isDeviceId(entryId)
        ? new MenuItemText({
            label: t("hidden_entries.hide", { ns: "app" }),
            click: async () => {
              if (!(await setEntryHidden(entryId, true))) return
              if (getRouteParams().entryId === entryId) navigateEntry({ entryId: null })
              toast.success(t("hidden_entries.done", { ns: "app" }), {
                duration: 6000,
                action: {
                  label: t("hidden_entries.undo", { ns: "app" }),
                  onClick: () => {
                    void setEntryHidden(entryId, false)
                  },
                },
              })
            },
          })
        : null,
      ...actions.slice(at),
      MENU_ITEM_SEPARATOR,
      ...(isDeviceId(entryId)
        ? localFeed
          ? menu.actions(localFeed, true)
          : []
        : feedItems.filter((item) => {
            if (item instanceof MenuItemSeparator) return true

            return item && !item.disabled
          })),
      MENU_ITEM_SEPARATOR,
      new MenuItemText({
        label: `${t("words.copy")}${t("space")}${t("words.entry")} ${t("words.id")}`,
        click: () => copyToClipboardWithFeedback(entryId),
      }),
    ]
  }, [actionConfigs, feedItems, t, entryId, menu, feedId])

  const contextMenuProps = useContextMenu({
    onContextMenu: async (e) => {
      const $target = e.target as HTMLElement
      const selection = window.getSelection()
      if (selection) {
        const targetHasSelection =
          selection?.toString().length > 0 && $target.contains(selection?.anchorNode)
        if (targetHasSelection) {
          e.stopPropagation()
          return
        }
      }

      e.preventDefault()
      setIsContextMenuOpen(true)
      await showContextMenu(buildMenuItems(), e)
      setIsContextMenuOpen(false)
    },
  })

  const openContextMenuAt = useCallback(
    async (x: number, y: number) => {
      const mouseEvent = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
      })
      // Delegate to the same onContextMenu handler
      // @ts-expect-error MouseEvent type alignment
      await contextMenuProps.onContextMenu?.(mouseEvent)
    },
    [contextMenuProps],
  )

  return useMemo(
    () => ({ contextMenuProps, isContextMenuOpen, openContextMenuAt }),
    [contextMenuProps, isContextMenuOpen, openContextMenuAt],
  )
}
