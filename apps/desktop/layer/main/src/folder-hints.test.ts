import { describe, expect, it, vi } from "vitest"
import { collectFolderHints } from "./folder-hints"
import { RssDatabase } from "./rss-db"
import type { downloadText } from "./rss-parser"

function setup() {
  const read = vi
    .fn<typeof downloadText>()
    .mockImplementation(async (base, _, _signal, _service, check) => {
      if (!(await check!(new URL(base)))) throw new Error("blocked")
      return {
        status: 200,
        base,
        mime: "text/html",
        etag: "",
        modified: "",
        text: '<html><head><meta name="description" content="Reading books https://hidden.org/t?a=1 person@host.com token=abc"></head><body>Private content</body></html>',
      }
    })
  const guard = vi.fn(async (u: URL) => u.hostname === "example.org")
  const stop = new AbortController()
  return { read, guard, stop }
}

describe("public website hints", () => {
  it("uses one public homepage per origin, strips paths, contact addresses and credential parameters", async () => {
    const { read, guard, stop } = setup()
    const hints = await collectFolderHints(
      [
        { id: "a", home: "https://example.org/feed?key=SECRET" },
        { id: "b", home: "https://example.org/user/token" },
      ],
      read,
      guard,
      stop.signal,
    )
    expect(read).toHaveBeenCalledTimes(1)
    expect(read.mock.calls[0]![0]).toBe("https://example.org/")
    expect(hints.a).toEqual({ host: "example.org", description: "Reading books" })
    expect(hints.b).toEqual(hints.a)
    const allow = read.mock.calls[0]![4]!
    expect(await allow(new URL("https://example.org/?private=1"))).toBe(false)
    expect(await allow(new URL("https://other.org/"))).toBe(false)
    expect(await allow(new URL("https://127.0.0.1/"))).toBe(false)
    expect(guard).toHaveBeenCalledTimes(1)
  })
  it("omits non-public hosts and degrades gracefully on failures", async () => {
    const { read, guard, stop } = setup()
    const addresses = [
      "https://example.org:8443",
      "http://localhost",
      "https://127.0.0.1/",
      "http://printer.local",
      "rsshub://twitter/user/id",
      "https://name:secret@example.org/",
      "https://private.org",
    ]
    expect(
      await collectFolderHints(
        addresses.map((home, i) => ({ id: String(i), home })),
        read,
        guard,
        stop.signal,
      ),
    ).toEqual({})
    expect(guard).toHaveBeenCalledTimes(1)
    read.mockImplementationOnce(async (base, _, _signal, _service, check) => {
      await check!(new URL(base))
      throw Error("offline")
    })
    expect(
      await collectFolderHints(
        [{ id: "x", home: "https://example.org" }],
        read,
        guard,
        stop.signal,
      ),
    ).toEqual({ x: { host: "example.org" } })
  })
  it("stops waiting for a stalled host on cancel", async () => {
    const { read, guard, stop } = setup()
    read.mockImplementationOnce(() => new Promise(() => {}))
    const result = collectFolderHints(
      [{ id: "x", home: "https://example.org" }],
      read,
      guard,
      stop.signal,
    )
    stop.abort()
    expect(await result).toEqual({})
  })
  it("removes only confirmed empty names in the same transaction, preserving articles and pause state", async () => {
    const { read } = setup()
    const db = new RssDatabase(
      ":memory:",
      { encryptString: (v: string) => Buffer.from(v), decryptString: (v: Buffer) => v.toString() },
      () => {},
      read,
    )
    try {
      read.mockResolvedValueOnce({
        status: 200,
        base: "https://example.org/feed",
        mime: "application/xml",
        etag: "",
        modified: "",
        text: '<feed><title>Test</title><entry><id>p</id><title>First</title><link href="/one"/><content>Post</content></entry></feed>',
      })
      const { id } = await db.handle({ type: "add", url: "https://example.org/feed" })
      expect(id).toBeTruthy()
      for (const name of ["Used", "Old", "Empty"])
        await db.handle({ type: "folder", action: "create", name })
      await db.handle({ type: "moveFeed", id: id!, folder: "Old" })
      await db.handle({ type: "pause", id: id!, paused: true })
      const before = db.snapshot()
      expect(before.feeds[0]!.paused).toBe(1)
      expect(before.items.length).toBe(1)
      const pruneFolders = before.folders!
      await db.handle({ type: "folder", action: "create", name: "Later" })
      const assignments = [{ id: id!, folder: "Used", topic: "Reading" }]
      expect((await db.handle({ type: "organize", assignments: [], pruneFolders })).error).toBe(
        "invalid",
      )
      expect(db.snapshot().folders).toContain("Old")
      await db.handle({ type: "organize", assignments })
      expect(db.snapshot().folders).toContain("Empty")
      await db.handle({ type: "organize", assignments, pruneFolders })
      expect(db.snapshot().folders).toEqual(["Used", "Later"])
      expect(db.snapshot().feeds[0]).toMatchObject({ paused: 1, category: "Used", manualFolder: 0 })
      expect(db.snapshot().items).toEqual(before.items)
    } finally {
      db.close()
    }
  })
})
