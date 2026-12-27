import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"

import { join } from "pathe"
import { expect, it, vi } from "vitest"

import { fetchPhoto, imageType } from "./offline-photos"
import { RssDatabase } from "./rss-db"

const photo = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
  "base64",
)
const url = "https://sample.org/image.png?a=2&b=3"
const device = (prefix: string) => ({
  encryptString: (s: string) => Buffer.from(prefix + s),
  decryptString: (v: Buffer) => {
    if (!v.toString().startsWith(prefix)) throw new Error("different machine")
    return v.toString().slice(prefix.length)
  },
})
it("validates redirects and excludes credentials", async () => {
  const fetcher = vi.fn(
    async () =>
      new Response(null, { status: 302, headers: { location: "https://127.0.0.1/photo" } }),
  )
  await expect(
    fetchPhoto(
      url,
      async (u) => u.hostname === "sample.org",
      fetcher,
      new AbortController().signal,
    ),
  ).rejects.toThrow("url")
  expect(fetcher).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ credentials: "omit", redirect: "manual" }),
  )
  expect(() => imageType(Buffer.from("<html>not an image</html>"))).toThrow()
})
it("restores offline images and rewraps feeds on another device, rolling back truncated imports", async () => {
  const folder = mkdtempSync(join(tmpdir(), "folo-images-"))
  const load = vi.fn(async () => photo)
  const source = new RssDatabase(
    ":memory:",
    device("one"),
    () => {},
    async () => ({
      status: 200 as const,
      base: "https://sample.org/feed",
      mime: "application/xml",
      etag: "",
      modified: "",
      text: "<feed><title>Example</title><entry><id>x</id><title>First</title></entry></feed>",
    }),
    undefined,
    load,
  )
  const dest = new RssDatabase(":memory:", device("two"), () => {})
  const file = join(folder, "data.folobackup")
  const req = {
    type: "migration" as const,
    password: "test-only-23",
    restore: false,
    highlights: [],
  }
  try {
    await source.handle({ type: "add", url: "https://sample.org/feed" })
    expect(source.snapshot().feeds).toHaveLength(1)
    const article = {
      remoteId: "8873",
      url: "https://sample.org/post",
      content: `<p>Hello</p><img src="${url}">`,
      source: "Example",
      title: "ABC",
      published: Date.now(),
      favorite: true,
    }
    const saved = await source.handle({ type: "saveArticle", article })
    expect(saved.id).toBeTruthy()
    expect(await source.photos.favorites()).toEqual({ total: 1, failed: 0 })
    await source.photos.favorites()
    expect(load).toHaveBeenCalledTimes(1)
    source.migrate(req, file, "")
    const bytes = readFileSync(file)
    expect(bytes.includes("sample.org")).toBe(false)
    const restore = { ...req, restore: true }
    expect(() =>
      dest.migrate({ ...restore, password: "incorrect" }, file, join(folder, "bad")),
    ).toThrow()
    const backup = join(folder, "good")
    expect(dest.migrate(restore, file, backup).highlights).toEqual([])
    expect(existsSync(backup)).toBe(true)
    expect(dest.snapshot().photos).toEqual(source.snapshot().photos)
    const { id } = dest.snapshot().feeds[0]!
    expect((await dest.handle({ type: "feedAddress", id })).address).toBe("https://sample.org/feed")
    const uid = dest.photos.index()[url]!.split("/").at(-1)!
    expect(Buffer.from(await dest.photos.response(uid).arrayBuffer())).toEqual(photo)
    await dest.handle({ type: "star", ids: [saved.id!], value: false })
    writeFileSync(file, bytes.subarray(0, -1))
    expect(() => dest.migrate(restore, file, join(folder, "truncated"))).toThrow()
    expect(dest.snapshot().items.some((item) => item.star)).toBe(false)
    expect(dest.snapshot().feeds).toHaveLength(1)
  } finally {
    source.close()
    dest.close()
    rmSync(folder, { recursive: true, force: true })
  }
})

it("stages encrypted portable settings until acknowledgement and provides a full rollback package", async () => {
  const folder = mkdtempSync(join(tmpdir(), "portable-"))
  const a = new RssDatabase(":memory:", device("a"), () => {})
  const b = new RssDatabase(":memory:", device("b"), () => {})
  try {
    const req = {
      type: "migration" as const,
      restore: false,
      password: "test-only-24",
      highlights: [],
    }
    const current = { native: "private-provider-key", client: "private-chat".repeat(360000) }
    const previous = { native: "previous", client: "old" }
    const file = join(folder, "new.folobackup")
    const backup = join(folder, "old.folobackup")
    const prepare = vi.fn()
    await a.handle({ type: "folder", action: "create", name: "Sample" })
    a.usage.record("first", "chat", { input: 1, output: 2, total: 3, unsplit: 0 })
    b.usage.record("previous", "chat", undefined)
    a.migrate(req, file, "", { current, prepare })
    const bytes = readFileSync(file)
    expect(bytes.includes("private-provider-key")).toBe(false)
    expect(bytes.includes("private-chat")).toBe(false)
    const restore = { ...req, restore: true }
    b.migrate(restore, file, backup, { current: previous, prepare })
    expect(prepare).toHaveBeenCalledWith(current)
    b.usage.record("previous", "chat", undefined)
    b.finishRestore(false)
    expect(b.usage.read("all").rows).toMatchObject([{ model: "previous", calls: 2 }])
    expect(b.snapshot().folders).toEqual([])
    b.migrate(restore, file, join(folder, "old2"), { current: previous, prepare })
    b.finishRestore(true)
    expect(b.usage.read("all").rows).toMatchObject([{ model: "first", total: 3 }])
    expect(b.snapshot().folders).toEqual(["Sample"])
    b.migrate(restore, backup, join(folder, "old3"), { current, prepare })
    expect(prepare).toHaveBeenLastCalledWith(previous)
    b.finishRestore(true)
    expect(b.usage.read("all").rows).toMatchObject([{ model: "previous", calls: 1 }])
    expect(b.snapshot().folders).toEqual([])
    writeFileSync(file, bytes.subarray(0, -2))
    expect(() =>
      b.migrate(restore, file, join(folder, "old4"), { current: previous, prepare }),
    ).toThrow()
    expect(prepare).toHaveBeenCalledTimes(3)
    expect(b.snapshot().folders).toEqual([])
  } finally {
    a.close()
    b.close()
    rmSync(folder, { recursive: true, force: true })
  }
})
