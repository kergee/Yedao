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

// Recognize only individual public WeChat articles, never a login, challenge or admin URL.
export function wechatArticle(value: string): URL | undefined {
  try {
    const url = new URL(value)
    if (
      url.hostname !== "mp.weixin.qq.com" ||
      !/^https?:$/.test(url.protocol) ||
      url.port ||
      url.username ||
      url.password ||
      url.href.length > 4096
    )
      return
    const short = /^\/s\/[\w-]{5,100}\/?$/.test(url.pathname)
    if (
      !short &&
      (url.pathname !== "/s" ||
        !["__biz", "mid", "idx", "sn"].every((k) => url.searchParams.get(k)))
    )
      return
    const clean = new URL("https://mp.weixin.qq.com" + url.pathname.replace(/\/$/, ""))
    if (!short)
      for (const k of ["__biz", "mid", "idx", "sn", "chksm"]) {
        const v = url.searchParams.get(k)
        if (v) clean.searchParams.set(k, v)
      }
    return clean
  } catch {
    return
  }
}

export const HIDDEN_FOLDER = "rss-hidden"
export const WEB_CLIP_FOLDER = "rss-web-clips"
export const FOLLOW_FOLDERS = {
  priority: "rss-priority",
  occasional: "rss-occasional",
} as const
export type FollowLevel = "normal" | keyof typeof FOLLOW_FOLDERS
export function followFolderLevel(id?: string | null) {
  if (id === FOLLOW_FOLDERS.priority) return "priority"
  if (id === FOLLOW_FOLDERS.occasional) return "occasional"
}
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
  followLevel?: FollowLevel
  priorityAlerts?: number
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

export type HtmlReadingStyle = {
  fontSize: number
  lineHeight: number
  fontFamily: string
  dark: boolean
  accent: string
  css: string
}

export const cssFileLimit = 512 * 1024

// Only the offline subset is imported or embedded. Reject CSS escapes in resource
// names as well as literal URLs. The exported document also has a restrictive CSP.
export function isOfflineCSS(text: string) {
  const css = text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([a-f0-9]{1,6}\s?|[^\n\r])/gi, (_, code: string) => {
      const value = Number.parseInt(code, 16)
      return Number.isNaN(value) ? code : String.fromCodePoint(Math.min(value, 0x10ffff))
    })
  return !/[\u0000]|<\s*\/\s*style|@\s*(?:import|font-face|namespace)\b|(?:url|image|image-set|src|paint)\s*\(/i.test(
    css,
  )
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

export type PhotoProgress = {
  total: number
  saved: number
  failed: number
  state: "running" | "complete" | "failed" | "canceled"
}

export type DeviceRequest =
  | { type: "clipPhotos"; id: string; action: "status" | "retry" | "cancel" }
  | { type: "clipWeb"; url: string; paste?: ClipPaste; ticket?: string }
  | { type: "cancelClip"; ticket: string }
  | { type: "saveClip"; article: WebClip; clipTitle?: string }
  | { type: "renameClip"; id: string; title: string }
  | { type: "exportCss"; css: string }
  | { type: "exportHtml"; mode: "single"; entry: HtmlArticle; readingStyle?: HtmlReadingStyle }
  | {
      type: "exportHtml"
      mode: "favorites"
      includeHidden?: boolean
      readingStyle?: HtmlReadingStyle
    }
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
  | { type: "setFollowLevel"; id: string; level: FollowLevel }
  | { type: "priorityAlerts"; id: string; enabled: boolean }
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
  progress?: PhotoProgress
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
  feeds?: {
    url: string
    title: string
    first: string
    count: number
    subscribed: boolean
    wechat?: "rss" | "album"
  }[]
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
