import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it, vi } from "vitest"

import { exportLibrary } from "./library-transfer"
import { RssDatabase } from "./rss-db"
import { downloadText } from "./rss-parser"
import { clipKey, parseClip, parseRenderedClip, previewClip } from "./web-clip"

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
describe("dynamic reader", () => {
  const post = new URL("https://x.com/demo/status/12345")
  const page =
    '<html><head><title>X 上的 Demo：“Title” / X</title></head><body><article>teaser<div><a><img src="https://pbs.twimg.com/media/cover.jpg"></a><h1>Title</h1><div>reading time</div><div><p onclick="bad()">' +
    "Long article paragraph. ".repeat(10) +
    '</p><script>bad()</script><img src="https://pbs.twimg.com/media/diagram.png"><img src="https://example.org/tracker"></div></div><section>follow me</section></article><article>reply</article></body></html>'
  const load = () => parseRenderedClip(post, post.href, page)
  const allowed = async () => true
  const stop = new AbortController().signal
  const response = (text: string) => ({
    status: 200 as const,
    text,
    mime: "text/html",
    etag: "",
    modified: "",
    base: url,
  })

  it("selects only the article and its cover and rejects unrelated or login pages", () => {
    const clip = load()
    expect(clip).toMatchObject({
      title: "Title",
      author: "Demo",
      imageCount: 2,
      rendered: true,
      url: post.href,
    })
    expect(clip.content).toContain("Long article")
    expect(clip.content).not.toMatch(
      /teaser|reply|reading time|follow me|bad|onclick|script|tracker/,
    )
    for (const target of [
      "https://x.com/i/flow/login",
      post.href + "6",
      "https://example.org/demo/status/12345",
    ])
      expect(() => parseRenderedClip(post, target, page)).toThrow()
    expect(() => parseRenderedClip(post, post.href, "<article><p>Log in</p></article>")).toThrow()
  })
  it("uses the original post for both entry points and never returns a short post for full text", async () => {
    const download = vi.fn<typeof downloadText>()
    const render = vi.fn(async () => load())
    for (const articleOnly of [true, false]) {
      const result = await previewClip(post.href + "?s=20", download, allowed, stop, {
        render,
        articleOnly,
      })
      expect(result.clip?.rendered).toBe(true)
    }
    expect(render).toHaveBeenCalledWith(post, allowed, stop)
    const empty = async () => undefined
    expect(
      await previewClip(post.href, download, allowed, stop, { articleOnly: true, render: empty }),
    ).toEqual({ reason: "empty" })
    expect(
      await previewClip("https://x.com/i/article/888", download, allowed, stop, { render: empty }),
    ).toEqual({ reason: "xArticle" })
    expect(download).not.toHaveBeenCalled()
  })
  it("falls back on empty and insufficient pages but leaves complete articles and pastes alone", async () => {
    const download = vi.fn<typeof downloadText>().mockResolvedValue(response(html))
    const render = vi.fn(async () => parseRenderedClip(new URL(url), url, html))
    expect(
      (await previewClip(url, download, allowed, stop, { render })).clip?.rendered,
    ).toBeUndefined()
    await previewClip(url, download, allowed, stop, { render, paste: { text: "pasted", html: "" } })
    await previewClip(url + "?token=private", download, allowed, stop, { render })
    download.mockRejectedValueOnce(new Error("HTTP 403"))
    await previewClip(url, download, allowed, stop, { render })
    expect(render).not.toHaveBeenCalled()
    for (const raw of [
      "<html><body></body></html>",
      "<html><body><article>" + "Short. ".repeat(15) + "</article></body></html>",
    ]) {
      download.mockResolvedValueOnce(response(raw))
      const result = await previewClip(url, download, allowed, stop, { render, minLength: 150 })
      expect(result.clip?.rendered).toBe(true)
    }
    expect(render).toHaveBeenCalledTimes(2)
  })
  it("upgrades a short saved post in place only after a successful browser load", async () => {
    const render = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(load())
    const download = vi.fn<typeof downloadText>()
    const db = new RssDatabase(
      ":memory:",
      protector,
      () => {},
      download,
      undefined,
      undefined,
      render,
    )
    dbs.push(db)
    const short = await db.handle({
      type: "clipWeb",
      url: post.href,
      paste: { text: "Short introductory text", html: "" },
    })
    const saved = await db.handle({ type: "saveClip", article: short.clip!, clipTitle: "My title" })
    const req = { type: "loadFullText" as const, id: saved.id! }
    expect((await db.handle(req)).error).toBe("failed")
    expect(db.htmlBody(req.id)).toContain("Short introductory text")
    const [first, second] = await Promise.all([db.handle(req), db.handle(req)])
    expect(first.body).toBe(load().content)
    expect(second.body).toBe(first.body)
    expect((await db.handle(req)).body).toBe(first.body)
    expect(render).toHaveBeenCalledTimes(2)
    expect(download).not.toHaveBeenCalled()
    expect(db.snapshot().items).toMatchObject([
      { id: req.id, fullText: 1, star: 1, clipTitle: "My title" },
    ])
  })

  it("aborts a pending browser when its preview is discarded", async () => {
    const render = vi.fn(async (_url: URL, _check: unknown, signal: AbortSignal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      )
      return load()
    })
    const db = new RssDatabase(
      ":memory:",
      protector,
      () => {},
      undefined,
      undefined,
      undefined,
      render,
    )
    dbs.push(db)
    const task = db.handle({ type: "clipWeb", url: post.href, ticket: "preview" })
    await db.handle({ type: "cancelClip", ticket: "preview" })
    expect(await task).toEqual({ canceled: true })
    expect(db.snapshot().items).toHaveLength(0)
  })
})

describe("web clips", () => {
  it("extracts only the public X post, discarding tracking, widgets and thread markup", async () => {
    const status = "https://x.com/demo/status/1234567890123456789"
    const post = {
      url: status,
      author_name: "Demo",
      html:
        '<blockquote class="twitter-tweet"><p>第一行<br>More <a href="https://t.co/example" onclick="bad()">link</a><script>bad()</script></p>— Demo <a href="' +
        status +
        '">October 9, 2026</a></blockquote><script>bad()</script>',
    }
    const download = vi.fn<typeof downloadText>().mockResolvedValue({
      status: 200,
      base: "https://publish.x.com/oembed",
      text: JSON.stringify(post),
      etag: "",
      modified: "",
      mime: "application/json",
    })
    const signal = new AbortController().signal
    const allowed = async () => true
    const { clip } = await previewClip(
      "https://mobile.twitter.com/demo/status/1234567890123456789/photo/1?s=20&t=private",
      download,
      allowed,
      signal,
    )
    expect(clip).toMatchObject({
      isXPost: true,
      url: status,
      title: "第一行",
      author: "Demo",
      published: Date.parse("October 9, 2026"),
    })
    expect(clip?.content).toContain('<a href="https://t.co/example">link</a>')
    expect(clip?.content).not.toMatch(/bad|onclick|script|Demo|2026/)
    const [endpoint, , , , check] = download.mock.calls[0]!
    const api = new URL(endpoint)
    expect(api.origin + api.pathname).toBe("https://publish.x.com/oembed")
    expect(Object.fromEntries(api.searchParams)).toEqual({
      url: status,
      hide_thread: "true",
      omit_script: "true",
    })
    expect(await check!(api)).toBe(true)
    expect(await check!(new URL("https://example.org/redirect"))).toBe(false)
    expect(
      (await previewClip(status, download, allowed, signal, { articleOnly: true })).reason,
    ).toBe("empty")
    expect((await previewClip(status + "?token=abc", download, allowed, signal)).reason).toBe(
      "invalid",
    )
    expect(download).toHaveBeenCalledTimes(1)
    expect(
      (await previewClip("https://x.com/demo/status/1", download, allowed, signal)).reason,
    ).toBe("empty")
    await previewClip("https://x.com.example.org/demo/status/1", download, allowed, signal)
    expect(download.mock.calls.at(-1)?.[0]).toBe("https://x.com.example.org/demo/status/1")
  })

  it("previews only selected content without requesting the page and stores it once", async () => {
    const download = vi.fn<typeof downloadText>()
    const db = new RssDatabase(":memory:", protector, () => {}, download)
    dbs.push(db)
    const url = "https://x.com/i/article/123"
    const paste = {
      text: "Title\nBody",
      html: '<div>Outside<!--StartFragment--><h1>Title</h1><p onclick="bad()">Body</p><script>bad()</script><!--EndFragment--></div>',
    }
    const req = { type: "clipWeb" as const, url, paste }
    const { clip } = await db.handle(req)
    expect(clip).toMatchObject({ title: "Title", content: "<h1>Title</h1><p>Body</p>", url })
    expect(db.snapshot().items).toHaveLength(0)
    const { id } = await db.handle({ type: "saveClip", article: clip! })
    expect(db.htmlBody(id!)).toContain("<p>Body</p>")
    expect(await db.handle(req)).toMatchObject({ alreadySaved: true, id })
    const plain = await db.handle({
      ...req,
      paste: { text: "<Hi>\n1 & 2", html: "<i>Another selection</i>" },
    })
    expect(plain.clip?.content).toBe("<p>&lt;Hi&gt;<br>1 &amp; 2</p>")
    expect((await db.handle({ ...req, paste: { text: " ", html: "" } })).reason).toBe("empty")
    expect((await db.handle({ ...req, url: url + "?token=test" })).reason).toBe("invalid")
    expect(download).not.toHaveBeenCalled()
  })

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
    expect(first).toMatchObject({ added: true, progress: { total: 1, state: "running" } })
    await vi.waitFor(() =>
      expect(db.photos.status(first.id!, "status")).toMatchObject({ state: "failed", failed: 1 }),
    )
    const second = await db.handle({
      type: "saveClip",
      article: { ...clip, title: "Another title", url: url + "/?utm_source=mail#p" },
    })
    expect(second).toMatchObject({
      added: false,
      alreadySaved: true,
      id: first.id,
      progress: { total: 1, state: "running" },
    })
    await vi.waitFor(() =>
      expect(db.photos.status(first.id!, "status")).toMatchObject({ state: "complete", saved: 1 }),
    )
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
      db.exec(`ALTER TABLE feed_health DROP COLUMN priorityAlerts;
        ALTER TABLE feed_health DROP COLUMN followLevel;
        INSERT INTO feed_health(feed,paused) VALUES('rss-old',1)`)
      db.prepare("INSERT INTO sources(id,endpoint,home,title) VALUES(?,?,?,?)").run(
        "rss-old",
        protector.encryptString(url),
        url,
        "Old source",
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
      expect(dest.snapshot().feeds[0]).toMatchObject({
        paused: 1,
        followLevel: "normal",
        priorityAlerts: 0,
      })
      await dest.handle({ type: "setFollowLevel", id: "rss-old", level: "priority" })
      await dest.handle({ type: "priorityAlerts", id: "rss-old", enabled: true })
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
      expect(copy.snapshot().feeds[0]).toMatchObject({
        paused: 1,
        followLevel: "priority",
        priorityAlerts: 1,
      })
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
