import type { Credentials } from "@eneris/push-receiver/dist/types"
import Store from "electron-store"

// @keep-sorted
type StoreData = {
  "notifications-credentials"?: Credentials | null
  "notifications-persistent-ids"?: string[] | null
  /** The push token the server has for this device, once an upload succeeded */
  "notifications-token-sent"?: string | null
  alertSettings?: import("@follow/shared/device-rss").AlertSettings
  appearance?: "light" | "dark" | "system" | null
  cacheSizeLimit?: number | null
  cliSyncEnabled?: boolean | null
  eagleContextMenuEnabled?: boolean | null
  hubFallback?: string
  minimizeToTray?: boolean | null
  network?: import("@follow/shared/device-rss").NetworkSettings
  proxy?: string | null
  qbittorrentSID?: string | null
  user?: string | null
  windowState?: {
    height: number
    isMaximized?: boolean
    width: number
    x: number
    y: number
  } | null
}
export const store = new Store<StoreData>({ name: "db" })

export enum StoreKey {
  CacheSizeLimit = "cacheSizeLimit",
}
