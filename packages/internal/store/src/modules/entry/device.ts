import type { FeedViewType } from "@follow/constants"
import { isDeviceId } from "@follow/shared/device-rss"

export { isDeviceId }
export type DeviceActions = {
  mark: (ids: string[], read: boolean) => Promise<void>
  star: (id: string, value: boolean) => Promise<void>
  batch: (scope: {
    view?: FeedViewType
    ids?: string[]
    startTime?: number
    endTime?: number
    insertedBefore?: number
  }) => Promise<void>
}
// Only the desktop renderer supplies device actions. Device IDs never enter the sync queue.
export let deviceActions: DeviceActions | undefined
export function setDeviceActions(actions: DeviceActions) {
  deviceActions = actions
}
