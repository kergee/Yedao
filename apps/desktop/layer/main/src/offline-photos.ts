import { createHash } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"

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
  private active = new Map<string, Promise<boolean>>()
  private retry = new Map<string, number>()
  private timer?: ReturnType<typeof setTimeout>
  private stop = new AbortController()
  private jobs = 0
  constructor(
    private db: DatabaseSync,
    private changed: () => void,
    private load?: (url: string, stop: AbortSignal) => Promise<Buffer>,
  ) {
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
      void this.favorites(false).catch(() => {})
    }, 350)
  }
  favorites(force = true) {
    const urls = new Set<string>()
    const { document } = parseHTML("<html><body></body></html>")
    for (const row of this.db
      .prepare("SELECT body FROM items WHERE star>0 AND body LIKE '%<img%'")
      .iterate()) {
      document.body.innerHTML = String(row.body)
      for (const img of document.body.querySelectorAll("img[src]")) {
        const src = img.getAttribute("src")
        if (src) urls.add(src)
      }
    }
    return this.prepare([...urls], force)
  }
  async prepare(input: string[], force = true) {
    this.jobs++
    try {
      const urls = [...new Set(input)]
      let failed = 0,
        added = 0
      const has = this.db.prepare("SELECT 1 FROM offline_images WHERE url=?")
      const worker = async () => {
        while (urls.length && !this.stop.signal.aborted) {
          const src = urls.shift()!
          if (has.get(src)) continue
          if (!force && (this.retry.get(src) ?? 0) > Date.now()) {
            failed++
            continue
          }
          let task = this.active.get(src)
          if (!task) {
            task = this.download(src).finally(() => this.active.delete(src))
            this.active.set(src, task)
          }
          if (await task) added++
          else failed++
        }
      }
      await Promise.all(Array.from({ length: 4 }, worker))
      if (added && !this.stop.signal.aborted) this.changed()
      return { total: new Set(input).size, failed }
    } finally {
      this.jobs--
    }
  }
  private async download(src: string) {
    try {
      if (!this.load) throw new Error("unavailable")
      const data = await this.load(webURL(src).href, this.stop.signal)
      if (this.stop.signal.aborted) return false
      this.db
        .prepare("INSERT OR IGNORE INTO offline_images VALUES(?,?,?,?)")
        .run(imageKey(src), src, imageType(data), data)
      this.retry.delete(src)
      return true
    } catch {
      this.retry.set(src, Date.now() + 30 * 60 * 1000)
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
