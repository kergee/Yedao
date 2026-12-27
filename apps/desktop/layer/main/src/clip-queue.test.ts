import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import { afterEach, expect, it, vi } from "vitest"

import { RssDatabase } from "./rss-db"
import { parseClip } from "./web-clip"

const folder = () => mkdtempSync(join(tmpdir(), "yedao-queue-"))
const dbs = new Set<RssDatabase>()
const roots = new Set<string>()
function fixture(load?: (url: string, stop: AbortSignal) => Promise<Buffer>) {
  const root = folder()
  roots.add(root)
  const path = join(root, "subscriptions.sqlite")
  const old = join(root, "byok-usage.sqlite")
  const open = () => {
    const db = new RssDatabase(
      path,
      { encryptString: (s) => Buffer.from(s), decryptString: (v) => v.toString() },
      () => {},
      undefined,
      undefined,
      load,
    )
    dbs.add(db)
    return db
  }
  const close = (db: RssDatabase) => {
    dbs.delete(db)
    db.close()
  }
  return { open, close, old, root, path }
}
afterEach(() => {
  for (const db of dbs) db.close()
  dbs.clear()
  for (const root of roots) rmSync(root, { recursive: true, force: true })
  roots.clear()
  vi.restoreAllMocks()
})

const image = Buffer.from("89504e470d0a1a0a00000000", "hex")
function article(count: number, id = "books") {
  const images = Array.from(
    { length: count },
    (_, i) => '<img src="https://static.example.org/' + i + '.png">',
  )
  const html =
    "<html><head><title>Library</title></head><body><article><p>" +
    "An example library shelf. ".repeat(25) +
    "</p>" +
    images.join("") +
    images[0] +
    "</article></body></html>"
  return parseClip(html, "https://example.org/" + id)
}
it("commits 507 covers immediately, cancels active requests, stays stopped after restart and only downloads gaps", async () => {
  const calls: string[] = []
  let hold = true
  let fail = true
  let running = 0,
    max = 0,
    aborted = 0
  const { open, close } = fixture(async (url, stop) => {
    calls.push(url)
    running++
    max = Math.max(max, running)
    try {
      if (hold && !url.endsWith("/0.png"))
        await new Promise<void>((_, reject) => {
          stop.addEventListener(
            "abort",
            () => {
              aborted++
              reject(new Error("cancel"))
            },
            { once: true },
          )
        })
      if (fail && url.endsWith("/100.png")) throw new Error("offline")
      return image
    } finally {
      running--
    }
  })
  const a = open()
  const clip = article(507)
  const result = await a.handle({ type: "saveClip", article: clip, clipTitle: "Books" })
  const id = result.id!
  expect(result.progress).toMatchObject({ state: "running", total: 507 })
  expect(a.htmlBody(id)).toContain("506.png")
  expect(a.htmlEntries()[0]?.title).toBe("Books")
  const query = { type: "clipPhotos" as const, id, action: "status" as const }
  await vi.waitFor(async () => expect((await a.handle(query)).progress?.saved).toBe(1))
  expect((await a.handle({ ...query, action: "cancel" })).progress).toMatchObject({
    state: "canceled",
    saved: 1,
  })
  await vi.waitFor(() => expect(a.photos.busy).toBe(false))
  expect(aborted).toBe(4)
  close(a)
  const b = open()
  hold = false
  await new Promise((resolve) => setTimeout(resolve, 420))
  expect((await b.handle(query)).progress).toMatchObject({ state: "canceled", saved: 1 })
  expect(calls).toHaveLength(5)
  await b.handle({ ...query, action: "retry" })
  await b.handle({ ...query, action: "retry" })
  await vi.waitFor(() => expect(b.photos.busy).toBe(false), { timeout: 5000 })
  expect((await b.handle(query)).progress).toEqual({
    state: "failed",
    total: 507,
    saved: 506,
    failed: 1,
  })
  const attempts = calls.length
  fail = false
  await b.handle({ ...query, action: "retry" })
  await vi.waitFor(() => expect(b.photos.busy).toBe(false))
  expect((await b.handle(query)).progress).toMatchObject({ state: "complete", saved: 507 })
  expect(calls.slice(attempts)).toEqual(["https://static.example.org/100.png"])
  expect(max).toBe(4)
  expect(calls.filter((s) => s.endsWith("/0.png"))).toHaveLength(1)
  expect(b.htmlEntries()).toHaveLength(1)
})
it("an export keeps its shared requests when the clip is canceled", async () => {
  let release!: () => void
  const hold = new Promise<void>((r) => {
    release = r
  })
  const load = vi.fn(async (_url: string, stop: AbortSignal) => {
    await hold
    if (stop.aborted) throw new Error("aborted")
    return image
  })
  const { open } = fixture(load)
  const db = open()
  const saved = await db.handle({ type: "saveClip", article: article(1) })
  const shared = db.photos.prepare(["https://static.example.org/0.png"])
  await db.handle({ type: "clipPhotos", id: saved.id!, action: "cancel" })
  release()
  expect(await shared).toEqual({ total: 1, failed: 0 })
  expect(load).toHaveBeenCalledTimes(1)
  expect(db.photos.status(saved.id!, "status")?.state).toBe("complete")
})
it("imports the legacy ledger once even if the legacy file reappears after commit", () => {
  const { open, close, root, old } = fixture()
  const legacy = new DatabaseSync(old)
  legacy.exec(`CREATE TABLE usage_daily(day,feature,model,calls,missing,unsplit,input,output,total,PRIMARY KEY(day,feature,model)) WITHOUT ROWID;
 INSERT INTO usage_daily VALUES(20261222,'chat','test',3,1,0,8,2,10)`)
  legacy.close()
  const a = open()
  expect(a.usage.read("all").rows).toMatchObject([{ calls: 3, total: 10 }])
  expect(existsSync(old)).toBe(false)
  const dir = join(root, "Backups")
  copyFileSync(join(dir, readdirSync(dir)[0]!), old)
  a.usage.record(
    "test",
    "chat",
    { input: 1, output: 2, total: 3, unsplit: 0 },
    new Date(2026, 11, 22),
  )
  close(a)
  const b = open()
  expect(b.usage.read("all").rows).toMatchObject([{ calls: 4, total: 13 }])
  expect(readdirSync(root).filter((f) => f.endsWith(".sqlite"))).toEqual(["subscriptions.sqlite"])
})
it("keeps an unreadable ledger for recovery without blocking normal favorites", () => {
  const { open, old } = fixture()
  writeFileSync(old, "damaged")
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const db = open()
  expect(db.usage.read("all").missed).toBe(true)
  expect(existsSync(old)).toBe(true)
  expect(db.snapshot().items).toEqual([])
})
