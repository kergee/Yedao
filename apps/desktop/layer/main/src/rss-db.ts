import { createHash } from "node:crypto"
import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"
import { DatabaseSync } from "node:sqlite"

import type {
  DeviceFeed,
  DeviceItem,
  DeviceRequest,
  DeviceResult,
  DeviceSnapshot,
  HiddenEntry,
  LocalArticle,
  SavedArticle,
  WebClip,
} from "@follow/shared/device-rss"
import {
  CLIP_TITLE_LIMIT,
  followFolderLevel,
  publicHubRoute,
  wechatArticle,
} from "@follow/shared/device-rss"
import { parseHTML } from "linkedom"

import type { RestoreHooks } from "./library-transfer"
import { exportLibrary, restoreLibrary } from "./library-transfer"
import { UsageLedger } from "./byok-usage"
import { AlertHistory } from "./local-alerts"
import { OfflinePhotos } from "./offline-photos"
import { archiveURL, canonicalLink, fetchArchive, fetchPost } from "./rss-archive"
import { articleLink, articleMarkup, escapeHTML, webURL } from "./rss-content"
import { downloadText, FeedBackoff, parseFeed } from "./rss-parser"
import { collectFolderHints } from "./folder-hints"
import { discoverLocal } from "./rss-discovery"
import { WechatFeeds, type ReadWechat } from "./wechat-feed"
import { parseOpml } from "./rss-opml"
import { compileRules } from "./rss-rules"
import { cleanClipContent, clipId, clipKey, previewClip, type RenderArticle } from "./web-clip"

const blocked = new BlockList()
for (const [ip, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const)
  blocked.addSubnet(ip, bits)
const globalV6 = new BlockList()
globalV6.addSubnet("2000::", 3, "ipv6")
export async function publicHost(url: URL, image = false) {
  if (
    (url.protocol !== "https:" && !(image && url.protocol === "http:")) ||
    url.port ||
    isIP(url.hostname) ||
    !url.hostname.includes(".")
  )
    return false
  const addresses = await lookup(url.hostname, { all: true })
  return (
    addresses.length > 0 &&
    addresses.every(({ address, family }) =>
      family === 4 ? !blocked.check(address) : globalV6.check(address, "ipv6"),
    )
  )
}

function sourceURL(input: string) {
  return /^rsshub:/i.test(input.trim()) ? publicHubRoute(input) : webURL(input)
}

const hour = 3600000

function reason(error: unknown, hub = false) {
  if (error instanceof Error) {
    if (/^HTTP \d{3}$/.test(error.message)) return error.message
    if (hub) return "hub"
    if (error.message === "wechatBlocked") return "wechatBlocked"
    if (["format", "empty", "redirect", "size"].includes(error.message)) return error.message
    const code = String((error.cause as { code?: string })?.code ?? "")
    if (/timeout/i.test(code + error.name)) return "timeout"
    if (/ENOTFOUND|EAI_AGAIN/.test(code)) return "dns"
    if (/CERT|SSL|TLS/.test(code)) return "tls"
  }
  return "network"
}

function feedKey(url: URL) {
  return `rss-f${createHash("sha256").update(url.href).digest("hex")}`
}

function toHtml(article: LocalArticle) {
  if (article.html) return article.html
  let start = 0
  const segments: string[] = []
  function append(end: number) {
    for (const line of article.body.slice(start, end).split(/\n+/))
      if (line.trim()) segments.push(`<p>${escapeHTML(line)}</p>`)
    start = end
  }
  for (const image of article.images ?? []) {
    append(image.offset)
    segments.push(`<img src="${escapeHTML(image.src)}" alt="${escapeHTML(image.alt)}" />`)
  }
  append(article.body.length)
  return segments.join("") || `<p>${escapeHTML(article.title)}</p>`
}

type Source = DeviceFeed & {
  hubFeedId?: string | null
  endpoint: Uint8Array
  etag: string
  modified: string
  due: number
}
type Protector = {
  encryptString: (url: string) => Uint8Array
  decryptString: (bytes: Buffer) => string
}
export class RssDatabase {
  readonly usage: UsageLedger
  readonly alerts: AlertHistory
  readonly photos: OfflinePhotos
  private db: DatabaseSync
  private rules = compileRules("[]")
  private rulesReadable = true

  finishRestore(commit: boolean) {
    if (!this.db.isTransaction) throw new Error("expired")
    if (!commit) {
      this.db.exec("ROLLBACK")
      this.usage.flush()
      return
    }
    const rules = compileRules(this.readRules())
    this.db.exec("COMMIT")
    this.usage.flush()
    this.afterRestore(rules)
  }
  private afterRestore(rules = compileRules(this.readRules())) {
    this.rules = rules
    this.rulesReadable = true
    this.photos.schedule()
  }
  // Bulk export omits manually hidden favorites unless explicitly requested.
  htmlEntries(id?: string, clipFolder = "", includeHidden = false) {
    return this.db
      .prepare(
        `SELECT i.id,CASE WHEN i.star>0 THEN coalesce(nullif(i.clipTitle,''),i.title) ELSE i.title END AS title,
        i.url,i.published,i.author,coalesce(s.title,arch.title,'') AS source,
        CASE WHEN i.star>0 AND i.clipTitle IS NOT NULL THEN ? ELSE coalesce(sf.folder,'') END AS folder FROM items i
        LEFT JOIN sources s ON i.feedId=s.id
        LEFT JOIN archived_names arch ON i.feedId=arch.id
        LEFT JOIN smart_folders sf ON i.feedId=sf.source
        WHERE ${id === undefined ? "i.star>0 AND (? OR i.hiddenAt IS NULL)" : "i.id=?"}
        ORDER BY sf.position IS NULL,sf.position,i.published DESC,i.id`,
      )
      .all(
        clipFolder,
        id === undefined ? Number(includeHidden === true) : id,
      ) as import("@follow/shared/device-rss").HtmlArticle[]
  }

  htmlBody(id: string) {
    const row = this.db
      .prepare("SELECT coalesce(nullif(body,''),description,'') AS body FROM items WHERE id=?")
      .get(id)
    if (!row) throw new Error("missing article")
    return String(row.body)
  }

  private recent(): DeviceResult {
    // Local subscriptions are independent of the signed-in account and renderer cache.
    const recent = this.db
      .prepare(
        `SELECT id,title,url,description,published FROM items
      WHERE hiddenAt IS NULL AND EXISTS (SELECT 1 FROM sources WHERE sources.id=items.feedId)
      AND NOT EXISTS (SELECT 1 FROM feed_health WHERE feed=items.feedId AND followLevel='occasional')
      AND NOT EXISTS (SELECT 1 FROM device_matches WHERE item=items.id AND blocked=1)
      ORDER BY published DESC,id LIMIT 20`,
      )
      .all() as DeviceResult["recent"]
    const excluded = this.db
      .prepare(
        `SELECT remote FROM article_aliases a JOIN items i ON i.id=a.item
      WHERE i.hiddenAt IS NOT NULL OR EXISTS (SELECT 1 FROM device_matches WHERE item=i.id AND blocked=1)
      OR EXISTS (SELECT 1 FROM feed_health WHERE feed=i.feedId AND followLevel='occasional')`,
      )
      .all()
      .map((row) => String(row.remote))
    return { recent, excluded }
  }

  private readRules() {
    const row = this.db.prepare("SELECT data FROM device_rules WHERE id=1").get()
    return row ? this.protector.decryptString(Buffer.from(row.data as Uint8Array)) : "[]"
  }

  private saveRules(json: string): DeviceResult {
    if (!this.rulesReadable) return { error: "failed" }
    let compiled
    try {
      compiled = compileRules(json)
    } catch {
      return { error: "invalid" }
    }
    const encrypted = this.protector.encryptString(json)
    this.atomic(() => {
      this.db.prepare("INSERT OR REPLACE INTO device_rules VALUES(1,?)").run(encrypted)
      const keys = compiled.keys
      for (const row of this.db.prepare("SELECT DISTINCT rule FROM device_matches").all()) {
        if (!keys.has(String(row.rule)))
          this.db.prepare("DELETE FROM device_matches WHERE rule=?").run(row.rule!)
      }
    })
    this.rules = compiled
    this.notify()
    return {}
  }
  private queue: Promise<unknown> = Promise.resolve()
  private abort = new AbortController()
  private controllers = new Map<string, AbortController>()
  private clipRequests = new Map<string, AbortController>()
  private hintRequests = new Map<string, AbortController>()
  private active = new Map<string, Promise<DeviceResult>>()
  private wechat?: WechatFeeds
  constructor(
    path: string,
    private protector: Protector,
    private notify: (batch?: { alerts: string[]; ai: string[] }) => void,
    private download = downloadText,
    private readHub?: (
      url: string,
      signal: AbortSignal,
      feedId?: string,
    ) => ReturnType<typeof downloadText>,
    loadPhoto?: (url: string, stop: AbortSignal) => Promise<Buffer>,
    private renderArticle?: RenderArticle,
    readWechat?: ReadWechat,
  ) {
    if (readWechat) this.wechat = new WechatFeeds(readWechat, this.download, publicHost)
    this.db = new DatabaseSync(path)
    this.usage = new UsageLedger(this.db, path)
    this.alerts = new AlertHistory(this.db)
    this.photos = new OfflinePhotos(this.db, () => this.notify(), loadPhoto)
    this.db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,endpoint BLOB NOT NULL,home TEXT,title TEXT,view INTEGER,checked INTEGER,failed INTEGER,due INTEGER,etag TEXT,modified TEXT);
 CREATE TABLE IF NOT EXISTS source_meta(sourceId TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,category TEXT,siteHost TEXT,hubFeedId TEXT);
 CREATE TRIGGER IF NOT EXISTS remove_source_meta AFTER DELETE ON sources BEGIN DELETE FROM source_meta WHERE sourceId=OLD.id; END;
 CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,feedId TEXT,title TEXT,url TEXT,description TEXT,body TEXT,published INTEGER,added INTEGER,read INTEGER DEFAULT 0,star INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS by_feed ON items(feedId,published DESC);
 CREATE TABLE IF NOT EXISTS feed_health(feed TEXT PRIMARY KEY, paused INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, reason TEXT,latest INTEGER);
 CREATE TRIGGER IF NOT EXISTS clear_health AFTER DELETE ON sources BEGIN DELETE FROM feed_health WHERE feed=OLD.id; END;
 INSERT OR IGNORE INTO feed_health(feed,failures,latest)
 SELECT id,failed,(SELECT max(published) FROM items WHERE feedId=sources.id AND published NOT BETWEEN added-299 AND added) FROM sources WHERE id NOT IN (SELECT feed FROM feed_health);
 CREATE TABLE IF NOT EXISTS web_archives(source TEXT PRIMARY KEY,path TEXT NOT NULL,checked INTEGER,added INTEGER,latest INTEGER,reason TEXT);
 CREATE TRIGGER IF NOT EXISTS remove_web_archive AFTER DELETE ON sources BEGIN DELETE FROM web_archives WHERE source=OLD.id; END;
 CREATE TABLE IF NOT EXISTS smart_folders(source TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,folder TEXT NOT NULL,topic TEXT NOT NULL,position INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS clear_smart_folder AFTER DELETE ON sources BEGIN DELETE FROM smart_folders WHERE source=OLD.id; END;
 CREATE TABLE IF NOT EXISTS named_folders(name TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS article_aliases(remote TEXT PRIMARY KEY,item TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS alias_item ON article_aliases(item);
 CREATE TRIGGER IF NOT EXISTS move_alias AFTER UPDATE OF id ON items BEGIN UPDATE article_aliases SET item=NEW.id WHERE item=OLD.id; END;
 CREATE TABLE IF NOT EXISTS archived_names(id TEXT PRIMARY KEY,title TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS feed_samples(id TEXT PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE, size INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS clear_sample AFTER DELETE ON sources BEGIN DELETE FROM feed_samples WHERE id=OLD.id; END;
 CREATE TABLE IF NOT EXISTS removed_items(id TEXT PRIMARY KEY);
 CREATE TABLE IF NOT EXISTS cooldown(home TEXT PRIMARY KEY,until INTEGER);
 CREATE TABLE IF NOT EXISTS device_rules(id INTEGER PRIMARY KEY,data BLOB NOT NULL);
 CREATE TABLE IF NOT EXISTS device_matches(item TEXT,rule TEXT,blocked INTEGER,summary INTEGER,translation INTEGER,PRIMARY KEY(item,rule));
 `)
    // Attention is independent of both scheduling and the user's topic folders.
    const health = this.db.prepare("PRAGMA table_info(feed_health)").all()
    if (!health.some((c) => c.name === "followLevel"))
      this.db.exec(`ALTER TABLE feed_health ADD COLUMN followLevel TEXT NOT NULL DEFAULT 'normal'
        CHECK(followLevel IN ('normal','priority','occasional'))`)
    if (!health.some((c) => c.name === "priorityAlerts"))
      this.db.exec(`ALTER TABLE feed_health ADD COLUMN priorityAlerts INTEGER NOT NULL DEFAULT 0
        CHECK(priorityAlerts IN (0,1) AND (priorityAlerts=0 OR followLevel='priority'))`)
    if (
      !this.db
        .prepare("PRAGMA table_info(smart_folders)")
        .all()
        .some((c) => c.name === "manual")
    ) {
      this.db.exec("ALTER TABLE smart_folders ADD COLUMN manual INTEGER NOT NULL DEFAULT 0")
    }
    if (
      !this.db
        .prepare("PRAGMA table_info(items)")
        .all()
        .some((c) => c.name === "hiddenAt")
    ) {
      this.db.exec("ALTER TABLE items ADD COLUMN hiddenAt INTEGER")
    }
    if (
      !this.db
        .prepare("PRAGMA table_info(items)")
        .all()
        .some((c) => c.name === "author")
    ) {
      this.db.exec("ALTER TABLE items ADD COLUMN author TEXT")
    }
    if (
      !this.db
        .prepare("PRAGMA table_info(items)")
        .all()
        .some((c) => c.name === "clipTitle")
    ) {
      this.atomic(() => {
        this.db.exec("ALTER TABLE items ADD COLUMN clipTitle TEXT")
        this.db.exec("UPDATE items SET clipTitle='' WHERE id GLOB 'rss-clip-*'")
      })
    }
    if (
      !this.db
        .prepare("PRAGMA table_info(items)")
        .all()
        .some((c) => c.name === "fullText")
    ) {
      this.db.exec("ALTER TABLE items ADD COLUMN fullText INTEGER NOT NULL DEFAULT 0")
    }
    this.db.exec(
      "CREATE INDEX IF NOT EXISTS by_hidden ON items(hiddenAt DESC,id) WHERE hiddenAt IS NOT NULL; CREATE INDEX IF NOT EXISTS recent_visible ON items(published DESC,id) WHERE hiddenAt IS NULL;",
    )
    try {
      this.rules = compileRules(this.readRules())
    } catch {
      this.rulesReadable = false
    }
    this.photos.schedule()
  }
  migrate(
    request: Extract<DeviceRequest, { type: "migration" }>,
    file: string,
    backup: string,
    hooks?: RestoreHooks,
  ): DeviceResult {
    if (request.restore) {
      if (this.active.size || this.clipRequests.size || this.photos.busy) return { error: "busy" }
      const highlights = restoreLibrary(
        this.db,
        this.protector,
        file,
        request.password,
        backup,
        request.highlights,
        hooks,
      )
      if (!this.db.isTransaction) this.afterRestore()
      return { highlights, backup }
    }
    exportLibrary(
      this.db,
      this.protector,
      file,
      request.password,
      request.highlights,
      hooks?.current,
    )
    return {}
  }
  close() {
    this.photos.close()
    for (const ctl of this.controllers.values()) ctl.abort()
    this.abort.abort()
    this.db.close()
  }
  snapshot(): DeviceSnapshot {
    const feeds = this.db
      .prepare(
        `SELECT id,home,title,view,sources.checked,failed,(SELECT count(*) FROM items WHERE feedId=sources.id) AS savedCount,(SELECT size FROM feed_samples WHERE feed_samples.id=sources.id) AS lastCount,sf.folder AS category,sf.topic,coalesce(sf.manual,0) AS manualFolder,siteHost,paused,failures,feed_health.reason,
        followLevel,priorityAlerts,nullif(max(coalesce(feed_health.latest,0),coalesce(w.latest,0)),0) AS latest,
        w.path AS archivePath,w.checked AS archiveChecked,w.added AS archiveAdded,w.reason AS archiveReason
        FROM sources LEFT JOIN source_meta ON sourceId=id LEFT JOIN feed_health ON feed=id LEFT JOIN web_archives w ON w.source=id LEFT JOIN smart_folders sf ON sf.source=id ORDER BY sf.position IS NULL,sf.position,sources.rowid`,
      )
      .all() as DeviceFeed[]
    const items = this.db
      .prepare(
        `SELECT id,feedId,title,url,description,published,added,read,star,author,clipTitle,fullText,summary,translation
         FROM items LEFT JOIN (SELECT item,max(blocked) AS blocked,max(summary) AS summary,max(translation) AS translation FROM device_matches GROUP BY item) ON item=id
         WHERE hiddenAt IS NULL AND coalesce(blocked,0)=0 AND (star>0 OR feedId IN (SELECT id FROM sources)) ORDER BY published DESC,id`,
      )
      .all() as DeviceItem[]
    const hidden = this.db
      .prepare(
        "SELECT id,feedId,title,star,clipTitle,read,published,hiddenAt FROM items WHERE hiddenAt IS NOT NULL ORDER BY hiddenAt DESC,id",
      )
      .all() as HiddenEntry[]
    const folders = this.db
      .prepare("SELECT name FROM named_folders ORDER BY rowid")
      .all()
      .map((row) => String(row.name))
    const aliases = Object.fromEntries(
      this.db
        .prepare("SELECT remote,item FROM article_aliases")
        .all()
        .map((row) => [String(row.remote), String(row.item)]),
    )
    const archives = this.db
      .prepare("SELECT id,title FROM archived_names WHERE id NOT IN (SELECT id FROM sources)")
      .all() as { id: string; title: string }[]
    return { feeds, items, hidden, folders, aliases, archives, photos: this.photos.index() }
  }
  private changeFolder(req: Extract<DeviceRequest, { type: "folder" }>): DeviceResult {
    const { name, action, next } = req
    const exists = (label: string) =>
      this.db
        .prepare(
          "SELECT 1 FROM named_folders WHERE name=? UNION SELECT 1 FROM smart_folders WHERE folder=?",
        )
        .get(label, label)
    const valid = (value?: string): value is string =>
      typeof value === "string" &&
      value.length > 0 &&
      value.length <= 48 &&
      value === value.trim() &&
      !/\p{Cc}/u.test(value)
    if (!valid(name) || !["create", "rename", "delete"].includes(action))
      return { error: "invalid" }
    if (action === "create" ? exists(name) : !exists(name)) return { error: "invalid" }
    if (action === "rename" && (!valid(next) || exists(next))) return { error: "invalid" }
    this.atomic(() => {
      if (action !== "create") {
        this.db.prepare("DELETE FROM named_folders WHERE name=?").run(name)
        this.db
          .prepare("UPDATE smart_folders SET folder=?,manual=? WHERE folder=?")
          .run(action === "rename" ? next! : "", Number(action === "rename"), name)
      }
      if (action !== "delete")
        this.db
          .prepare("INSERT INTO named_folders VALUES(?)")
          .run(action === "create" ? name : next!)
    })
    this.notify()
    return {}
  }

  private findClip(value: string) {
    const key = clipKey(value)
    const u = new URL(value)
    const prefix = u.origin + u.pathname.replace(/\/$/, "")
    const rows = this.db
      .prepare(
        `SELECT id,url,star,clipTitle,hiddenAt,EXISTS(SELECT 1 FROM device_matches WHERE item=items.id AND blocked=1) AS blocked
       FROM items WHERE substr(url,1,length(?))=? OR id=? ORDER BY star DESC,clipTitle IS NULL,hiddenAt IS NOT NULL,added DESC`,
      )
      .iterate(prefix, prefix, "rss-" + clipId(value))
    for (const row of rows) {
      try {
        if (clipKey(String(row.url)) === key) return row
      } catch {
        /* Ignore malformed URLs in older feeds. */
      }
    }
    return undefined
  }

  private async saveClip(a: WebClip, clipTitle?: string): Promise<DeviceResult> {
    if (
      !a ||
      (clipTitle !== undefined &&
        (typeof clipTitle !== "string" || clipTitle.length > CLIP_TITLE_LIMIT)) ||
      typeof a.content !== "string" ||
      typeof a.title !== "string" ||
      typeof a.source !== "string" ||
      typeof a.url !== "string" ||
      a.id !== clipId(a.url) ||
      !Number.isFinite(a.published) ||
      (a.author !== undefined && typeof a.author !== "string")
    )
      return { error: "invalid" }
    const url = webURL(a.url)
    const { content, text } = cleanClipContent(a.content, url.href)
    const existing = this.findClip(a.url)
    const id = existing ? String(existing.id) : "rss-" + a.id
    const source = a.source.trim().slice(0, 150) || url.hostname
    const feedId =
      "rss-archive-" +
      createHash("sha256")
        .update(url.hostname + "\n" + source)
        .digest("hex")
    const author = a.author?.trim().slice(0, 180) || null
    const oldBody = existing ? this.htmlBody(id) : ""
    // Reuse RSS entries without changing their subscription or read status. Keep earlier favorites intact.
    const previous = parseHTML("<html><body></body></html>").document.body
    if (existing && !existing.star) previous.innerHTML = oldBody
    const enrich =
      existing && !existing.star && text.length > (previous.textContent ?? "").trim().length
    this.atomic(() => {
      if (!existing) {
        this.db.prepare("INSERT OR IGNORE INTO archived_names VALUES(?,?)").run(feedId, source)
        this.db
          .prepare(
            "INSERT INTO items(id,feedId,title,url,description,body,published,added,read,star,author) VALUES(?,?,?,?,?,?,?,?,1,1,?)",
          )
          .run(
            id,
            feedId,
            a.title.slice(0, 1000) || source,
            url.href,
            text.slice(0, 420),
            content,
            a.published || Date.now(),
            Date.now(),
            author,
          )
      } else if (enrich) {
        this.db
          .prepare(
            "UPDATE items SET star=1,body=?,description=?,author=coalesce(author,?) WHERE id=?",
          )
          .run(content, text.slice(0, 420), author, id)
      } else this.db.prepare("UPDATE items SET star=1 WHERE id=?").run(id)
      // The same URL may already be a subscribed article. Keep one row and its original title.
      this.db
        .prepare("UPDATE items SET clipTitle=coalesce(?,clipTitle,'') WHERE id=?")
        .run(clipTitle?.trim() ?? null, id)
    })
    this.notify()
    const body = existing && !enrich ? oldBody : content
    const progress = this.photos.start(id, body)
    return {
      id,
      added: !existing,
      alreadySaved: !!existing?.star && existing.clipTitle != null,
      progress,
      reason: existing?.hiddenAt || existing?.blocked ? "hidden" : undefined,
    }
  }

  private saveArticle(a: SavedArticle): DeviceResult {
    if (
      !a ||
      typeof a.remoteId !== "string" ||
      !/^[\w-]{1,160}$/.test(a.remoteId) ||
      a.remoteId.startsWith("rss-") ||
      typeof a.title !== "string" ||
      typeof a.source !== "string" ||
      (a.feedUrl !== undefined && typeof a.feedUrl !== "string") ||
      typeof a.published !== "number" ||
      typeof a.url !== "string" ||
      typeof a.favorite !== "boolean" ||
      typeof a.content !== "string" ||
      a.content.length > 4_000_000 ||
      !Number.isFinite(new Date(a.published).getTime())
    )
      return { error: "invalid" }
    let feedId = ""
    try {
      const u = a.feedUrl && sourceURL(a.feedUrl)
      if (u) feedId = feedKey(u)
    } catch {
      /* A saved article does not require a public feed URL. */
    }
    const matched = !!this.db.prepare("SELECT 1 FROM sources WHERE id=?").get(feedId)
    if (!matched && !a.favorite) return { error: "invalid" }
    if (!matched)
      feedId = `rss-archive-${createHash("sha256")
        .update(a.feedUrl || a.source || a.remoteId)
        .digest("hex")}`
    const url = articleLink(a.url, "")
    const linked = this.db
      .prepare("SELECT item FROM article_aliases WHERE remote=?")
      .get(a.remoteId)
    const existing =
      linked?.item ||
      (url &&
        this.db
          .prepare(
            "SELECT id FROM items WHERE url IN (?,?,?) AND (feedId=? OR ?) ORDER BY feedId=? DESC,star DESC LIMIT 1",
          )
          .get(
            canonicalLink(url),
            url,
            `${canonicalLink(url)}/`,
            feedId,
            Number(a.favorite),
            feedId,
          )?.id)
    const id = existing
      ? String(existing)
      : `rss-cache-${createHash("sha256").update(a.remoteId).digest("hex")}`
    if (!existing) {
      if (!a.favorite && this.db.prepare("SELECT 1 FROM removed_items WHERE id=?").get(id))
        return {}
      if (!a.content.trim()) return { error: "invalid" }
      const { document } = parseHTML("<html><body></body></html>")
      document.body.innerHTML = a.content
      for (const el of document.querySelectorAll(
        "script,style,iframe,form,object,embed,template,noscript",
      ))
        el.remove()
      const html = articleMarkup(document.body, url)
      if (!html.trim()) return { error: "invalid" }
      // Backfilling history must not turn an empty feed into a successful current fetch.
      if (matched)
        this.db
          .prepare(
            "INSERT OR IGNORE INTO feed_samples SELECT id,0 FROM sources WHERE id=? AND checked>0 AND failed=0 AND NOT EXISTS(SELECT 1 FROM items WHERE feedId=sources.id)",
          )
          .run(feedId)
      this.db
        .prepare(
          "INSERT INTO items(id,feedId,title,url,description,body,published,added,read,star) VALUES(?,?,?,?,?,?,?,?,1,?)",
        )
        .run(
          id,
          feedId,
          (a.title || a.source).slice(0, 1000),
          url,
          (document.body.textContent ?? "").trim().slice(0, 420),
          html,
          a.published,
          Date.now(),
          Number(a.favorite),
        )
      if (!matched)
        this.db
          .prepare("INSERT OR REPLACE INTO archived_names VALUES(?,?)")
          .run(feedId, a.source.slice(0, 200))
    } else if (a.favorite) this.db.prepare("UPDATE items SET star=1 WHERE id=?").run(id)
    this.db.prepare("INSERT OR REPLACE INTO article_aliases VALUES(?,?)").run(a.remoteId, id)
    return { id, added: !existing }
  }

  private importOpml({ xml, selected }: Extract<DeviceRequest, { type: "opml" }>): DeviceResult {
    const known = this.db
      .prepare("SELECT endpoint,title FROM sources")
      .all()
      .map((row) => ({
        url: new URL(this.protector.decryptString(Buffer.from(row.endpoint as Uint8Array))),
        title: String(row.title ?? ""),
      }))
    let parsed
    try {
      parsed = parseOpml(xml, known, sourceURL)
    } catch {
      return { error: "invalid" }
    }
    const { rows, urls } = parsed
    if (selected === undefined) return { opml: rows }
    if (
      !Array.isArray(selected) ||
      selected.length > rows.length ||
      selected.some((i) => !Number.isInteger(i) || i < 0 || i >= rows.length)
    )
      return { error: "invalid" }

    // Recheck the current library at commit. Store even temporarily unreachable feeds,
    // then let the regular refresh queue do the network work after the transaction.
    const indexes = new Set(selected)
    const insert = this.db.prepare(
      "INSERT INTO sources(id,endpoint,home,title,view,checked,failed,due,etag,modified) VALUES (?,?,?,?,0,0,0,?,'','') ON CONFLICT(id) DO NOTHING",
    )
    const health = this.db.prepare("INSERT INTO feed_health(feed) VALUES (?)")
    const meta = this.db.prepare(
      "INSERT INTO source_meta(sourceId,category,siteHost) VALUES (?,?,?)",
    )
    const assign = this.db.prepare(
      "INSERT INTO smart_folders(source,folder,topic,position,manual) VALUES(?,?,'',?,1)",
    )
    const positions = new Map(
      this.db
        .prepare("SELECT folder,min(position) AS pos FROM smart_folders GROUP BY folder")
        .all()
        .map((r) => [String(r.folder), Number(r.pos)] as const),
    )
    let next =
      Number(
        this.db.prepare("SELECT coalesce(max(position),-1) AS pos FROM smart_folders").get()?.pos,
      ) + 1
    let imported = 0
    const now = Date.now()
    this.atomic(() => {
      for (const [index, row] of rows.entries()) {
        if (!indexes.has(index) || (row.status !== "new" && row.status !== "possible")) continue
        const url = urls[index]!
        const id = feedKey(url)
        const home = url.protocol === "rsshub:" ? "rsshub://" + url.hostname : url.origin
        if (
          !insert.run(id, this.protector.encryptString(url.href), home, row.title, now + imported)
            .changes
        )
          continue
        health.run(id)
        meta.run(id, row.folder || null, url.hostname)
        if (row.folder) {
          if (!positions.has(row.folder)) positions.set(row.folder, next++)
          assign.run(id, row.folder, positions.get(row.folder)!)
        }
        imported++
      }
    })
    if (imported) this.notify()
    return { imported }
  }

  private async searchHidden(query: string): Promise<DeviceResult> {
    if (typeof query !== "string" || !query.trim() || query.length > 200)
      return { error: "invalid" }
    const needle = query.trim().toLowerCase()
    const matchingIds: string[] = []
    // Read local text in bounded batches. No HTML or private article text crosses IPC for search.
    const page = this.db.prepare(
      "SELECT rowid,id,coalesce(nullif(body,''),description,'') AS text FROM items WHERE rowid>? AND hiddenAt IS NOT NULL ORDER BY rowid LIMIT 32",
    )
    let cursor = 0
    while (!this.abort.signal.aborted) {
      const rows = page.all(cursor)
      for (const row of rows) {
        cursor = Number(row.rowid)
        const text = String(row.text)
          .replace(/<[^<>]*>/gu, " ")
          .replace(
            /&(?:nbsp|amp|lt|gt|quot|#39);/gu,
            (entity) =>
              ({
                "&nbsp;": " ",
                "&amp;": "&",
                "&lt;": "<",
                "&gt;": ">",
                "&quot;": '"',
                "&#39;": "'",
              })[entity] ?? entity,
          )
          .replace(/\s+/gu, " ")
          .toLowerCase()
        if (text.includes(needle)) matchingIds.push(String(row.id))
      }
      if (rows.length < 32) break
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    return { matchingIds }
  }

  private manageHidden(req: Extract<DeviceRequest, { type: "manageHidden" }>): DeviceResult {
    if (
      (req.action !== "delete" && req.action !== "restore") ||
      !Array.isArray(req.targets) ||
      !req.targets.length ||
      req.targets.some(
        (x) =>
          !x ||
          typeof x.id !== "string" ||
          !Number.isSafeInteger(x.hiddenAt) ||
          (x.star !== 0 && x.star !== 1),
      )
    )
      return { error: "invalid" }
    // Recheck visibility and the favorite flag inside the transaction, even after confirmation.
    const restore = this.db.prepare("UPDATE items SET hiddenAt=NULL WHERE id=? AND hiddenAt=?")
    const remove = this.db.prepare(
      "DELETE FROM items WHERE id=? AND hiddenAt=? AND star=? AND (star=0 OR ?)",
    )
    const remember = this.db.prepare("INSERT OR IGNORE INTO removed_items(id) VALUES(?)")
    const aliases = this.db.prepare("SELECT remote FROM article_aliases WHERE item=?")
    const unlink = this.db.prepare("DELETE FROM article_aliases WHERE item=?")
    const clear = this.db.prepare("DELETE FROM device_matches WHERE item=?")
    let changed = 0
    this.atomic(() => {
      for (const { id, hiddenAt, star } of req.targets) {
        if (req.action === "restore") {
          changed += Number(restore.run(id, hiddenAt).changes)
          continue
        }
        if (!remove.run(id, hiddenAt, star, Number(req.includeStarred === true)).changes) continue
        // Keep only opaque IDs so the next feed refresh or history import cannot undo deletion.
        this.photos.forget(id)
        remember.run(id)
        for (const { remote } of aliases.all(id)) {
          remember.run("rss-cache-" + createHash("sha256").update(String(remote)).digest("hex"))
        }
        unlink.run(id)
        clear.run(id)
        changed++
      }
    })
    if (changed) this.notify()
    return { changed }
  }

  private async loadFullText(id: string): Promise<DeviceResult> {
    // Use only the original link saved on this article. Reuse the public clip
    // downloader, including its redirect checks, timeouts and HTML allowlist.
    const row = this.db.prepare("SELECT url,body,fullText FROM items WHERE id=?").get(id)
    if (!row?.url) return { error: "invalid" }
    if (row.fullText) return { body: String(row.body) }

    const { document } = parseHTML("<html><body></body></html>")
    const textOf = (html: string) => {
      document.body.innerHTML = html
      return (document.body.textContent ?? "").replace(/\s+/g, " ").trim()
    }
    const previous = textOf(String(row.body ?? ""))
    const minLength = Math.max(80, previous.length + 30)
    const { clip, reason } = await previewClip(
      String(row.url),
      this.download,
      (url) => publicHost(url, true),
      this.abort.signal,
      { articleOnly: true, minLength, render: this.renderArticle },
    )
    if (!clip || this.abort.signal.aborted) return { error: "failed", reason }
    const text = textOf(clip.content)
    if (text.length < minLength) return { error: "failed", reason: "empty" }

    // A refresh, removal or clip may have changed the article while we were fetching it.
    const saved = this.db
      .prepare(
        "UPDATE items SET body=?,description=?,fullText=1 WHERE id=? AND url=? AND body IS ? AND fullText=0 RETURNING star",
      )
      .get(clip.content, text.slice(0, 420), id, row.url, row.body ?? null)
    if (!saved) return { error: "retry" }
    if (saved.star && clip.imageCount) this.photos.schedule()
    this.notify()
    return { body: clip.content }
  }

  handle(req: DeviceRequest): Promise<DeviceResult> {
    if (req.type === "loadFullText") {
      if (typeof req.id !== "string" || !req.id.startsWith("rss-"))
        return Promise.resolve({ error: "invalid" })
      const key = `fullText:${req.id}`
      const pending = this.active.get(key)
      if (pending) return pending
      const task = this.loadFullText(req.id).finally(() => this.active.delete(key))
      this.active.set(key, task)
      return task
    }
    if (req.type === "searchHidden") return this.searchHidden(req.query)
    if (req.type === "manageHidden") return Promise.resolve(this.manageHidden(req))
    if (req.type === "previewHidden") {
      const row =
        typeof req.id === "string" &&
        this.db.prepare("SELECT url FROM items WHERE id=? AND hiddenAt IS NOT NULL").get(req.id)
      if (!row) return Promise.resolve({ error: "invalid" })
      return Promise.resolve({ body: this.htmlBody(req.id), address: String(row.url ?? "") })
    }
    if (req.type === "cancelClip") {
      this.clipRequests.get(req.ticket)?.abort()
      return Promise.resolve({})
    }
    if (req.type === "clipWeb") {
      const controller = new AbortController()
      const ticket = req.ticket
      if (ticket) this.clipRequests.set(ticket, controller)
      return previewClip(
        req.url,
        this.download,
        (url) => publicHost(url, true),
        AbortSignal.any([this.abort.signal, controller.signal]),
        { paste: req.paste, render: this.renderArticle },
      )
        .then((result) => {
          if (controller.signal.aborted || this.abort.signal.aborted) return { canceled: true }
          if (result.clip) {
            const found = this.findClip(result.clip.url)
            result.alreadySaved = !!found?.star && found.clipTitle != null
            if (found?.clipTitle != null) {
              result.id = String(found.id)
              result.clipTitle = String(found.clipTitle)
            }
          }
          return result
        })
        .finally(() => {
          if (ticket) this.clipRequests.delete(ticket)
        })
    }
    if (req.type === "clipPhotos") {
      if (
        typeof req.id !== "string" ||
        !req.id.startsWith("rss-") ||
        !["status", "retry", "cancel"].includes(req.action)
      )
        return Promise.resolve({ error: "invalid" })
      const progress = this.photos.status(req.id, req.action)
      return Promise.resolve(progress ? { progress } : { error: "invalid" })
    }
    if (req.type === "saveClip") return this.saveClip(req.article, req.clipTitle)
    if (req.type === "renameClip") {
      if (
        typeof req.id !== "string" ||
        typeof req.title !== "string" ||
        req.title.length > CLIP_TITLE_LIMIT ||
        !this.db
          .prepare("UPDATE items SET clipTitle=? WHERE id=? AND star>0 AND clipTitle IS NOT NULL")
          .run(req.title.trim(), req.id).changes
      )
        return Promise.resolve({ error: "invalid" })
      this.notify()
      return Promise.resolve({ id: req.id })
    }
    if (req.type === "opml") return Promise.resolve(this.importOpml(req))
    if (req.type === "saveArticle") {
      let result: DeviceResult = {}
      this.atomic(() => {
        result = this.saveArticle(req.article)
      })
      if (req.article.favorite) this.photos.schedule()
      return Promise.resolve(result)
    }
    if (req.type === "folder") return Promise.resolve(this.changeFolder(req))
    if (req.type === "renameFeed") {
      if (
        typeof req.title !== "string" ||
        !req.title.trim() ||
        req.title.length > 200 ||
        !this.db.prepare("UPDATE sources SET title=? WHERE id=?").run(req.title.trim(), req.id)
          .changes
      )
        return Promise.resolve({ error: "invalid" })
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "feedAddress") {
      const row = this.db.prepare("SELECT endpoint FROM sources WHERE id=?").get(req.id)
      if (!(row?.endpoint instanceof Uint8Array)) return Promise.resolve({ error: "invalid" })
      return Promise.resolve({ address: this.protector.decryptString(Buffer.from(row.endpoint)) })
    }
    if (req.type === "hideEntry") {
      if (typeof req.id !== "string" || typeof req.hidden !== "boolean")
        return Promise.resolve({ error: "invalid" })
      const result = this.db
        .prepare("UPDATE items SET hiddenAt=? WHERE id=?")
        .run(req.hidden ? Date.now() : null, req.id)
      if (!result.changes) return Promise.resolve({ error: "invalid" })
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "moveFeed") {
      if (typeof req.id !== "string" || typeof req.folder !== "string")
        return Promise.resolve({ error: "invalid" })
      const source = this.db
        .prepare(
          "SELECT sf.folder, sources.checked FROM sources LEFT JOIN smart_folders sf ON sf.source=id WHERE id=?",
        )
        .get(req.id)
      if (!source) return Promise.resolve({ error: "invalid" })
      // A late model reply must not override a manual move (including back to
      // unclassified), a full reorganization, or a new subscription to the same URL.
      const auto = req.autoChecked !== undefined
      if (auto && (!req.folder || source.folder !== null || source.checked !== req.autoChecked))
        return Promise.resolve({ changed: 0 })
      if ((source.folder ?? "") === req.folder) return Promise.resolve({})
      const target = this.db
        .prepare("SELECT position FROM smart_folders WHERE folder=? ORDER BY position LIMIT 1")
        .get(req.folder)
      if (
        req.folder &&
        !target &&
        !this.db.prepare("SELECT 1 FROM named_folders WHERE name=?").get(req.folder)
      )
        return Promise.resolve({ error: "invalid" })
      // Share the destination's position to keep the other folder colors and order stable.
      this.db
        .prepare(
          `INSERT INTO smart_folders(source,folder,topic,position,manual) VALUES(?,?,'',?,?)
         ON CONFLICT(source) DO UPDATE SET folder=excluded.folder,position=excluded.position,manual=excluded.manual`,
        )
        .run(req.id, req.folder, Number(target?.position ?? 0), Number(!auto && !!req.folder))
      this.notify()
      return Promise.resolve(auto ? { changed: 1 } : {})
    }
    if (req.type === "cancelFolderHints") {
      this.hintRequests.get(req.ticket)?.abort()
      return Promise.resolve({})
    }
    if (req.type === "folderHints") {
      if (!Array.isArray(req.ids) || !req.ticket || this.hintRequests.has(req.ticket))
        return Promise.resolve({ error: "invalid" })
      const wanted = new Set(req.ids)
      // Only look up saved origins. The encrypted endpoint never leaves the database.
      const sites = this.db
        .prepare("SELECT id,home FROM sources")
        .all()
        .filter(({ id }) => wanted.has(String(id)))
        .map(({ id, home }) => ({ id: String(id), home: String(home) }))
      const controller = new AbortController()
      this.hintRequests.set(req.ticket, controller)
      return collectFolderHints(
        sites,
        this.download,
        (u) => publicHost(u, true),
        AbortSignal.any([this.abort.signal, controller.signal]),
      )
        .then((folderHints) => ({ folderHints }))
        .finally(() => this.hintRequests.delete(req.ticket))
    }
    if (req.type === "organize") {
      const ids = new Set(
        this.db
          .prepare("SELECT id FROM sources")
          .all()
          .map((r) => String(r.id)),
      )
      const valid = (v: string, max: number) =>
        typeof v === "string" && v.length <= max && v.trim() === v && !/\p{Cc}/u.test(v)
      if (
        (req.pruneFolders !== undefined &&
          (!Array.isArray(req.pruneFolders) ||
            req.pruneFolders.some((name) => !valid(name, 48)))) ||
        !Array.isArray(req.assignments) ||
        !ids.size ||
        req.assignments.length !== ids.size ||
        !req.assignments.every(
          (a) => a && ids.delete(a.id) && valid(a.folder, 48) && valid(a.topic, 200),
        )
      )
        return Promise.resolve({ error: "invalid" })
      this.atomic(() => {
        const put = this.db.prepare(
          "INSERT OR REPLACE INTO smart_folders(source,folder,topic,position,manual) VALUES(?,?,?,?,?)",
        )
        req.assignments.forEach((a, index) =>
          put.run(a.id, a.folder, a.topic, index, Number(!!a.folder && a.manual === true)),
        )
        // Only prune names from the confirmed preview. Manual adjustments keep empty folders.
        if (req.pruneFolders?.length) {
          const used = new Set(req.assignments.map((a) => a.folder))
          const remove = this.db.prepare("DELETE FROM named_folders WHERE name=?")
          for (const name of req.pruneFolders) if (!used.has(name)) remove.run(name)
        }
      })
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "rules")
      return Promise.resolve(this.rulesReadable ? { rules: this.readRules() } : { error: "failed" })
    if (req.type === "saveRules") return Promise.resolve(this.saveRules(req.rules))
    if (req.type === "recent") return Promise.resolve(this.recent())
    if (req.type === "list") return Promise.resolve({ data: this.snapshot() })
    if (req.type === "job") {
      const row = this.db
        .prepare(
          `SELECT id,title,body,max(summary) AS summary,max(translation) AS translation FROM items
        JOIN device_matches ON item=id WHERE id=? AND hiddenAt IS NULL AND feedId IN (SELECT id FROM sources) GROUP BY id
        HAVING max(blocked)=0 AND (max(summary) OR max(translation))`,
        )
        .get(req.id)
      if (!row) return Promise.resolve({})
      return Promise.resolve({
        body: String(row.body),
        job: {
          id: req.id,
          title: String(row.title),
          summary: Number(row.summary),
          translation: Number(row.translation),
        },
      })
    }
    if (req.type === "body")
      return Promise.resolve({
        body: String(this.db.prepare("SELECT body FROM items WHERE id=?").get(req.id)?.body ?? ""),
      })
    if (req.type === "read" || req.type === "star") {
      const update = this.db.prepare(`UPDATE items SET ${req.type}=? WHERE id=?`)
      this.atomic(() => {
        for (const id of req.ids) update.run(Number(req.value), id)
      })
      if (req.type === "star" && req.value) this.photos.schedule()
      if (req.type === "star" && !req.value) for (const id of req.ids) this.photos.forget(id)
      return Promise.resolve({})
    }
    if (req.type === "archive" || req.type === "archivePreview") return this.archiveSettings(req)
    if (req.type === "discover") {
      const seed = wechatArticle(req.url)
      if (seed && this.wechat)
        return this.wechat.discover(
          seed,
          this.abort.signal,
          (url, tag) =>
            !!this.db
              .prepare(
                "SELECT 1 FROM sources WHERE id=? OR (home='https://mp.weixin.qq.com' AND etag=?)",
              )
              .get(feedKey(url), tag ?? null),
        )
      return discoverLocal(
        req.url,
        this.download,
        this.abort.signal,
        (url) => !!this.db.prepare("SELECT id FROM sources WHERE id=?").get(feedKey(url)),
      )
    }
    if (req.type === "probe") return this.probe(req.url, req.publicOnly)
    if (req.type === "setFollowLevel" || req.type === "priorityAlerts") {
      if (
        typeof req.id !== "string" ||
        (req.type === "setFollowLevel"
          ? !["normal", "priority", "occasional"].includes(req.level)
          : typeof req.enabled !== "boolean")
      )
        return Promise.resolve({ error: "invalid" })
      const { changes } =
        req.type === "setFollowLevel"
          ? this.db
              .prepare(
                `UPDATE feed_health SET followLevel=?,
            priorityAlerts=CASE WHEN ?='priority' THEN priorityAlerts ELSE 0 END WHERE feed=?`,
              )
              .run(req.level, req.level, req.id)
          : this.db
              .prepare(
                "UPDATE feed_health SET priorityAlerts=? WHERE feed=? AND followLevel='priority'",
              )
              .run(Number(req.enabled), req.id)
      if (!changes) return Promise.resolve({ error: "invalid" })
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "pause") {
      this.db
        .prepare("UPDATE feed_health SET paused=? WHERE feed=?")
        .run(Number(req.paused), req.id)
      if (req.paused) this.controllers.get(req.id)?.abort()
      if (!req.paused)
        this.db.prepare("UPDATE sources SET due=? WHERE id=?").run(Date.now(), req.id)
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "replace") {
      if (this.active.has(req.id)) return Promise.resolve({ error: "busy" })
      try {
        return this.enqueue(req.id, undefined, webURL(req.url))
      } catch {
        return Promise.resolve({ error: "invalid" })
      }
    }
    if (req.type === "remove") {
      this.controllers.get(req.id)?.abort()
      this.db
        .prepare("INSERT OR REPLACE INTO archived_names SELECT id,title FROM sources WHERE id=?")
        .run(req.id)
      this.db.prepare("DELETE FROM sources WHERE id=?").run(req.id)
      this.notify()
      return Promise.resolve({})
    }
    if (req.type === "refresh") {
      const level = followFolderLevel(req.id) ?? null
      if (req.id && !level) return this.enqueue(req.id)
      const ids = this.db
        .prepare(
          `SELECT id FROM sources LEFT JOIN feed_health ON feed=id LEFT JOIN smart_folders sf ON sf.source=id
          WHERE coalesce(paused,0)=0 AND (? IS NULL OR coalesce(sf.folder,'')=?) AND (? IS NULL OR followLevel=?)`,
        )
        .all(req.folder ?? null, req.folder ?? null, level, level)
      return Promise.all(ids.map((row) => this.enqueue(String(row.id)))).then(
        (results) => results.find((v) => v.error) ?? {},
      )
    }
    if (req.type !== "add") return Promise.resolve({ error: "invalid" })
    const url = wechatArticle(req.url) ?? sourceURL(req.url)
    if (!url) return Promise.resolve({ error: "route" })
    const id = `rss-f${createHash("sha256").update(url.href).digest("hex")}`
    return this.enqueue(id, { url, title: req.title?.trim().slice(0, 200), view: req.view ?? 0 })
  }

  private archiveSettings(
    req: Extract<DeviceRequest, { type: "archive" | "archivePreview" }>,
  ): Promise<DeviceResult> {
    const { id, path } = req
    const row = this.db.prepare("SELECT home FROM sources WHERE id=?").get(id)
    if (!row) return Promise.resolve({ error: "failed" })
    if (req.type === "archive" && path === null) {
      this.db.prepare("DELETE FROM web_archives WHERE source=?").run(id)
      this.notify()
      return Promise.resolve({})
    }
    if (!path) return Promise.resolve({ error: "invalid" })
    let url: URL
    try {
      url = archiveURL(String(row.home), path)
    } catch {
      return Promise.resolve({ error: "invalid", reason: "format" })
    }
    if (req.type === "archivePreview") {
      return fetchArchive(this.download, url, this.abort.signal)
        .then((entries) => {
          const first = entries[0]!
          return {
            preview: {
              title: url.pathname,
              count: entries.length,
              latest: Date.parse(`${first.date}T00:00:00`),
              first: first.title,
            },
          }
        })
        .catch((err): DeviceResult => ({ error: "invalid", reason: reason(err) }))
    }
    if (this.active.has(id)) return Promise.resolve({ error: "busy" })
    this.atomic(() => {
      this.db
        .prepare("INSERT OR REPLACE INTO web_archives(source,path) VALUES(?,?)")
        .run(id, url.pathname)
      this.db.prepare("UPDATE sources SET due=? WHERE id=?").run(Date.now(), id)
    })
    this.notify()
    return Promise.resolve({ id })
  }

  private knownLinks(id: string) {
    return new Map(
      this.db
        .prepare("SELECT url,id FROM items WHERE feedId=? AND url<>''")
        .all(id)
        .map((row) => [canonicalLink(String(row.url)), String(row.id)]),
    )
  }

  private async backfill(id: string, signal: AbortSignal) {
    const row = this.db
      .prepare(
        "SELECT path,home,title,endpoint,web_archives.checked AS lastScan FROM web_archives JOIN sources ON source=id JOIN feed_health ON feed=id WHERE id=? AND paused=0",
      )
      .get(id)
    if (!row) return
    const path = String(row.path)
    const current = () =>
      !signal.aborted &&
      !!this.db.prepare("SELECT 1 FROM web_archives WHERE source=? AND path=?").get(id, path)
    const items: LocalArticle[] = []
    let failure: string | null = null
    let latest = 0
    const limited = AbortSignal.any([signal, AbortSignal.timeout(30000)])
    try {
      const target = archiveURL(String(row.home), path)
      const entries = await fetchArchive(this.download, target, limited)
      if (!current()) return
      const known = this.knownLinks(id)
      let attempts = 0
      for (const entry of entries) {
        if (known.has(canonicalLink(entry.url))) {
          latest = Math.max(latest, Date.parse(`${entry.date}T00:00:00`))
          continue
        }
        if (attempts >= 3) continue
        attempts++
        try {
          const post = await fetchPost(this.download, entry, id, limited)
          if (!current()) return
          items.push(post)
          latest = Math.max(latest, post.published)
        } catch (err) {
          if (!current()) return
          if (err instanceof FeedBackoff || limited.aborted) throw err
          failure = reason(err)
        }
      }
    } catch (err) {
      if (!current()) return
      failure = reason(err)
      if (err instanceof FeedBackoff)
        this.db.prepare("INSERT OR REPLACE INTO cooldown VALUES(?,?)").run(row.home!, err.until)
    }
    if (!current()) return
    const batch = { ai: [] as string[], alerts: [] as string[] }
    this.atomic(() => {
      if (items.length) {
        const endpoint = new URL(
          this.protector.decryptString(Buffer.from(row.endpoint as Uint8Array)),
        )
        this.saveArticles(id, items, String(row.title), endpoint, !!row.lastScan, batch)
      }
      this.db
        .prepare(
          "UPDATE web_archives SET checked=?, added=?, reason=?, latest=max(coalesce(latest,0),?) WHERE source=?",
        )
        .run(Date.now(), items.length, failure, latest, id)
    })
    this.notify(batch)
  }

  private saveArticles(
    key: string,
    articles: LocalArticle[],
    name: string,
    url: URL,
    dispatch: boolean,
    batch: { alerts: string[]; ai: string[] },
    previousUrls?: Map<string, string>,
  ) {
    const home = url.origin,
      now = Date.now()
    const known =
      url.protocol === "rsshub:" ||
      this.db
        .prepare(
          "SELECT 1 FROM web_archives WHERE source=? UNION SELECT 1 FROM items WHERE feedId=? AND id LIKE 'rss-cache-%' LIMIT 1",
        )
        .get(key, key)
        ? this.knownLinks(key)
        : undefined
    const save = this.db
      .prepare(`INSERT INTO items(id,feedId,title,url,description,body,published,added) VALUES(?,?,?,?,?,?,?,?)
 ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,description=excluded.description,body=excluded.body WHERE items.star=0 AND items.fullText=0`)
    const { alerts, ai } = batch
    const priorityAlerts =
      dispatch &&
      !!this.db
        .prepare(
          "SELECT 1 FROM feed_health WHERE feed=? AND followLevel='priority' AND priorityAlerts=1",
        )
        .get(key)
    const exists = this.db.prepare("SELECT 1 FROM items WHERE id=?")
    const removed = this.db.prepare("SELECT 1 FROM removed_items WHERE id=?")
    const storeMatch = this.db.prepare("INSERT OR IGNORE INTO device_matches VALUES(?,?,?,?,?)")
    const mark = this.db.prepare("UPDATE items SET star=?,read=? WHERE id=?")
    for (const item of articles) {
      if (
        item.url &&
        known?.has(canonicalLink(item.url)) &&
        known.get(canonicalLink(item.url)) !== `rss-e${item.id}`
      )
        continue
      const itemId = `rss-e${item.id}`
      if (removed.get(itemId)) continue
      if (previousUrls && item.url && !exists.get(itemId)) {
        const prior = previousUrls.get(item.url)
        if (prior) {
          previousUrls.delete(item.url)
          this.db.prepare("UPDATE items SET id=? WHERE id=?").run(itemId, prior)
          this.db.prepare("UPDATE device_matches SET item=? WHERE item=?").run(itemId, prior)
        }
      }
      const fresh = (priorityAlerts || this.rules.keys.size) && !exists.get(itemId)
      save.run(
        `rss-e${item.id}`,
        key,
        item.title || name,
        item.url,
        item.body.slice(0, 420),
        toHtml(item),
        item.published,
        now,
      )
      if (!fresh) continue
      const fields = {
        title: name,
        site_url: home,
        feed_url: url.href,
        entry_title: item.title || name,
        entry_url: item.url,
        entry_content: item.body,
        entry_author: item.author ?? "",
      }
      const hits = this.rules.match(fields)
      if (!hits.length) {
        if (priorityAlerts) alerts.push(item.title || name)
        continue
      }
      for (const { key: rule, result } of hits) {
        storeMatch.run(
          itemId,
          rule,
          Number(!!result.block),
          Number(!!result.summary),
          Number(!!result.translation),
        )
      }
      if (hits.some((h) => h.result.block)) continue
      const muted = hits.some((h) => h.result.silence)
      mark.run(Number(hits.some((h) => h.result.star)), Number(muted), itemId)
      if (hits.some((h) => h.result.star)) this.photos.schedule()
      // Initial imports never send article text or generate a burst of notifications.
      if (dispatch) {
        if (!muted && (priorityAlerts || hits.some((h) => h.result.newEntryNotification)))
          alerts.push(item.title || name)
        if (hits.some((h) => h.result.summary || h.result.translation)) ai.push(itemId)
      }
    }
  }
  private async probe(input: string, publicOnly = false): Promise<DeviceResult> {
    try {
      const url = webURL(input)
      if (this.db.prepare("SELECT id FROM sources WHERE id=?").get(feedKey(url)))
        return { error: "duplicate" }
      if (publicOnly && !(await publicHost(url))) return { error: "invalid" }
      const data = await this.download(
        url.href,
        {
          Accept:
            "application/rss+xml, application/atom+xml, application/xml, application/feed+json, */*",
        },
        publicOnly
          ? AbortSignal.any([this.abort.signal, AbortSignal.timeout(8000)])
          : this.abort.signal,
      )
      if (data.status !== 200) return { error: "invalid" }
      const { title, articles, latest } = parseFeed(data.text, data.base, feedKey(url), Date.now())
      if (!articles.length) throw new Error("empty")
      return {
        preview: {
          title: title || url.hostname,
          count: articles.length,
          latest,
          first: articles[0]!.title,
        },
      }
    } catch (error) {
      return { error: "invalid", reason: reason(error) }
    }
  }
  private atomic(run: () => void) {
    this.db.exec("BEGIN IMMEDIATE")
    try {
      run()
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }
  }
  tick() {
    const row = this.db
      .prepare(
        "SELECT id FROM sources LEFT JOIN feed_health ON feed=id WHERE coalesce(paused,0)=0 AND due<=? ORDER BY due LIMIT 1",
      )
      .get(Date.now())
    if (row) void this.enqueue(String(row.id))
  }
  private enqueue(id: string, add?: { url: URL; title?: string; view: number }, replacement?: URL) {
    const existing = this.active.get(id)
    if (existing) return add ? existing.then((r) => ({ ...r, added: false })) : existing
    const controller = new AbortController()
    this.controllers.set(id, controller)
    const { signal } = controller
    const task = this.queue
      .then(async (): Promise<DeviceResult> => {
        if (signal.aborted) return {}
        const row = this.db
          .prepare(
            "SELECT sources.*,hubFeedId FROM sources LEFT JOIN source_meta ON sourceId=id WHERE id=?",
          )
          .get(id) as Source | undefined
        if (row && add) return { id }
        if (
          row &&
          !replacement &&
          this.db.prepare("SELECT 1 FROM feed_health WHERE feed=? AND paused=1").get(id)
        )
          return {}
        if (!row && !add) return replacement ? { error: "failed" } : {}
        if (
          replacement &&
          this.db.prepare("SELECT id FROM sources WHERE id=?").get(feedKey(replacement))
        )
          return { error: "duplicate" }
        // An imported RSSHub feed can be read by its public ID without forwarding a nested URL.
        const knownId = row?.hubFeedId && /^\d+$/.test(row.hubFeedId) ? row.hubFeedId : undefined
        const endpoint = row ? this.protector.decryptString(Buffer.from(row.endpoint)) : ""
        const url =
          replacement ??
          add?.url ??
          (knownId && endpoint.startsWith("rsshub://") ? new URL(endpoint) : sourceURL(endpoint))
        if (!url) return { error: "route" }
        const hub = url.protocol === "rsshub:"
        const album = wechatArticle(url.href)
        const interval = album ? 3 * hour : hour
        const home = hub ? `rsshub://${url.hostname}` : url.origin
        const cooldownKey = hub ? "rsshub:" : home
        const headers: Record<string, string> = {
          Accept:
            "application/rss+xml, application/atom+xml, application/xml, application/feed+json, */*",
        }
        if (!replacement && row?.etag) headers["If-None-Match"] = row.etag
        if (!replacement && row?.modified) headers["If-Modified-Since"] = row.modified
        try {
          const until = Number(
            this.db.prepare("SELECT until FROM cooldown WHERE home=?").get(cooldownKey)?.until ?? 0,
          )
          if (until > Date.now()) throw new FeedBackoff(429, until)
          if (hub && !this.readHub) throw new Error("hub")
          let result =
            album && this.wechat
              ? await this.wechat.load(album, signal, !!add)
              : hub
                ? await this.readHub!(url.href, signal, knownId)
                : await this.download(url.href, headers, signal)
          if (signal.aborted) return {}
          if (
            !hub &&
            result.status === 200 &&
            !album &&
            add &&
            /<html[\s>]/i.test(result.text.slice(0, 1500)) &&
            !/<(?:rss|feed|rdf:RDF)[\s>]/i.test(result.text.slice(0, 1500))
          ) {
            const { document } = parseHTML(result.text)
            const href = Array.from(document.querySelectorAll("link[rel~=alternate]"))
              .find((n) => /rss|atom|feed\+json/i.test(n.getAttribute("type") ?? ""))
              ?.getAttribute("href")
            if (!href) return { error: "invalid" }
            const link = webURL(href, result.base)
            if (link.origin !== home) return { error: "invalid" }
            const nextId = `rss-f${createHash("sha256").update(link.href).digest("hex")}`
            if (this.db.prepare("SELECT id FROM sources WHERE id=?").get(nextId))
              return { id: nextId }
            url.href = link.href
            result = await this.download(link.href, headers, signal)
          }
          if (
            signal.aborted ||
            (row && !this.db.prepare("SELECT id FROM sources WHERE id=?").get(id))
          )
            return {}
          const now = Date.now()
          if (result.status === 304) {
            if (!row || replacement) return { error: "invalid" }
            this.db.prepare("UPDATE feed_health SET failures=0,reason=NULL WHERE feed=?").run(id)
            this.db
              .prepare("UPDATE sources SET checked=?,failed=0,due=? WHERE id=?")
              .run(now, now + hour, id)
          } else {
            const key = `rss-f${createHash("sha256").update(url.href).digest("hex")}`
            if (album) {
              // The encryption-protected endpoint keeps the real seed for the next refresh.
              // The directory identity (not an HTTP validator) also deduplicates other seeds.
              if (
                row?.etag?.startsWith("wechat-album:") &&
                !replacement &&
                row.etag !== result.etag
              )
                throw new Error("wechatBlocked")
              const existingAlbum = this.db
                .prepare("SELECT id FROM sources WHERE home=? AND etag=? AND id<>?")
                .get(home, result.etag, key)
              if (existingAlbum)
                return add ? { id: String(existingAlbum.id) } : { error: "duplicate" }
            }
            const { title, articles, latest } = parseFeed(result.text, result.base, key, now)
            if ((hub || replacement) && !articles.length) throw new Error("empty")
            const name = row?.title || add?.title || title || url.hostname
            const batch = { alerts: [] as string[], ai: [] as string[] }
            const previousUrls = new Map<string, string>()
            if (replacement) {
              for (const entry of this.db
                .prepare("SELECT id,url FROM items WHERE feedId=? AND url<>''")
                .all(id)) {
                previousUrls.set(String(entry.url), String(entry.id))
              }
            }
            // The discovered URL can also be reached via a different website URL.
            if (add && this.db.prepare("SELECT 1 FROM sources WHERE id=?").get(key))
              return { id: key }
            this.atomic(() => {
              this.db
                .prepare(
                  `INSERT INTO sources VALUES (?,?,?,?,?,?,0,?,?,?) ON CONFLICT(id) DO UPDATE SET checked=excluded.checked,failed=0,due=excluded.due,etag=excluded.etag,modified=excluded.modified`,
                )
                .run(
                  key,
                  row && !replacement ? row.endpoint : this.protector.encryptString(url.href),
                  home,
                  name,
                  row?.view ?? add?.view ?? 0,
                  now,
                  now + interval,
                  result.etag,
                  result.modified,
                )
              if (replacement) {
                this.db
                  .prepare(
                    "INSERT INTO source_meta(sourceId,category,siteHost) VALUES(?,(SELECT category FROM source_meta WHERE sourceId=?),?)",
                  )
                  .run(key, id, url.hostname)
                this.db.prepare("UPDATE smart_folders SET source=? WHERE source=?").run(key, id)
                this.db.prepare("UPDATE items SET feedId=? WHERE feedId=?").run(key, id)
                this.db
                  .prepare(
                    "INSERT INTO feed_health(feed,paused,followLevel,priorityAlerts) SELECT ?,paused,followLevel,priorityAlerts FROM feed_health WHERE feed=?",
                  )
                  .run(key, id)
                this.db.prepare("DELETE FROM sources WHERE id=?").run(id)
              }
              this.db
                .prepare(
                  "INSERT INTO feed_health(feed,latest) VALUES(?,?) ON CONFLICT(feed) DO UPDATE SET failures=0,reason=NULL,latest=coalesce(excluded.latest,latest)",
                )
                .run(key, latest)
              this.db
                .prepare("INSERT OR REPLACE INTO feed_samples VALUES(?,?)")
                .run(key, articles.length)
              this.saveArticles(
                key,
                articles,
                name,
                url,
                !!row?.checked && !replacement,
                batch,
                replacement ? previousUrls : undefined,
              )
            })
            this.notify(batch)
            return add ? { id: key, added: true } : { id: key }
          }
          this.notify()
          return { id }
        } catch (error) {
          if (signal.aborted) return {}
          if (replacement) return { error: "invalid", reason: reason(error) }
          const backoff = error instanceof FeedBackoff
          const due = backoff ? error.until : Date.now() + (album ? interval : 900000)
          if (backoff)
            this.db.prepare("INSERT OR REPLACE INTO cooldown VALUES(?,?)").run(cooldownKey, due)
          this.db.prepare("UPDATE sources SET failed=1,due=? WHERE id=?").run(due, id)
          this.db
            .prepare("UPDATE feed_health SET failures=failures+1,reason=? WHERE feed=?")
            .run(reason(error, hub), id)
          this.notify()
          return {
            reason: album ? "wechatBlocked" : undefined,
            error: backoff
              ? "retry"
              : hub
                ? "hub"
                : error instanceof Error && error.message === "format"
                  ? "invalid"
                  : "failed",
          }
        }
      })
      .catch((): DeviceResult => ({ error: "failed" }))
      .then(async (result) => {
        if (!signal.aborted && !add && !replacement && result.error !== "retry") {
          await this.backfill(id, signal)
        }
        return result
      })
      .catch((): DeviceResult => ({ error: "failed" }))
      .finally(() => {
        this.active.delete(id)
        this.controllers.delete(id)
      })
    this.active.set(id, task)
    this.queue = task
    return task
  }
}
