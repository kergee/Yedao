import { createHash } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"

import type { PhotoProgress } from "@follow/shared/device-rss"
import { parseHTML } from "linkedom"

import { webURL } from "./rss-content"

const maxBytes = 24 * 1024 * 1024
export const imageKey = (url: string) => createHash("sha256").update(url).digest("hex")

export function imageType(b: Buffer) {
  if (b.length > maxBytes || b.length < 12) throw new Error("size")
  if (b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png"
  if (b.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg"
  if (/^GIF8[79]a/.test(b.toString("ascii", 0, 6))) return "image/gif"
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP")
    return "image/webp"
  if (/^ftypavi[fs]/.test(b.toString("ascii", 4, 12))) return "image/avif"
  throw new Error("format")
}

export function inlinePhoto(data: Buffer) {
  try {
    return `data:${imageType(data)};base64,${data.toString("base64")}`
  } catch {
    return undefined
  }
}

export async function fetchPhoto(
  input: string,
  allowed: (url: URL) => Promise<boolean>,
  fetcher: (url: string, options: RequestInit) => Promise<Response>,
  stop: AbortSignal,
) {
  let url = webURL(input)
  const signal = AbortSignal.any([stop, AbortSignal.timeout(30000)])
  for (let n = 0; n < 5; n++) {
    if (!(await allowed(url))) throw new Error("url")
    const response = await fetcher(url.href, {
      signal,
      credentials: "omit",
      redirect: "manual",
      referrerPolicy: "no-referrer",
      headers: { Accept: "image/webp,image/png,image/jpeg,image/gif,image/avif" },
    })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      const next = response.headers.get("location")
      if (!next) throw new Error("redirect")
      const dest = webURL(next, url.href)
      if (dest.protocol !== "https:" && dest.origin !== url.origin) throw new Error("redirect")
      url = dest
      continue
    }
    if (
      response.status !== 200 ||
      !response.body ||
      Number(response.headers.get("content-length")) > maxBytes
    ) {
      await response.body?.cancel()
      throw new Error("download")
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.length
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error("size")
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }
  throw new Error("redirect")
}

export class OfflinePhotos {
  private active = new Map<
    string,
    { control: AbortController; result: Promise<boolean>; users: number }
  >()
  private retry = new Map<string, number>()
  private timer?: ReturnType<typeof setTimeout>
  private stop = new AbortController()
  private jobs = 0
  constructor(
    private db: DatabaseSync,
    private changed: () => void,
    private load?: (url: string, stop: AbortSignal) => Promise<Buffer>,
  ) {
    db.exec("CREATE TABLE IF NOT EXISTS paused_photos(item TEXT PRIMARY KEY)")
    db.exec(
      "CREATE TABLE IF NOT EXISTS offline_images(id TEXT PRIMARY KEY,url TEXT UNIQUE NOT NULL,mime TEXT NOT NULL,data BLOB NOT NULL)",
    )
  }
  get busy() {
    return this.jobs > 0
  }
  close() {
    clearTimeout(this.timer)
    this.stop.abort()
    for (const task of this.active.values()) task.control.abort()
    this.background.clear()
  }
  index() {
    return Object.fromEntries(
      this.db
        .prepare("SELECT url,id FROM offline_images")
        .all()
        .map((row) => [String(row.url), `app://folo.is/offline-images/${String(row.id)}`]),
    )
  }
  embedded(src: string) {
    const row = this.db.prepare("SELECT data FROM offline_images WHERE url=?").get(src)
    if (!(row?.data instanceof Uint8Array)) return
    return inlinePhoto(Buffer.from(row.data))
  }
  response(id: string) {
    const row =
      /^[\da-f]{64}$/.test(id) &&
      this.db.prepare("SELECT mime,data FROM offline_images WHERE id=?").get(id)
    if (!row || !(row.data instanceof Uint8Array)) return new Response(null, { status: 404 })
    return new Response(new Uint8Array(row.data), {
      headers: {
        "Content-Type": String(row.mime),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'",
      },
    })
  }
  schedule() {
    if (!this.load || this.stop.signal.aborted) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      if (this.db.isTransaction) return this.schedule()
      for (const row of this.db
        .prepare(
          "SELECT id,body FROM items WHERE star>0 AND body LIKE '%<img%' AND id NOT IN (SELECT item FROM paused_photos)",
        )
        .all()) {
        const id = String(row.id)
        if (!this.background.has(id)) this.start(id, String(row.body), false)
      }
    }, 350)
  }
  private urls(body: string) {
    const { document } = parseHTML("<html><body></body></html>")
    document.body.innerHTML = body
    const urls = Array.from(document.body.querySelectorAll("img[src]"), (img) =>
      img.getAttribute("src")!,
    ).filter(Boolean)
    return [...new Set(urls)]
  }
  private missing(urls: string[]) {
    const has = this.db.prepare("SELECT 1 FROM offline_images WHERE url=?")
    return urls.filter((url) => !has.get(url))
  }
  private readonly background = new Map<
    string,
    { control: AbortController; progress: PhotoProgress }
  >()
  status(id: string, action: "status" | "retry" | "cancel"): PhotoProgress | undefined {
    const current = this.background.get(id)
    if (current && action !== "cancel") return { ...current.progress }
    const row = this.db.prepare("SELECT body,description FROM items WHERE id=? AND star>0").get(id)
    if (!row) return
    const body = String(row.body || row.description || "")
    if (action === "retry") return this.start(id, body)
    if (action === "cancel" && current) {
      this.db.prepare("INSERT OR IGNORE INTO paused_photos VALUES(?)").run(id)
      current.control.abort()
      this.background.delete(id)
    }
    const urls = this.urls(body)
    const missing = this.missing(urls).length
    const paused = !!this.db.prepare("SELECT 1 FROM paused_photos WHERE item=?").get(id)
    return {
      total: urls.length,
      saved: urls.length - missing,
      failed: paused ? 0 : missing,
      state: !missing ? "complete" : paused ? "canceled" : "failed",
    }
  }
  forget(id: string) {
    this.background.get(id)?.control.abort()
    this.background.delete(id)
    this.db.prepare("DELETE FROM paused_photos WHERE item=?").run(id)
  }
  start(id: string, body: string, force = true): PhotoProgress {
    const existing = this.background.get(id)
    if (existing) return { ...existing.progress }
    if (force) this.db.prepare("DELETE FROM paused_photos WHERE item=?").run(id)
    const urls = this.urls(body)
    const pending = this.missing(urls)
    const progress: PhotoProgress = {
      total: urls.length,
      saved: urls.length - pending.length,
      failed: 0,
      state: pending.length ? "running" : "complete",
    }
    if (!pending.length) return progress
    const control = new AbortController()
    const job = { control, progress }
    this.background.set(id, job)
    void this.prepare(pending, force, control.signal, (ok) => {
      if (ok) progress.saved++
      else progress.failed++
    })
      .catch(() => {})
      .finally(() => {
        if (this.background.get(id) === job) this.background.delete(id)
      })
    return { ...progress }
  }
  favorites() {
    const urls = new Set<string>()
    for (const row of this.db
      .prepare("SELECT body FROM items WHERE star>0 AND body LIKE '%<img%'")
      .iterate()) {
      for (const url of this.urls(String(row.body))) urls.add(url)
    }
    return this.prepare([...urls])
  }
  async prepare(
    input: string[],
    force = true,
    signal = this.stop.signal,
    step?: (ok: boolean) => void,
  ) {
    this.jobs++
    let added = 0
    try {
      const urls = [...new Set(input)]
      let failed = 0,
        next = 0
      const has = this.db.prepare("SELECT 1 FROM offline_images WHERE url=?")
      const worker = async () => {
        while (next < urls.length && !this.stop.signal.aborted && !signal.aborted) {
          const src = urls[next++]!
          if (has.get(src)) {
            step?.(true)
            continue
          }
          if (!force && (this.retry.get(src) ?? 0) > Date.now()) {
            failed++
            step?.(false)
            continue
          }
          const ok = await this.acquire(src, signal)
          if (ok) added++
          else failed++
          if (!signal.aborted) step?.(ok)
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, urls.length) }, worker))
      return { total: urls.length, failed }
    } finally {
      this.jobs--
      if (added && !this.stop.signal.aborted) this.changed()
    }
  }

  // Downloads are shared by clips, HTML export and printing. Only the last
  // consumer can stop an in-flight request, and all jobs share four slots.
  private slots = 0
  private waiting: Array<() => void> = []
  private async acquire(src: string, signal: AbortSignal) {
    let flight = this.active.get(src)
    if (!flight || flight.control.signal.aborted) {
      const control = new AbortController()
      const result = this.limited(src, control.signal).finally(() => {
        if (this.active.get(src)?.control === control) this.active.delete(src)
      })
      flight = { control, result, users: 0 }
      this.active.set(src, flight)
    }
    const task = flight
    task.users++
    const release = () => {
      if (--task.users === 0) task.control.abort()
    }
    signal.addEventListener("abort", release, { once: true })
    try {
      return await task.result
    } finally {
      signal.removeEventListener("abort", release)
      if (!signal.aborted) release()
    }
  }
  private async limited(src: string, signal: AbortSignal) {
    if (this.slots >= 4) await new Promise<void>((resolve) => this.waiting.push(resolve))
    else this.slots++
    try {
      if (signal.aborted || this.stop.signal.aborted) return false
      return await this.download(src, signal)
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.slots--
    }
  }
  private async download(src: string, signal: AbortSignal) {
    try {
      if (!this.load) throw new Error("unavailable")
      const data = await this.load(webURL(src).href, signal)
      if (this.stop.signal.aborted || signal.aborted) return false
      this.db
        .prepare("INSERT OR IGNORE INTO offline_images VALUES(?,?,?,?)")
        .run(imageKey(src), src, imageType(data), data)
      this.retry.delete(src)
      return true
    } catch {
      if (!signal.aborted) this.retry.set(src, Date.now() + 30 * 60 * 1000)
      return false
    }
  }
}

let serve: ((id: string) => Response) | undefined
export function registerPhotoReader(reader: (id: string) => Response) {
  serve = reader
}
export function readPhoto(id: string) {
  return serve?.(id) ?? new Response(null, { status: 404 })
}
