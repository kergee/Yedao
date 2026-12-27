export interface LocalImage {
  src: string
  alt: string
  offset: number
}
export interface LocalArticle {
  html?: string
  images?: LocalImage[]
  id: string
  title: string
  author?: string
  source: string
  body: string
  url: string
  published: number
}

export const HIDDEN_FOLDER = "rss-hidden"
export const WEB_CLIP_FOLDER = "rss-web-clips"
export const CLIP_TITLE_LIMIT = 200

export const isDeviceId = (id?: string | null) => !!id?.startsWith("rss-")

export type FolderAssignment = { id: string; folder: string; topic: string; manual?: boolean }
export type DeviceFeed = {
  savedCount?: number
  lastCount?: number | null
  topic?: string | null
  category?: string | null
  manualFolder?: number
  siteHost?: string | null
  id: string
  title: string
  view: number
  archivePath?: string | null
  archiveChecked?: number | null
  archiveReason?: string | null
  archiveAdded?: number | null
  paused?: number
  latest?: number | null
  reason?: string | null
  failures?: number
  checked: number
  failed: number
  home: string
}
export type DeviceItem = Omit<LocalArticle, "html" | "body" | "images" | "source"> & {
  summary?: number
  translation?: number
  description: string
  feedId: string
  read: number
  star: number
  fullText?: number
  /** Null for regular articles. An empty string keeps the original title of a web clip. */
  clipTitle?: string | null
  added: number
}
export const isSavedClip = (item: DeviceItem) => !!item.star && item.clipTitle != null

export type HiddenEntry = Pick<
  DeviceItem,
  "id" | "title" | "feedId" | "star" | "clipTitle" | "read" | "published"
> & { hiddenAt: number }
export type HiddenTarget = Pick<HiddenEntry, "id" | "star" | "hiddenAt">
export type SavedArticle = {
  remoteId: string
  feedUrl?: string
  source: string
  title: string
  url: string
  content: string
  published: number
  favorite: boolean
}
export type DeviceSnapshot = {
  photos?: Record<string, string>
  folders?: string[]
  aliases?: Record<string, string>
  archives?: { id: string; title: string }[]
  feeds: DeviceFeed[]
  items: DeviceItem[]
  hidden?: HiddenEntry[]
}
export type RecentItem = Pick<DeviceItem, "id" | "title" | "description" | "published" | "url">
export type NetworkService = "official" | "rss" | "hub" | "ai" | "other"
export type NetworkMode = "auto" | "direct" | "proxy"
export type NetworkSettings = { address: string } & Record<NetworkService, NetworkMode>
export type NetworkReport = {
  dns: string[]
  reference: string[]
  checks: { host: string; direct: string; proxy: string }[]
}
export type AlertSettings = { enabled: boolean; quiet: boolean; start: string; end: string }
export type AlertRecord = {
  id: number
  time: number
  count: number
  body: string
  status: "sent" | "shown" | "quiet" | "failed" | "unsupported"
}
export type AlertPanel = { settings: AlertSettings; history: AlertRecord[]; supported: boolean }

export type OpmlRow = {
  title: string
  address: string
  folder: string
  status: "new" | "existing" | "duplicate" | "possible" | "invalid"
  match?: string
}

export type HtmlArticle = {
  id: string
  source: string
  title: string
  url: string
  published: number
  author?: string
  content?: string
  folder?: string
}

export type ClipPaste = { text: string; html: string }
export type WebClip = HtmlArticle & {
  content: string
  imageCount: number
  isXPost?: boolean
  rendered?: boolean
}

export type DeviceRequest =
  | { type: "clipWeb"; url: string; paste?: ClipPaste; ticket?: string }
  | { type: "cancelClip"; ticket: string }
  | { type: "saveClip"; article: WebClip; clipTitle?: string }
  | { type: "renameClip"; id: string; title: string }
  | { type: "exportHtml"; mode: "single"; entry: HtmlArticle }
  | { type: "exportHtml"; mode: "favorites"; includeHidden?: boolean }
  | { type: "opml"; xml: string; selected?: number[] }
  | { type: "alerts"; operation: "read" | "test" | "clear" }
  | { type: "alerts"; operation: "save"; settings: AlertSettings }
  | { type: "network"; settings?: NetworkSettings; diagnose?: boolean }
  | { type: "finishMigration"; ticket: string; commit: boolean }
  | { type: "recent" }
  | { type: "hubFallback"; url?: string }
  | { type: "cacheImages"; urls: string[] }
  | { type: "syncPhotos" }
  | {
      type: "migration"
      client?: string
      restore: boolean
      password: string
      highlights: import("./spotlight").SpotlightRule[]
    }
  | { type: "list" | "rules" }
  | { type: "saveArticle"; article: SavedArticle }
  | { type: "folder"; action: "create" | "rename" | "delete"; name: string; next?: string }
  | { type: "renameFeed"; id: string; title: string }
  | { type: "feedAddress"; id: string }
  | { type: "hideEntry"; id: string; hidden: boolean }
  | { type: "searchHidden"; query: string }
  | { type: "previewHidden"; id: string }
  | {
      type: "manageHidden"
      action: "restore" | "delete"
      targets: HiddenTarget[]
      includeStarred?: boolean
    }
  | { type: "moveFeed"; id: string; folder: string; autoChecked?: number }
  | { type: "folderHints"; ids: string[]; ticket: string }
  | { type: "cancelFolderHints"; ticket: string }
  | { type: "organize"; assignments: FolderAssignment[]; pruneFolders?: string[] }
  | { type: "saveRules"; rules: string }
  | { type: "body" | "job" | "loadFullText"; id: string }
  | { type: "add"; url: string; title?: string; view?: number }
  | { type: "pause"; id: string; paused: boolean }
  | { type: "archivePreview"; id: string; path: string }
  | { type: "archive"; id: string; path: string | null }
  | { type: "discover"; url: string }
  | { type: "probe"; url: string; publicOnly?: boolean }
  | { type: "replace"; id: string; url: string }
  | { type: "refresh"; id?: string; folder?: string }
  | { type: "remove"; id: string }
  | { type: "read" | "star"; ids: string[]; value: boolean }
export type FolderHint = { host: string; description?: string }
export type DeviceResult = {
  folderHints?: Record<string, FolderHint>
  htmlCount?: number
  matchingIds?: string[]
  changed?: number
  clip?: WebClip
  alreadySaved?: boolean
  clipTitle?: string
  opml?: OpmlRow[]
  imported?: number
  alerts?: AlertPanel
  network?: NetworkSettings
  detected?: string
  report?: NetworkReport
  client?: string
  ticket?: string
  recent?: RecentItem[]
  excluded?: string[]
  photos?: Record<string, string>
  stats?: { total: number; failed: number }
  highlights?: import("./spotlight").SpotlightRule[]
  canceled?: boolean
  backup?: string
  address?: string
  added?: boolean
  feeds?: { url: string; title: string; first: string; count: number; subscribed: boolean }[]
  preview?: { title: string; count: number; latest: number | null; first: string }
  reason?: string
  error?: "duplicate" | "busy" | "hub" | "route" | "retry" | "failed" | "invalid"
  id?: string
  data?: DeviceSnapshot
  job?: Pick<DeviceItem, "id" | "title" | "summary" | "translation">
  rules?: string
  body?: string
}

// Only send public route syntax to Folo. Signed or custom feeds use direct HTTP(S).
export function publicHubRoute(value: string) {
  try {
    const route = new URL(value.trim())
    if (
      route.protocol !== "rsshub:" ||
      route.href.length > 4096 ||
      !/^[\w-]+$/.test(route.hostname) ||
      route.username ||
      route.password ||
      route.port ||
      route.hash ||
      !route.pathname ||
      route.pathname === "/"
    )
      return
    const path = decodeURIComponent(route.pathname)
    if (
      Array.from(path).some((ch) => ch.charCodeAt(0) < 32) ||
      /[\\?#@]|:\/\/|(?:token|key|secret|auth|password)=/i.test(path)
    )
      return
    for (const [key, param] of route.searchParams) {
      if (
        !/^(?:limit|sorted|fulltext|mode|lang|format|exclude_replies|include_rts)$/i.test(key) ||
        !/^[\w-]{1,32}$/.test(param)
      )
        return
    }
    return route
  } catch {
    return
  }
}
