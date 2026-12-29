import { FeedViewType } from "@follow/constants"
import { deviceActions, isDeviceId } from "@follow/store/entry/device"
import { getCategoryFeedIds } from "@follow/store/subscription/getter"
import { unreadSyncService } from "@follow/store/unread/store"
import { useUserStore } from "@follow/store/user/store"

import { getGeneralSettings } from "~/atoms/settings/general"
import { currentTimeline } from "~/lib/device-timeline"

export function canMarkLocally(route: {
  feedId?: string
  isAllFeeds?: boolean
  view: FeedViewType
}) {
  return (
    isDeviceId(route.feedId) ||
    (!!deviceActions &&
      route.isAllFeeds &&
      (route.view === FeedViewType.Articles || route.view === FeedViewType.All) &&
      currentTimeline().some(isDeviceId))
  )
}

export type MarkAllFilter =
  | {
      startTime: number
      endTime: number
    }
  | {
      insertedBefore: number
    }

export const markAllByRoute = async (
  data: {
    feedId?: string | undefined
    view: FeedViewType
    inboxId?: string | undefined
    listId?: string | undefined

    isAllFeeds?: boolean
  },
  time?: MarkAllFilter,
) => {
  const { feedId, view, inboxId, listId, isAllFeeds } = data
  const folderIds = getCategoryFeedIds(feedId, view)

  if (!feedId) return

  const { hidePrivateSubscriptionsInTimeline: excludePrivate } = getGeneralSettings()
  if (typeof feedId === "number" || isAllFeeds) {
    if (!useUserStore.getState().whoami) {
      if (canMarkLocally(data)) await deviceActions?.batch({ view, ...time })
      return
    }
    unreadSyncService.markBatchAsRead({
      view,
      time,
      excludePrivate,
    })
  } else if (inboxId) {
    unreadSyncService.markBatchAsRead({
      filter: {
        inboxId,
      },
      view,
      time,
      excludePrivate,
    })
  } else if (listId) {
    unreadSyncService.markBatchAsRead({
      filter: {
        listId,
      },
      view,
      time,
      excludePrivate,
    })
  } else if (folderIds?.length) {
    unreadSyncService.markBatchAsRead({
      filter: {
        feedIdList: folderIds,
      },
      view,
      time,
      excludePrivate,
    })
  } else if (feedId) {
    unreadSyncService.markBatchAsRead({
      filter: {
        feedIdList: feedId?.split(","),
      },
      view,
      time,
      excludePrivate,
    })
  }
}
