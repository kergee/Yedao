import { FeedViewType } from "@follow/constants"
import { IN_ELECTRON } from "@follow/shared/constants"
import { followFolderLevel } from "@follow/shared/device-rss"
import { getStorageNS } from "@follow/utils/ns"
import { useAtomValue } from "jotai"
import { atomWithStorage } from "jotai/utils"

import { useRouteParams } from "~/hooks/biz/useRouteParams"

import { aiTimelineEnabledAtom } from "./ai-timeline"

export const bySourceAtom = atomWithStorage(getStorageNS("yedao:by-source"), false, undefined, {
  getOnInit: true,
})

export function useSourceMode() {
  const { view, feedId, isAllFeeds, folderName, isCollection, inboxId, listId } = useRouteParams()
  const preferred = useAtomValue(bySourceAtom)
  const ai = useAtomValue(aiTimelineEnabledAtom)
  const available =
    IN_ELECTRON &&
    (view === FeedViewType.Articles || view === FeedViewType.All) &&
    !isCollection &&
    !inboxId &&
    !listId &&
    (!feedId ||
      isAllFeeds ||
      folderName !== undefined ||
      feedId.startsWith("rss-group-") ||
      !!followFolderLevel(feedId))
  return { available, grouped: available && preferred && !ai }
}
