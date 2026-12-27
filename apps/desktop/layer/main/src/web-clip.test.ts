import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it, vi } from "vitest"

import { exportLibrary } from "./library-transfer"
import { RssDatabase } from "./rss-db"
import { downloadText } from "./rss-parser"
import { clipKey, parseClip, previewClip } from "./web-clip"

const url = "https://example.org/posts/42"
const html = `<!doctype html><html><head>
<title>Page</title><meta property="og:title" content="Local archive"><meta name="author" content="Ada">
<meta property="og:site_name" content="Demo"><meta property="article:published_time" content="2025-07-01T00:00:00Z">
</head><body><nav>unwanted nav</nav><article><h1>Local archive</h1><p>${"This is an actual test article with some readable content. ".repeat(14)}</p>
<img src="./figure.png" onerror="bad()" alt="diagram"><img src="https://localhost/track" width="1">
<a href="../ref">Reference</a><pre><code>const a = 3</code></pre><script>bad()</script></article></body></html>`
const protector = {
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (v: Buffer) => v.toString(),
}
const dbs: RssDatabase[] = []
function create(load?: () => Promise<Buffer>) {
  const db = new RssDatabase(":memory:", protector, () => {}, undefined, undefined, load)
  dbs.push(db)
  return db
}
afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
  vi.unstubAllGlobals()
})
describe("web clips", () => {
  it("previews a page, keeps article metadata, removes active markup, resolves links and does not subscribe", async () => {
    const download = vi.fn<typeof downloadText>().mockResolvedValue({
      status: 200,
      text: html,
      base: url,
      etag: "",
      modified: "",
      mime: "text/html",
    })
    const db = new RssDatabase(":memory:", protector, () => {}, download)
    dbs.push(db)
    const result = await db.handle({ type: "clipWeb", url })
    expect(result.clip).toMatchObject({
      source: "Demo",
      title: "Local archive",
      author: "Ada",
      imageCount: 1,
      published: Date.parse("2025-07-01T00:00:00Z"),
    })
    expect(result.clip?.content).toContain('src="https://example.org/posts/figure.png"')
    expect(result.clip?.content).toContain('href="https://example.org/ref"')
    expect(result.clip?.content).not.toMatch(/bad|onerror|unwanted nav|script|track/)
    expect(db.snapshot().feeds).toHaveLength(0)
    expect(db.snapshot().items).toHaveLength(0)
  })
  it("normalizes only tracking tags, trailing slash and fragment", () => {
    expect(clipKey(url + "/?utm_medium=mail&id=1#p")).toBe(url + "?id=1")
    expect(clipKey(url + "?id=2")).not.toBe(clipKey(url + "?id=1"))
  })
  it("keeps one local favorite and retries missing photos without rewriting an earlier clip", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(Buffer.from("89504e470d0a1a0a00000000", "hex"))
    const db = create(load)
    const clip = parseClip(html, url)
    const first = await db.handle({ type: "saveClip", article: clip })
    expect(first).toMatchObject({ added: true, stats: { total: 1, failed: 1 } })
    const second = await db.handle({
      type: "saveClip",
      article: { ...clip, title: "Another title", url: url + "/?utm_source=mail#p" },
    })
    expect(second).toMatchObject({
      added: false,
      alreadySaved: true,
      id: first.id,
      stats: { total: 1, failed: 0 },
    })
    expect(db.htmlEntries()).toMatchObject([{ author: "Ada", title: "Local archive" }])
    expect(db.snapshot().items).toMatchObject([{ star: 1, read: 1 }])
    expect(db.snapshot().feeds).toHaveLength(0)
    await db.handle({ type: "star", ids: [first.id!], value: false })
    expect(db.htmlEntries()).toHaveLength(0)
    await db.handle({ type: "saveClip", article: clip })
    expect(db.htmlEntries()).toHaveLength(1)
    expect(load).toHaveBeenCalledTimes(2)
  })
  it("stores a local alias independently from the original, restores it and guards non-clips", async () => {
    const db = create()
    const raw = (db as unknown as { db: DatabaseSync }).db
    raw
      .prepare(
        "INSERT INTO items(id,feedId,title,url,body,read,star) VALUES('rss-star','rss-original','Original',?,'<p>Saved</p>',0,1)",
      )
      .run(url + "?utm_medium=mail")
    const id = "rss-star"
    const rename = (title: string) => db.handle({ type: "renameClip", id, title })
    expect((await rename("No")).error).toBe("invalid")
    const article = parseClip(html, url)
    expect((await db.handle({ type: "saveClip", article, clipTitle: "x".repeat(201) })).error).toBe(
      "invalid",
    )
    expect(db.snapshot().items[0]?.clipTitle).toBeNull()
    expect(
      await db.handle({ type: "saveClip", article, clipTitle: "  Local title  " }),
    ).toMatchObject({ id, added: false, alreadySaved: false })
    expect(await db.handle({ type: "saveClip", article })).toMatchObject({ id, alreadySaved: true })
    expect(db.snapshot().items).toMatchObject([
      { id, title: "Original", clipTitle: "Local title", read: 0, star: 1, feedId: "rss-original" },
    ])
    expect(db.htmlEntries(undefined, "Clips")).toMatchObject([
      { id, title: "Local title", folder: "Clips" },
    ])
    expect((await rename("x".repeat(201))).error).toBe("invalid")
    expect(await rename("Edited")).toEqual({ id })
    expect(db.htmlEntries(id)[0]?.title).toBe("Edited")
    expect(await rename("  ")).toEqual({ id })
    expect(db.htmlEntries(id)[0]?.title).toBe("Original")
    expect(db.htmlBody(id)).toBe("<p>Saved</p>")
    await db.handle({ type: "star", ids: [id], value: false })
    expect((await rename("No")).error).toBe("invalid")
    expect(db.htmlEntries()).toHaveLength(0)
  })
  it("recognizes legacy stand-alone clips in existing libraries and 1.0.14 backups", () => {
    const folder = mkdtempSync(join(tmpdir(), "yedao-legacy-"))
    const path = join(folder, "old.sqlite")
    try {
      const legacy = new RssDatabase(path, protector, () => {})
      const raw = (legacy as unknown as { db: DatabaseSync }).db
      const backup = join(folder, "backup")
      try {
        raw.exec(
          "ALTER TABLE items DROP COLUMN fullText; ALTER TABLE items DROP COLUMN clipTitle; INSERT INTO items(id,title,star) VALUES('rss-clip-test','Old clip',1),('rss-regular','Ordinary',1)",
        )
        exportLibrary(raw, protector, backup, "test-data-14", [])
      } finally {
        legacy.close()
      }
      const copy = create()
      copy.migrate(
        { type: "migration", password: "test-data-14", restore: true, highlights: [] },
        backup,
        join(folder, "initial"),
      )
      const upgrade = new RssDatabase(path, protector, () => {})
      try {
        for (const db of [copy, upgrade]) {
          expect(db.snapshot().items.map((i) => [i.title, i.clipTitle])).toEqual([
            ["Old clip", ""],
            ["Ordinary", null],
          ])
        }
      } finally {
        upgrade.close()
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
  it("enriches a shorter unstarred item without changing its feed or read flag", async () => {
    const db = create()
    const raw = (db as unknown as { db: DatabaseSync }).db
    raw
      .prepare(
        "INSERT INTO items(id,feedId,url,body,read,star) VALUES('rss-existing','rss-original',?,'<p>Short</p>',0,0)",
      )
      .run(url + "?utm_source=reader")
    const result = await db.handle({ type: "saveClip", article: parseClip(html, url) })
    expect(result).toMatchObject({ id: "rss-existing", added: false, alreadySaved: false })
    expect(db.snapshot().items).toMatchObject([{ feedId: "rss-original", read: 0, star: 1 }])
    expect(db.htmlBody(result.id!)).toContain("actual test article")
  })
  it("checks redirects, rejects credential-bearing and internal URLs, never forwards a session", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: "https://127.0.0.1/private" } }),
      )
    vi.stubGlobal("fetch", fetch)
    const preview = (u: string) =>
      previewClip(
        u,
        downloadText,
        async (dest) => dest.hostname === "example.org",
        new AbortController().signal,
      )
    for (const u of [
      "file:///test",
      "https://user:pass@example.org/",
      "https://localhost/",
      "https://example.org/?token=abc",
    ])
      expect((await preview(u)).reason).toBe("invalid")
    expect(fetch).not.toHaveBeenCalled()
    expect((await preview(url)).reason).toBe("invalid")
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]![1]).toMatchObject({
      credentials: "omit",
      redirect: "manual",
      referrerPolicy: "no-referrer",
    })
  })
  it("reports feeds, empty pages and incompatible responses without creating a favorite", async () => {
    for (const [mime, text, reason] of [
      ["application/rss+xml", "<rss/>", "feed"],
      ["application/pdf", "abc", "format"],
      ["text/html", "<html><body></body></html>", "empty"],
    ] as const) {
      const download = vi
        .fn<typeof downloadText>()
        .mockResolvedValue({ status: 200, text, base: url, etag: "", modified: "", mime })
      const result = await previewClip(
        url,
        download,
        async () => true,
        new AbortController().signal,
      )
      expect(result.reason).toBe(reason)
      expect(result.clip).toBeUndefined()
    }
  })
  it("reads an archive without author, then round-trips the new format and metadata", async () => {
    const folder = mkdtempSync(join(tmpdir(), "yedao-clip-"))
    try {
      const source = create()
      const db = (source as unknown as { db: DatabaseSync }).db
      db.exec(
        "ALTER TABLE items DROP COLUMN fullText; ALTER TABLE items DROP COLUMN clipTitle; ALTER TABLE items DROP COLUMN author; INSERT INTO items(id,title,star) VALUES('rss-test','Older article',1)",
      )
      const req = {
        type: "migration" as const,
        password: "test-data-13",
        restore: true,
        highlights: [],
      }
      const old = join(folder, "old")
      exportLibrary(db, protector, old, req.password, [])
      const dest = create()
      dest.migrate(req, old, join(folder, "initial"))
      expect(dest.htmlEntries()[0]?.title).toBe("Older article")
      await dest.handle({
        type: "saveClip",
        article: parseClip(html, url),
        clipTitle: "Saved title",
      })
      const destDb = (dest as unknown as { db: DatabaseSync }).db
      destDb.exec("INSERT INTO removed_items(id) VALUES('rss-deleted')")
      const next = join(folder, "next")
      dest.migrate({ ...req, restore: false }, next, "")
      const copy = create()
      copy.migrate(req, next, join(folder, "backup"))
      expect(copy.htmlEntries().map((x) => x.author)).toContain("Ada")
      const restoredDb = (copy as unknown as { db: DatabaseSync }).db
      expect(restoredDb.prepare("SELECT id FROM removed_items").get()?.id).toBe("rss-deleted")
      expect(copy.htmlEntries()).toHaveLength(2)
      expect(copy.snapshot().items.find((i) => i.clipTitle)).toMatchObject({
        title: "Local archive",
        clipTitle: "Saved title",
      })
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
