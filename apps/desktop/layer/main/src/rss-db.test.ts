import { FOLLOW_FOLDERS } from "@follow/shared/device-rss"
import { afterEach, describe, expect, it, vi } from "vitest"

import { RssDatabase } from "./rss-db"
import { FeedBackoff, reederRedirect } from "./rss-parser"
import { fallbackOrigin, readHubFeed, withHubFallback } from "./rsshub-reader"

const url = "https://example.org/feed"
const article = (id: number) =>
  `<entry><id>item-${id}</id><title>Test ${id}</title><link href="/${id}"/><content type="html">&lt;p&gt;sample ${id}&lt;/p&gt;&lt;h2&gt;Section&lt;/h2&gt;&lt;a href="/more" onclick="bad()"&gt;more&lt;/a&gt;&lt;script&gt;unsafe&lt;/script&gt;</content></entry>`
const result = (text: string) => ({
  status: 200 as const,
  base: url,
  text,
  etag: "original",
  modified: "",
  mime: "application/xml",
})
const xml = result(
  `<feed><title>Example</title>${Array.from({ length: 25 }, (_, i) => article(i)).join("")}</feed>`,
)
const protector = {
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (v: Buffer) => v.toString(),
}
const dbs: RssDatabase[] = []
function create() {
  const download = vi.fn<typeof import("./rss-parser").downloadText>().mockResolvedValue(xml)
  const db = new RssDatabase(":memory:", protector, () => {}, download)
  dbs.push(db)
  return { db, download }
}
afterEach(() => {
  for (const db of dbs.splice(0)) db.close()
  vi.restoreAllMocks()
})
describe("manual full text", () => {
  const page = {
    ...result(
      `<html><head><title>Test story</title></head><body><article><p>${"A longer original article. ".repeat(30)}</p><script>unsafe()</script></article></body></html>`,
    ),
    base: "https://example.org/0",
    mime: "text/html",
  }
  it("loads only on demand, deduplicates requests and retains the body after a feed refresh", async () => {
    const { db, download } = create()
    const source = await db.handle({ type: "add", url })
    const item = db.snapshot().items[0]!
    const request = { type: "loadFullText" as const, id: item.id }
    download.mockClear().mockResolvedValueOnce(page)
    const [first, second] = await Promise.all([db.handle(request), db.handle(request)])
    expect(download).toHaveBeenCalledTimes(1)
    expect(download.mock.calls[0]?.[0]).toBe(item.url)
    expect(first.body).toContain("A longer original article")
    expect(first.body).not.toContain("unsafe()")
    expect(second.body).toBe(first.body)
    expect(await db.handle(request)).toEqual(first)
    expect(download).toHaveBeenCalledTimes(1)
    await db.handle({ type: "refresh", id: source.id })
    expect(db.htmlBody(item.id)).toBe(first.body)
    expect(db.snapshot().items.find((i) => i.id === item.id)).toMatchObject({
      fullText: 1,
      read: item.read,
      star: 0,
      feedId: item.feedId,
    })
  })
  it("keeps the original on failure and permits retry on the same starred item", async () => {
    const { db, download } = create()
    await db.handle({ type: "add", url })
    const item = db.snapshot().items[0]!
    await db.handle({ type: "star", ids: [item.id], value: true })
    const request = { type: "loadFullText" as const, id: item.id }
    const before = db.htmlBody(item.id)
    download
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        ...page,
        text: "<html><body><article>Click here to sign in.</article></body></html>",
      })
      .mockResolvedValueOnce(page)
    expect((await db.handle(request)).error).toBe("failed")
    expect((await db.handle(request)).error).toBe("failed")
    expect(db.htmlBody(item.id)).toBe(before)
    expect((await db.handle(request)).body).toContain("A longer original article")
    expect(db.htmlEntries().map((row) => row.id)).toEqual([item.id])
    expect(db.snapshot().items.find((i) => i.id === item.id)?.clipTitle).toBeNull()
  })
})

describe("local discovery", () => {
  it("previews without subscribing and detects duplicates after add", async () => {
    const { db, download } = create()
    const request = { type: "discover" as const, url }
    expect((await db.handle(request)).feeds).toEqual([
      { url, title: "Example", count: 25, first: "Test 0", subscribed: false },
    ])
    expect(download).toHaveBeenCalledTimes(1)
    expect((await db.handle({ type: "add", url })).id).toBeTruthy()
    expect((await db.handle(request)).feeds?.[0]?.subscribed).toBe(true)
  })
  it("resolves relative feed links without loading other origins, credentials or duplicates", async () => {
    const { db, download } = create()
    download.mockResolvedValueOnce(
      result(
        '<html><head><base href="/blog/"><link rel="alternate" type="application/atom+xml" href="atom.xml"><link rel="alternate" type="application/rss+xml" href="//127.0.0.1/rss"></head><body><a href="atom.xml">Atom</a><a href="https://user@example.org/rss">RSS</a></body></html>',
      ),
    )
    const res = await db.handle({ type: "discover", url })
    expect(res.feeds?.map((f) => f.url)).toEqual(["https://example.org/blog/atom.xml"])
    expect(download).toHaveBeenCalledTimes(2)
  })
  it("tries bounded common paths and only lists validated feeds", async () => {
    const { db, download } = create()
    download.mockImplementation(async (u) =>
      u.endsWith("/rss") ? xml : result("<html>home</html>"),
    )
    expect((await db.handle({ type: "discover", url })).feeds?.map((f) => f.url)).toEqual([
      "https://example.org/rss",
    ])
    expect(download.mock.calls.length).toBeLessThanOrEqual(7)
  })
  it("recovers when the declared feed is broken", async () => {
    const { db, download } = create()
    download.mockImplementation(async (u) =>
      u.endsWith("/atom.xml") ? xml : result('<html><a href="/broken">RSS</a></html>'),
    )
    expect((await db.handle({ type: "discover", url })).feeds?.map((f) => f.url)).toEqual([
      "https://example.org/atom.xml",
    ])
  })
  it("rejects bad URLs and reports connection timeouts", async () => {
    const { db, download } = create()
    expect((await db.handle({ type: "discover", url: "file:///test" })).error).toBe("invalid")
    expect(download).not.toHaveBeenCalled()
    download.mockRejectedValueOnce(new DOMException("Timeout", "TimeoutError"))
    expect((await db.handle({ type: "discover", url })).reason).toBe("timeout")
  })
})
describe("local library", () => {
  const post = {
    remoteId: "123",
    title: "Saved",
    feedUrl: url,
    url: "https://example.org/old",
    source: "Example",
    content: '<h2>Headline</h2><p onclick="bad()">Old</p><script>blocked</script>',
    favorite: false,
    published: 1000,
  }
  it("keeps manual folders and moves subscriptions back on removal", async () => {
    const { db } = create()
    const id = (await db.handle({ type: "add", url })).id!
    expect((await db.handle({ type: "feedAddress", id })).address).toBe(url)
    await db.handle({ type: "renameFeed", id, title: "New name" })
    await db.handle({ type: "folder", action: "create", name: "Tech" })
    expect(db.snapshot().folders).toEqual(["Tech"])
    await db.handle({ type: "moveFeed", folder: "Tech", id })
    await db.handle({ type: "folder", action: "rename", name: "Tech", next: "Code" })
    expect(db.snapshot().feeds[0]).toMatchObject({
      title: "New name",
      category: "Code",
      manualFolder: 1,
      lastCount: 25,
    })
    await db.handle({ type: "folder", action: "delete", name: "Code" })
    expect(db.snapshot().feeds[0]).toMatchObject({ category: "", manualFolder: 0 })
    expect(db.snapshot().items).toHaveLength(25)
  })
  it("imports cached posts without fresh alerts and deduplicates later fetches", async () => {
    const { db, download } = create()
    expect((await db.handle({ type: "saveArticle", article: post })).error).toBe("invalid")
    const id = (await db.handle({ type: "add", url })).id!
    const a = await db.handle({ type: "saveArticle", article: post })
    expect(a.added).toBe(true)
    expect((await db.handle({ type: "saveArticle", article: post })).added).toBe(false)
    expect((await db.handle({ type: "body", id: a.id! })).body).toBe("<h2>Headline</h2><p>Old</p>")
    download.mockResolvedValueOnce(
      result(
        '<feed><title>Old</title><entry><id>other</id><link href="/old"/><title>Previous</title></entry></feed>',
      ),
    )
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().items).toHaveLength(26)
    expect(db.snapshot().items.find((i) => i.id === a.id)).toMatchObject({ read: 1, star: 0 })
  })
  it("stars matching local articles, retains the body after unsubscribe and handles detached favorites", async () => {
    const { db } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const local = db.snapshot().items[0]!
    const result = await db.handle({
      type: "saveArticle",
      article: { ...post, url: local.url, favorite: true },
    })
    expect(result.id).toBe(local.id)
    await db.handle({ type: "remove", id })
    expect(db.snapshot().items[0]).toMatchObject({ id: local.id, star: 1, read: 0 })
    expect((await db.handle({ type: "body", id: local.id })).body).toContain("sample")
    const detached = await db.handle({
      type: "saveArticle",
      article: { ...post, remoteId: "999", favorite: true },
    })
    expect(db.snapshot().aliases?.["999"]).toBe(detached.id)
    expect(db.snapshot().items).toHaveLength(2)
    expect(db.snapshot().feeds).toHaveLength(0)
  })
})
describe("hidden folder", () => {
  it("previews without marking read, searches local text and restores exactly the filtered selection", async () => {
    const { db } = create()
    await db.handle({ type: "add", url })
    const [a, b] = db.snapshot().items
    await db.handle({ type: "star", ids: [a!.id], value: true })
    await db.handle({ type: "read", ids: [b!.id], value: true })
    const before = db.snapshot().items
    for (const item of [a!, b!]) await db.handle({ type: "hideEntry", id: item.id, hidden: true })
    const targets = db.snapshot().hidden!
    expect(targets).toHaveLength(2)
    expect((await db.handle({ type: "previewHidden", id: a!.id })).body).toContain("sample")
    expect(
      (await db.handle({ type: "searchHidden", query: "SECTION" })).matchingIds?.sort(),
    ).toEqual([a!.id, b!.id].sort())
    expect((await db.handle({ type: "searchHidden", query: "href" })).matchingIds).toEqual([])
    expect(db.htmlEntries()).toEqual([])
    expect(db.htmlEntries(undefined, "", true).map((i) => i.id)).toEqual([a!.id])
    expect((await db.handle({ type: "manageHidden", action: "restore", targets })).changed).toBe(2)
    expect(db.snapshot().items).toEqual(before)
    expect((await db.handle({ type: "previewHidden", id: a!.id })).error).toBe("invalid")
    expect(
      (await db.handle({ type: "manageHidden", action: "delete", targets, includeStarred: true }))
        .changed,
    ).toBe(0)
    expect(db.snapshot().items).toEqual(before)
  })
  it("rejects stale selections, protects favorites, and keeps removed IDs out after refresh", async () => {
    const { db, download } = create()
    const source = await db.handle({ type: "add", url })
    const [a, b] = db.snapshot().items
    await db.handle({ type: "star", ids: [a!.id], value: true })
    for (const item of [a!, b!]) await db.handle({ type: "hideEntry", id: item.id, hidden: true })
    const targets = db.snapshot().hidden!
    const remove = { type: "manageHidden" as const, action: "delete" as const, targets }
    expect(
      (
        await db.handle({
          ...remove,
          targets: targets.map((x) => ({ ...x, hiddenAt: x.hiddenAt - 1 })),
        })
      ).changed,
    ).toBe(0)
    expect((await db.handle({ ...remove, targets: [] })).error).toBe("invalid")
    expect((await db.handle(remove)).changed).toBe(1)
    expect(db.snapshot().hidden).toMatchObject([{ id: a!.id, star: 1 }])
    expect((await db.handle({ type: "body", id: b!.id })).body).toBe("")
    expect((await db.handle({ ...remove, includeStarred: true })).changed).toBe(1)
    await db.handle({ type: "refresh", id: source.id })
    expect(download).toHaveBeenCalledTimes(2)
    expect(db.snapshot().items).toHaveLength(23)
    expect(db.snapshot().hidden).toEqual([])
    expect(db.htmlEntries(undefined, "", true)).toEqual([])
  })
})

describe("feed maintenance", () => {
  it("hides only the requested article and restores its state and content after a refresh", async () => {
    const { db } = create()
    const source = await db.handle({ type: "add", url })
    const { id } = db.snapshot().items[0]!
    await db.handle({ type: "star", ids: [id], value: true })
    const before = db.snapshot()
    const body = await db.handle({ type: "body", id })
    expect(await db.handle({ type: "hideEntry", id, hidden: true })).toEqual({})
    expect(db.snapshot().items).toEqual(before.items.slice(1))
    await db.handle({ type: "refresh", id: source.id })
    expect(db.snapshot().hidden).toMatchObject([{ id, star: 1 }])
    expect(db.snapshot().items).toHaveLength(24)
    expect(await db.handle({ type: "hideEntry", id, hidden: false })).toEqual({})
    expect(db.snapshot().items).toEqual(before.items)
    expect(await db.handle({ type: "body", id })).toEqual(body)
  })
  it("restores hidden articles individually and rejects unknown IDs", async () => {
    const { db } = create()
    await db.handle({ type: "add", url })
    const first = db.snapshot().items[0]!.id
    const second = db.snapshot().items[1]!.id
    await db.handle({ type: "read", ids: [first], value: true })
    for (const id of [first, second]) await db.handle({ type: "hideEntry", id, hidden: true })
    expect((await db.handle({ type: "hideEntry", id: "missing", hidden: true })).error).toBe(
      "invalid",
    )
    await db.handle({ type: "hideEntry", id: first, hidden: false })
    expect(db.snapshot().hidden).toMatchObject([{ id: second }])
    expect(db.snapshot().items[0]).toMatchObject({ id: first, read: 1 })
  })

  it("moves a single source offline without changing its articles or topic", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const other = (await db.handle({ type: "add", url: "https://other.org/feed" })).id!
    const before = db.snapshot().items
    const assignment = { id: other, folder: "Travel", topic: "Hiking" }
    await db.handle({
      type: "organize",
      assignments: [{ id, folder: "", topic: "City" }, assignment],
    })
    download.mockClear()
    const move = (folder: string) => db.handle({ type: "moveFeed", id, folder })
    expect((await move("Missing")).error).toBe("invalid")
    expect((await db.handle({ type: "moveFeed", id: "missing", folder: "Travel" })).error).toBe(
      "invalid",
    )
    expect(await move("Travel")).toEqual({})
    const actual = () => db.snapshot().feeds.find((f) => f.id === id)
    expect(actual()).toMatchObject({ category: "Travel", topic: "City", manualFolder: 1 })
    expect(await move("")).toEqual({})
    expect(actual()).toMatchObject({ category: "", topic: "City", manualFolder: 0 })
    expect(db.snapshot().items).toEqual(before)
    expect(download).not.toHaveBeenCalled()
  })
  it("allows one automatic move for a freshly added source and never pins it", async () => {
    const { db } = create()
    const [saved, concurrent] = await Promise.all([
      db.handle({ type: "add", url }),
      db.handle({ type: "add", url }),
    ])
    expect(saved.added).toBe(true)
    expect(concurrent.added).toBe(false)
    const id = saved.id!
    expect((await db.handle({ type: "add", url })).added).toBeFalsy()
    const autoChecked = db.snapshot().feeds[0]!.checked
    const move = (folder: string, stamp = autoChecked) =>
      db.handle({ type: "moveFeed", id, folder, autoChecked: stamp })
    expect((await move("Unlisted")).error).toBe("invalid")
    const other = (await db.handle({ type: "add", url: "https://other.org/feed" })).id!
    await db.handle({
      type: "folder",
      name: "Tech",
      action: "create",
    })
    expect(await move("Tech", autoChecked - 1)).toEqual({ changed: 0 })
    expect(await move("Tech")).toEqual({ changed: 1 })
    expect(db.snapshot().feeds.find((f) => f.id === id)).toMatchObject({
      category: "Tech",
      manualFolder: 0,
    })
    const manual = (folder: string) => db.handle({ type: "moveFeed", id: other, folder })
    const check = db.snapshot().feeds.find((f) => f.id === other)!.checked
    await manual("Tech")
    await manual("")
    expect(
      await db.handle({ type: "moveFeed", id: other, folder: "Tech", autoChecked: check }),
    ).toEqual({ changed: 0 })
    expect(db.snapshot().feeds.find((f) => f.id === other)?.category).toBe("")
  })

  it("can place newly subscribed feeds into existing folders", async () => {
    const { db } = create()
    const id = (await db.handle({ type: "add", url })).id!
    await db.handle({ type: "organize", assignments: [{ id, folder: "Tech", topic: "Tech" }] })
    const other = (await db.handle({ type: "add", url: "https://other.org/feed" })).id!
    expect(await db.handle({ type: "moveFeed", id: other, folder: "Tech" })).toEqual({})
    expect(db.snapshot().feeds.find((f) => f.id === other)).toMatchObject({
      category: "Tech",
      manualFolder: 1,
    })
  })
  it("applies a complete folder plan atomically and keeps it through address changes", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const second = (await db.handle({ type: "add", url: "https://other.org/feed" })).id!
    const a = { id, folder: "Development", topic: "Web and databases" }
    const b = { id: second, folder: "Travel", topic: "Hiking" }
    expect(await db.handle({ type: "organize", assignments: [a, b] })).toEqual({})
    expect((await db.handle({ type: "organize", assignments: [b, b] })).error).toBe("invalid")
    expect((await db.handle({ type: "organize", assignments: [b] })).error).toBe("invalid")
    expect(db.snapshot().feeds.map((f) => f.category)).toEqual(["Development", "Travel"])
    download.mockClear()
    await db.handle({ type: "refresh", folder: "Travel" })
    expect(download).toHaveBeenCalledTimes(1)
    const moved = await db.handle({ type: "replace", id, url: "https://example.org/new" })
    expect(db.snapshot().feeds[0]).toMatchObject({
      id: moved.id,
      category: a.folder,
      topic: a.topic,
    })
    await db.handle({ type: "remove", id: second })
    await db.handle({ type: "add", url: "https://other.org/feed" })
    expect(db.snapshot().feeds[1]?.category).toBeNull()
  })

  it("checks a same-site archive on 304, suppresses duplicates and keeps pause state", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const path = "/archive/"
    const target = "https://example.org/archive/"
    let count = 1
    const pages: string[] = []
    download.mockImplementation(async (href) => {
      if (href === url) return { status: 304 as const }
      if (href === target)
        return {
          ...result(
            `<table><tr><td>2024-01-01</td><td><a href="/0/">known</a></td></tr><tr><td>2024-01-01</td><td><a href="https://other.example/post">other</a></td></tr>${Array.from(
              { length: count },
              (_, i) =>
                `<tr><td>2025-02-0${i + 1}</td><td><a href="/p/${i}">Article ${i}</a></td></tr>`,
            ).join("")}</table>`,
          ),
          base: href,
        }
      pages.push(href)
      return {
        ...result('<div class="post-body"><script>bad()</script><p>Real body</p></div>'),
        base: href,
      }
    })
    const preview = await db.handle({ type: "archivePreview", id, path })
    expect(preview.preview).toMatchObject({ count: 2, first: "Article 0" })
    expect((await db.handle({ type: "archive", id, path: "//other.example/" })).error).toBe(
      "invalid",
    )
    expect(db.snapshot().items).toHaveLength(25)
    await db.handle({ type: "archive", id, path })
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().feeds[0]).toMatchObject({
      archivePath: path,
      archiveAdded: 1,
      latest: Date.parse("2025-02-01T00:00:00"),
    })
    const first = db.snapshot().items.find((v) => v.url.endsWith("/p/0"))!
    expect((await db.handle({ type: "body", id: first.id })).body).toBe("<p>Real body</p>")
    await db.handle({ type: "star", ids: [first.id], value: true })
    await db.handle({ type: "refresh", id })
    expect(pages).toEqual(["https://example.org/p/0"])
    expect(db.snapshot().feeds[0]?.archiveAdded).toBe(0)
    await db.handle({ type: "pause", id, paused: true })
    count = 5
    const calls = download.mock.calls.length
    await db.handle({ type: "refresh", id })
    await db.handle({ type: "refresh" })
    db.tick()
    expect(download).toHaveBeenCalledTimes(calls)
    await db.handle({ type: "pause", id, paused: false })
    db.tick()
    await vi.waitFor(() => expect(db.snapshot().items).toHaveLength(29))
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().items).toHaveLength(30)
    expect(db.snapshot().items.find((v) => v.id === first.id)?.star).toBe(1)
    expect(pages).toHaveLength(5)
    await db.handle({ type: "archive", id, path: null })
    count++
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().items).toHaveLength(30)
    expect(db.snapshot().feeds[0]?.archivePath).toBeNull()
  })
  it("isolates archive errors from RSS and drops late responses after pause", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    await db.handle({ type: "archive", id, path: "/archive/" })
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().feeds[0]).toMatchObject({ archiveReason: "empty", failed: 0 })
    const done = Promise.withResolvers<ReturnType<typeof result>>()
    download.mockReturnValueOnce(done.promise)
    const running = db.handle({ type: "refresh", id })
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(4))
    await db.handle({ type: "pause", id, paused: true })
    done.resolve(result(`<feed>${article(71)}</feed>`))
    await running
    expect(db.snapshot().items).toHaveLength(25)
  })

  it("only follows an exact Reeder object across hosts", () => {
    const from = new URL("https://reederapp.net/a-b_C.json")
    const to = new URL(
      "https://149ff8376a964c67a0af03641403af20.s3.pub1.infomaniak.cloud/feeds/a-b_C.json",
    )
    expect(reederRedirect(from, to)).toBe(true)
    for (const target of [
      "http://localhost/feeds/a-b_C.json",
      "https://example.org/feeds/a-b_C.json",
      `${to.href}?secret=1`,
      `${to.href}2`,
      to.href.replace("https:", "http:"),
    ])
      expect(reederRedirect(from, new URL(target))).toBe(false)
  })
  it("skips paused sources in bulk refresh and resumes them", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    await db.handle({ type: "pause", id, paused: true })
    await db.handle({ type: "refresh" })
    expect(download).toHaveBeenCalledTimes(1)
    expect(db.snapshot().feeds[0]?.paused).toBe(1)
    await db.handle({ type: "pause", id, paused: false })
    db.tick()
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2))
  })
  it("scopes manual refresh to follow folders, while occasional feeds still update automatically", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const other = (await db.handle({ type: "add", url: url + "2" })).id!
    expect(db.snapshot().feeds[0]).toMatchObject({ followLevel: "normal", priorityAlerts: 0 })
    await db.handle({ type: "setFollowLevel", id: other, level: "priority" })
    await db.handle({ type: "pause", id, paused: true })
    await db.handle({ type: "setFollowLevel", id, level: "occasional" })
    expect(db.snapshot().feeds.find((f) => f.id === id)?.paused).toBe(1)
    await db.handle({ type: "refresh", id: FOLLOW_FOLDERS.occasional })
    expect(download).toHaveBeenCalledTimes(2)
    await db.handle({ type: "refresh", id: FOLLOW_FOLDERS.priority })
    expect(download).toHaveBeenCalledTimes(3)
    expect(download.mock.calls.at(-1)?.[0]).toBe(url + "2")
    download.mockResolvedValue(result(`<feed>${article(99)}</feed>`))
    await db.handle({ type: "pause", id, paused: false })
    db.tick()
    await vi.waitFor(() =>
      expect(db.snapshot().items.find((i) => i.title === "Test 99")).toMatchObject({
        feedId: id,
        read: 0,
      }),
    )
    const snapshot = db.snapshot()
    expect((await db.handle({ type: "recent" })).recent?.some((i) => i.title === "Test 99")).toBe(
      false,
    )
    await db.handle({ type: "refresh", id: FOLLOW_FOLDERS.occasional })
    expect(download).toHaveBeenCalledTimes(5)
    expect(download.mock.calls.at(-1)?.[0]).toBe(url)
    await db.handle({ type: "setFollowLevel", id, level: "normal" })
    expect(db.snapshot().items).toEqual(snapshot.items)
    expect((await db.handle({ type: "recent" })).recent?.some((i) => i.title === "Test 99")).toBe(
      true,
    )
  })
  it("rejects invalid levels, missing feeds and stale notification toggles", async () => {
    const { db } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const before = db.snapshot()
    expect(await db.handle({ type: "setFollowLevel", id, level: "paused" as never })).toEqual({
      error: "invalid",
    })
    expect(await db.handle({ type: "setFollowLevel", id: "missing", level: "priority" })).toEqual({
      error: "invalid",
    })
    expect(await db.handle({ type: "priorityAlerts", id, enabled: true })).toEqual({
      error: "invalid",
    })
    expect(db.snapshot()).toEqual(before)
  })
  it("preserves articles and marks across validation and replacement", async () => {
    const { db, download } = create()
    const id = (await db.handle({ type: "add", url })).id!
    const item = db.snapshot().items[0]!
    await db.handle({ type: "star", ids: [item.id], value: true })
    await db.handle({ type: "read", ids: [item.id], value: true })
    await db.handle({ type: "setFollowLevel", id, level: "priority" })
    await db.handle({ type: "priorityAlerts", id, enabled: true })
    const before = db.snapshot()
    const next = `${url}2`
    expect((await db.handle({ type: "probe", url: next })).preview).toMatchObject({
      count: 25,
      latest: null,
    })
    expect((await db.handle({ type: "replace", id, url })).error).toBe("duplicate")
    download.mockResolvedValueOnce(result("<feed/>"))
    expect((await db.handle({ type: "replace", id, url: next })).reason).toBe("empty")
    expect(db.snapshot()).toEqual(before)
    const fresh = (await db.handle({ type: "replace", id, url: next })).id
    expect(fresh).toBeTruthy()
    expect(fresh).not.toBe(id)
    expect(db.snapshot().feeds[0]).toMatchObject({
      id: fresh,
      followLevel: "priority",
      priorityAlerts: 1,
    })
    expect(download.mock.calls.at(-1)?.[1]["If-None-Match"]).toBeUndefined()
    expect((await db.handle({ type: "add", url: next })).id).toBe(fresh)
    await db.handle({ type: "refresh" })
    expect(db.snapshot().items).toHaveLength(25)
    expect(db.snapshot().items.find((i) => i.url === item.url)).toMatchObject({
      feedId: fresh,
      read: 1,
      star: 1,
    })
  })
  it("tracks real dates and resets consecutive failure status", async () => {
    const { db, download } = create()
    download.mockResolvedValueOnce(
      result(
        "<feed><entry><title>Undated</title></entry><entry><title>Old</title><published>2020-03-05T00:00:00Z</published></entry></feed>",
      ),
    )
    const { id } = await db.handle({ type: "add", url })
    expect(db.snapshot().feeds[0]?.latest).toBe(Date.parse("2020-03-05T00:00:00Z"))
    download.mockRejectedValueOnce(new Error("HTTP 500"))
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().feeds[0]).toMatchObject({ failures: 1, reason: "HTTP 500" })
    await db.handle({ type: "refresh", id })
    expect(db.snapshot().feeds[0]).toMatchObject({ failures: 0, reason: null })
  })
})
describe("desktop subscriptions", () => {
  it("retains old entries, marks and starred copies on refresh and unsubscribe", async () => {
    const { db, download } = create()
    const [one, two] = await Promise.all([
      db.handle({ type: "add", url }),
      db.handle({ type: "add", url: `${url}#fragment` }),
    ])
    expect(one.id).toBeTruthy()
    expect(two.id).toBe(one.id)
    expect(download).toHaveBeenCalledTimes(1)
    const all = db.snapshot()
    expect(all.items).toHaveLength(25)
    const id = all.items[0]!.id
    const body = (await db.handle({ type: "body", id })).body
    expect(body).toContain("sample")
    expect(body).not.toContain("unsafe")
    expect(body).toContain("<h2>Section</h2>")
    expect(body).toContain('href="https://example.org/more"')
    expect(body).not.toContain("onclick")
    await db.handle({ type: "read", ids: [id], value: true })
    await db.handle({ type: "star", ids: [id], value: true })
    download.mockResolvedValueOnce(result(`<feed>${article(26)}</feed>`))
    await db.handle({ type: "refresh", id: one.id })
    expect(db.snapshot().items).toHaveLength(26)
    expect(download.mock.calls[1]?.[1]["If-None-Match"]).toBe("original")
    await db.handle({ type: "remove", id: one.id! })
    expect(db.snapshot().feeds).toHaveLength(0)
    expect(db.snapshot().items).toMatchObject([{ id, read: 1, star: 1 }])
    await db.handle({ type: "add", url })
    expect(db.snapshot().items).toHaveLength(26)
  })
  it("checks at one hour, respects service backoff and keeps cached items", async () => {
    const { db, download } = create()
    const now = Date.now()
    const clock = vi.spyOn(Date, "now").mockReturnValue(now)
    await db.handle({ type: "add", url })
    clock.mockReturnValue(now + 3599999)
    db.tick()
    expect(download).toHaveBeenCalledTimes(1)
    clock.mockReturnValue(now + 3600000)
    download.mockRejectedValueOnce(new FeedBackoff(503, now + 4500000))
    db.tick()
    await vi.waitFor(() => expect(db.snapshot().feeds[0]?.failed).toBe(1))
    expect((await db.handle({ type: "refresh" })).error).toBe("retry")
    expect(download).toHaveBeenCalledTimes(2)
    expect(db.snapshot().items).toHaveLength(25)
    clock.mockReturnValue(now + 4500000)
    download.mockResolvedValueOnce({ status: 304 })
    await db.handle({ type: "refresh" })
    expect(db.snapshot().feeds[0]?.failed).toBe(0)
  })
  it("resolves alternate feeds without duplicates and rejects HTML without feeds", async () => {
    const { db, download } = create()
    download.mockResolvedValueOnce(
      result(
        '<html><head><link rel="alternate" type="application/atom+xml" href="/feed"/></head></html>',
      ),
    )
    const one = await db.handle({ type: "add", url: "https://example.org/post" })
    const two = await db.handle({ type: "add", url })
    expect(one.id).toBe(two.id)
    download.mockResolvedValueOnce(result("<html><body>Nothing</body></html>"))
    expect((await db.handle({ type: "add", url: "https://example.org/nothing" })).error).toBe(
      "invalid",
    )
    expect(db.snapshot().feeds).toHaveLength(1)
  })
})

describe("device RSSHub subscriptions", () => {
  const route = "rsshub://example/posts?limit=10"
  function setup() {
    const get = vi.fn().mockResolvedValue({
      data: { feed: { id: "42", title: "Example", siteUrl: "https://example.org" } },
    })
    const list = vi.fn().mockResolvedValue({
      data: [
        {
          feeds: { id: "42" },
          entries: {
            id: "123",
            title: "News",
            url: "https://example.org/post",
            content: "<p>Full text</p><script>unsafe()</script>",
          },
        },
      ],
    })
    const download = vi.fn<typeof import("./rss-parser").downloadText>().mockResolvedValue(xml)
    const db = new RssDatabase(
      ":memory:",
      protector,
      () => {},
      download,
      (address, signal) => readHubFeed({ feeds: { get }, entries: { list } }, address, signal),
    )
    dbs.push(db)
    return { db, get, list, download }
  }
  it("reads an imported RSSHub feed by ID without forwarding its nested URL", async () => {
    const { get, list } = setup()
    const result = await readHubFeed(
      { feeds: { get }, entries: { list } },
      "rsshub://rsshub/transform/html/example",
      new AbortController().signal,
      "42",
    )
    expect(result.status).toBe(200)
    expect(get).not.toHaveBeenCalled()
    expect(list.mock.calls[0]?.[0]).toMatchObject({ feedId: "42", withContent: true })
  })
  it("reads through the account without following, de-duplicates and retains local state", async () => {
    const { db, get, list, download } = setup()
    const { id } = await db.handle({ type: "add", url: route })
    expect(id).toMatch(/^rss-f/)
    expect(get.mock.calls[0]?.[0]).toEqual({ url: route })
    expect(list.mock.calls[0]?.[0]).toMatchObject({ feedId: "42", withContent: true })
    expect((await db.handle({ type: "add", url: route })).id).toBe(id)
    expect(get).toHaveBeenCalledTimes(1)
    expect(db.snapshot().feeds[0]?.home).toBe("rsshub://example")
    const item = db.snapshot().items[0]!
    const { body } = await db.handle({ type: "body", id: item.id })
    expect(body).toContain("Full text")
    expect(body).not.toContain("unsafe")
    await db.handle({ type: "star", ids: [item.id], value: true })
    await db.handle({ type: "refresh", id })
    expect(get).toHaveBeenCalledTimes(2)
    expect(db.snapshot().items).toMatchObject([{ star: 1 }])
    expect(download).not.toHaveBeenCalled()
  })
  it("retains local identity when a second instance assigns a new GUID", async () => {
    let guid = "official"
    const db = new RssDatabase(
      ":memory:",
      protector,
      () => {},
      undefined,
      async () =>
        result(
          `<feed><title>Test</title><entry><id>${guid}</id><title>Same</title><link href="https://sample.org/path"/></entry></feed>`,
        ),
    )
    dbs.push(db)
    const { id } = await db.handle({ type: "add", url: route })
    const saved = db.snapshot().items[0]!
    await db.handle({ type: "read", ids: [saved.id], value: true })
    guid = "fallback"
    expect((await db.handle({ type: "refresh", id })).error).toBeUndefined()
    expect(db.snapshot().items).toMatchObject([{ id: saved.id, read: 1 }])
  })
  it("keeps cached articles when the route is unavailable and respects cooldown", async () => {
    const { db, get, list, download } = setup()
    await db.handle({ type: "add", url: route })
    list.mockResolvedValueOnce({ data: [] })
    expect(await db.handle({ type: "refresh" })).toEqual({ error: "hub" })
    expect(db.snapshot().items).toHaveLength(1)
    expect(db.snapshot().feeds[0]?.failed).toBe(1)
    get.mockRejectedValueOnce({ status: 429 })
    expect(await db.handle({ type: "refresh" })).toEqual({ error: "retry" })
    expect(await db.handle({ type: "refresh" })).toEqual({ error: "retry" })
    expect(get).toHaveBeenCalledTimes(3)
    expect(download).not.toHaveBeenCalled()
  })
  it("rejects unavailable and mismatched results without creating a source", async () => {
    const { db, get, list, download } = setup()
    get.mockRejectedValueOnce({ status: 402 })
    expect(await db.handle({ type: "add", url: route })).toEqual({ error: "hub" })
    list.mockResolvedValueOnce({ data: [{ feeds: { id: "another" }, entries: { id: "123" } }] })
    expect(await db.handle({ type: "add", url: route })).toEqual({ error: "hub" })
    expect(db.snapshot().feeds).toHaveLength(0)
    expect(download).not.toHaveBeenCalled()
  })
  it("does not forward credentials, signed parameters or direct private endpoints", async () => {
    const { db, get, download } = setup()
    for (const input of [
      "rsshub://user:pass@example/feed",
      "rsshub://example/feed?%6bey=secret",
      "rsshub://example/feed?access_token=a",
      "rsshub://example/https%3A%2F%2Flocalhost/",
    ]) {
      expect(await db.handle({ type: "add", url: input })).toEqual({ error: "route" })
    }
    const address = "https://example.org/custom?key=local"
    await db.handle({ type: "add", url: address })
    expect(download.mock.calls[0]?.[0]).toBe(address)
    expect(get).not.toHaveBeenCalled()
  })
})

describe("on-device automation", () => {
  const rule = {
    name: "Match",
    condition: [
      [
        { field: "entry_title", operator: "regex", value: "(?i)test 1$" },
        { field: "entry_content", operator: "contains", value: "SAMPLE" },
      ],
      [{ field: "entry_url", operator: "eq", value: "https://example.org/2" }],
    ],
    result: { star: true, summary: true, translation: true, newEntryNotification: true },
  }
  it("matches OR groups with AND conditions and respects manual changes", async () => {
    const { db } = create()
    expect(await db.handle({ type: "saveRules", rules: JSON.stringify([rule]) })).toEqual({})
    await db.handle({ type: "add", url })
    const hits = db.snapshot().items.filter((i) => i.star)
    expect(hits.map((i) => i.title).sort()).toEqual(["Test 1", "Test 2"])
    expect(hits[0]).toMatchObject({ summary: 1, translation: 1 })
    const id = hits[0]!.id
    await db.handle({ type: "star", ids: [id], value: false })
    await db.handle({ type: "refresh" })
    expect(db.snapshot().items.filter((i) => i.star)).toHaveLength(1)
    expect((await db.handle({ type: "job", id })).job).toMatchObject({
      summary: 1,
      translation: 1,
    })
    await db.handle({ type: "saveRules", rules: "[]" })
    expect((await db.handle({ type: "job", id })).job).toBeUndefined()
  })
  it("rejects unsupported or malformed imports without overwriting saved rules", async () => {
    const { db } = create()
    const rules = JSON.stringify([rule])
    await db.handle({ type: "saveRules", rules })
    for (const broken of [
      { condition: [[]] },
      { condition: [[{ field: "title", operator: "regex", value: "[" }]] },
      { result: { webhooks: ["https://example.org"] } },
      { result: {} },
    ]) {
      expect(
        await db.handle({ type: "saveRules", rules: JSON.stringify([{ ...rule, ...broken }]) }),
      ).toEqual({ error: "invalid" })
    }
    expect((await db.handle({ type: "rules" })).rules).toEqual(rules)
  })
  it("sends opted-in priority alerts once per new post and honors explicit mute and block rules", async () => {
    const notify = vi.fn()
    const download = vi.fn<typeof import("./rss-parser").downloadText>().mockResolvedValue(xml)
    const db = new RssDatabase(":memory:", protector, notify, download)
    dbs.push(db)
    const id = (await db.handle({ type: "add", url })).id!
    const refresh = async (num: number, alerts: string[]) => {
      download.mockResolvedValue(result(`<feed>${article(num)}</feed>`))
      await db.handle({ type: "refresh" })
      expect(notify.mock.calls.at(-1)?.[0].alerts).toEqual(alerts)
    }
    await db.handle({ type: "setFollowLevel", id, level: "priority" })
    await refresh(60, [])
    await db.handle({ type: "priorityAlerts", id, enabled: true })
    await refresh(60, [])
    await refresh(61, ["Test 61"])
    await refresh(61, [])
    const apply = async (result: Record<string, boolean>) => {
      expect(
        await db.handle({
          type: "saveRules",
          rules: JSON.stringify([{ ...rule, condition: [], result }]),
        }),
      ).toEqual({})
    }
    await apply({ newEntryNotification: true })
    await refresh(62, ["Test 62"])
    await apply({ silence: true })
    await refresh(63, [])
    await apply({ block: true })
    await refresh(64, [])
    await db.handle({ type: "saveRules", rules: "[]" })
    await db.handle({ type: "setFollowLevel", id, level: "occasional" })
    await refresh(65, [])
    await db.handle({ type: "setFollowLevel", id, level: "priority" })
    expect(db.snapshot().feeds[0]?.priorityAlerts).toBe(0)
    await refresh(66, [])
  })
  it("suppresses backfill alerts, batches fresh items once and makes blocking reversible", async () => {
    const notify = vi.fn()
    const download = vi.fn<typeof import("./rss-parser").downloadText>().mockResolvedValue(xml)
    const db = new RssDatabase(":memory:", protector, notify, download)
    dbs.push(db)
    const all = { ...rule, condition: [] }
    const mute = { ...rule, result: { silence: true } }
    const block = { ...rule, result: { block: true } }
    const set = (rules: unknown[]) => db.handle({ type: "saveRules", rules: JSON.stringify(rules) })
    await set([all, block])
    await db.handle({ type: "add", url })
    expect(notify).toHaveBeenLastCalledWith({ alerts: [], ai: [] })
    expect(db.snapshot().items).toHaveLength(23)
    await set([all, { ...block, result: { block: true, disabled: true } }, mute])
    expect(db.snapshot().items).toHaveLength(25)
    download.mockResolvedValue(result(`<feed>${article(40)}${article(41)}</feed>`))
    await db.handle({ type: "refresh" })
    expect(notify).toHaveBeenLastCalledWith({
      alerts: ["Test 40", "Test 41"],
      ai: expect.any(Array),
    })
    expect(notify.mock.calls.at(-1)?.[0].ai).toHaveLength(2)
    await db.handle({ type: "refresh" })
    expect(notify).toHaveBeenLastCalledWith({ alerts: [], ai: [] })
    await set([all, { ...mute, condition: [] }])
    download.mockResolvedValue(result(`<feed>${article(42)}</feed>`))
    await db.handle({ type: "refresh" })
    expect(db.snapshot().items.find((i) => i.title === "Test 42")).toMatchObject({
      star: 1,
      read: 1,
    })
    expect(notify.mock.calls.at(-1)?.[0].alerts).toEqual([])
  })
})

it("reads recent items cold, without archived, hidden or blocked items", async () => {
  const { db } = create()
  const block = {
    name: "skip",
    condition: [[{ field: "entry_title", operator: "eq", value: "Test 2" }]],
    result: { block: true },
  }
  await db.handle({ type: "saveRules", rules: JSON.stringify([block]) })
  const { id } = await db.handle({ type: "add", url })
  const first = db.snapshot().items[0]!
  await db.handle({ type: "hideEntry", id: first.id, hidden: true })
  const { recent } = await db.handle({ type: "recent" })
  expect(recent).toHaveLength(20)
  expect(recent?.some((row) => row.id === first.id || row.title === "Test 2")).toBe(false)
  await db.handle({ type: "star", ids: [first.id], value: true })
  await db.handle({ type: "remove", id: id! })
  expect((await db.handle({ type: "recent" })).recent).toEqual([])
})
it("matches the final rule even in a thousand-rule set", async () => {
  const { db } = create()
  const rules = Array.from({ length: 1000 }, (_, i) => ({
    name: String(i),
    condition: [
      [{ field: "entry_title", operator: "eq", value: i === 999 ? "Test 4" : `absent${i}` }],
    ],
    result: { star: true },
  }))
  expect(await db.handle({ type: "saveRules", rules: JSON.stringify(rules) })).toEqual({})
  await db.handle({ type: "add", url })
  expect(
    db
      .snapshot()
      .items.filter((item) => item.star)
      .map((item) => item.title),
  ).toEqual(["Test 4"])
  expect((await db.handle({ type: "rules" })).rules).toEqual(JSON.stringify(rules))
})
it("uses only explicitly configured origins for public RSSHub routes", async () => {
  const direct = vi.fn<typeof import("./rss-parser").downloadText>().mockResolvedValue(xml)
  const offline = async () => {
    throw new Error("login")
  }
  const origin = "http://127.0.0.1:1200"
  const signal = new AbortController().signal
  const route = "rsshub://example/feed?limit=10"
  expect(await withHubFallback(route, signal, origin, offline, direct)).toEqual(xml)
  expect(direct).toHaveBeenCalledWith(
    `${origin}/example/feed?limit=10`,
    { Accept: expect.any(String) },
    signal,
  )
  for (const bad of [
    "http://example.org",
    "https://example.org/?key=123",
    "https://example.org/path",
    "https://foo@example.org",
  ])
    expect(() => fallbackOrigin(bad)).toThrow()
  await expect(withHubFallback(route, signal, "", offline, direct)).rejects.toThrow()
  await expect(
    withHubFallback("rsshub://example/feed?key=abc", signal, origin, offline, direct),
  ).rejects.toThrow()
  await expect(
    withHubFallback(
      route,
      signal,
      origin,
      async () => {
        throw new FeedBackoff(429, 1)
      },
      direct,
    ),
  ).rejects.toThrow()
  expect(direct).toHaveBeenCalledTimes(1)
})

describe("local OPML", () => {
  it("flags moved sites without grouping other feeds from the same host", async () => {
    const { db, download } = create()
    const xml =
      '<opml><body><outline title="Current" xmlUrl="https://new.example/rss"/></body></opml>'
    await db.handle({ type: "opml", xml, selected: [0] })
    const result = await db.handle({
      type: "opml",
      xml: `<opml><body>
      <outline title="Prior" xmlUrl="http://old.example/rss" htmlUrl="https://new.example/"/>
      <outline title="Another" xmlUrl="https://new.example/news" htmlUrl="https://new.example/"/>
      <outline title="Unrelated" xmlUrl="https://other.example/rss" htmlUrl="https://new.example/different/"/>
    </body></opml>`,
    })
    expect(result.opml?.map((row) => row.status)).toEqual(["possible", "new", "new"])
    expect(result.opml?.[0]?.match).toBe("Current")
    expect(download).not.toHaveBeenCalled()
  })
  const xml = `<opml version="2.0"><body><outline text="Tech"><outline title="Tools">
    <outline text="First &amp; second" xmlUrl="https://example.org/feed#anchor"/>
    <outline xmlUrl="https://example.org/feed"/>
    <outline xmlUrl="http://example.org/feed/"/>
    <outline xmlUrl="https://user:pass@example.org/"/>
    <outline xmlUrl="https://other.example.org/feed?key=secret&amp;b=1"/>
    <outline xmlUrl="rsshub://github/repos/abc"/>
  </outline></outline></body></opml>`
  const req = { type: "opml" as const, xml }
  it("previews offline, hides secrets and imports only checked rows, preserving folders and existing state", async () => {
    const { db, download } = create()
    const preview = (await db.handle(req)).opml!
    expect(preview.map((r) => r.status)).toEqual([
      "new",
      "duplicate",
      "possible",
      "invalid",
      "new",
      "new",
    ])
    expect(JSON.stringify(preview)).not.toMatch(/secret|pass/)
    expect(db.snapshot().feeds).toHaveLength(0)
    expect(await db.handle({ ...req, selected: [0, 1, 3, 4, 5] })).toEqual({ imported: 3 })
    const first = db.snapshot().feeds.find((f) => f.title === "First & second")!
    expect(first).toMatchObject({ category: "Tech / Tools", manualFolder: 1, checked: 0 })
    await db.handle({ type: "renameFeed", id: first.id, title: "Custom" })
    expect((await db.handle(req)).opml?.[0]?.status).toBe("existing")
    expect(await db.handle({ ...req, selected: [0, 4, 5] })).toEqual({ imported: 0 })
    expect(db.snapshot().feeds.find((f) => f.id === first.id)?.title).toBe("Custom")
    expect(download).not.toHaveBeenCalled()
    await db.handle({ type: "refresh", id: first.id })
    expect(db.snapshot().items.length).toBeGreaterThan(0)
  })
  it("rejects unsafe or broken files and invalid selections without partial writes", async () => {
    const { db } = create()
    for (const bad of ["<opml/>", xml.slice(0, -3), "<!DOCTYPE opml>" + xml]) {
      expect(await db.handle({ ...req, xml: bad, selected: [0] })).toEqual({ error: "invalid" })
    }
    expect(await db.handle({ ...req, selected: [0, 8] })).toEqual({ error: "invalid" })
    expect(db.snapshot().feeds).toHaveLength(0)
  })
})
