import { wechatArticle } from "@follow/shared/device-rss"
import { describe, expect, it, vi } from "vitest"

import { RssDatabase } from "./rss-db"
import type { downloadText } from "./rss-parser"
import { authorFeeds, WechatFeeds, type ReadWechat } from "./wechat-feed"

const seed = "https://mp.weixin.qq.com/s/abcdef123_test"
const info = { name: "Demo", text: "欢迎订阅我们的Substack\ndemo.substack.com", links: [] }
const link = (n: number) => ({
  url: "http://mp.weixin.qq.com/s?__biz=abc&mid=" + n + "&idx=1&sn=xyz&scene=123",
  title: "Post " + n,
})
const album = { name: "Demo", label: "Series · 目录", items: [link(1), link(2), link(2)] }
const protector = {
  encryptString: (s: string) => Buffer.from(s),
  decryptString: (v: Buffer) => v.toString(),
}
const ok = () => Promise.resolve(true)
const stop = new AbortController().signal

describe("public WeChat discovery", () => {
  it("restricts article origins and never stores sharing or session parameters", () => {
    expect(wechatArticle(seed + "?scene=1&key=abc")?.href).toBe(seed)
    expect(wechatArticle(link(1).url)?.href).toBe(
      "https://mp.weixin.qq.com/s?__biz=abc&mid=1&idx=1&sn=xyz",
    )
    for (const bad of [
      "https://mp.weixin.qq.com.evil.example/s/abcde",
      "https://mp.weixin.qq.com/mp/wappoc_appmsgcaptcha",
      seed.replace("https://", "https://guest@"),
      seed.replace(".com", ".com:3000"),
    ])
      expect(wechatArticle(bad)).toBeUndefined()
  })
  it("only considers feed offers, not arbitrary links", () => {
    expect(authorFeeds(info)).toEqual(["https://demo.substack.com/feed"])
    expect(
      authorFeeds({
        ...info,
        text: "Go to a.substack.com or https://example.org/article",
        links: [
          { label: "RSS", href: "https://example.com/public.xml" },
          { label: "test", href: "https://example.com/posts/1" },
          { label: "RSS", href: "https://user:pwd@example.com/rss" },
          { label: "RSS", href: "https://example.com/feed?key=secret" },
        ],
      }),
    ).toEqual(["https://example.com/public.xml"])
  })
  it("prefers a parsed feed, gates redirect hosts and avoids opening the directory", async () => {
    const visit = vi.fn<ReadWechat>(async (_url, _allow, signal, accept) => {
      if (await accept!(info, signal)) return
      throw new Error("should not inspect album")
    })
    const download = vi.fn<typeof downloadText>(async (url, _headers, _signal, _service, gate) => {
      expect(await gate!(new URL(url))).toBe(true)
      expect(await gate!(new URL("https://example.org/feed"))).toBe(false)
      return {
        status: 200,
        base: url,
        mime: "application/xml",
        etag: "",
        modified: "",
        text: "<rss><channel><title>Demo</title><item><title>RSS test</title><link>https://example.com/</link></item></channel></rss>",
      }
    })
    const reader = new WechatFeeds(visit, download, ok)
    expect((await reader.discover(new URL(seed), stop, () => false)).feeds).toEqual([
      {
        url: "https://demo.substack.com/feed",
        wechat: "rss",
        title: "Demo",
        first: "RSS test",
        count: 1,
        subscribed: false,
      },
    ])
  })
  it("falls back after a failed offer, handles absent and blocked pages", async () => {
    const download = vi.fn<typeof downloadText>().mockRejectedValue(new Error("network"))
    const visit = vi.fn<ReadWechat>(async (_url, _allow, signal, accept) => {
      if (!(await accept!(info, signal))) return album
    })
    const reader = new WechatFeeds(visit, download, ok)
    expect((await reader.discover(new URL(seed), stop, () => false)).feeds?.[0]).toMatchObject({
      title: "Demo · Series",
      wechat: "album",
      count: 2,
      first: "Post 2",
    })
    visit.mockResolvedValueOnce({ ...album, items: [] }).mockResolvedValueOnce(undefined)
    expect((await reader.discover(new URL(seed), stop, () => false)).reason).toBe("wechatEmpty")
    expect((await reader.discover(new URL(seed), stop, () => false)).reason).toBe("wechatBlocked")
  })
  it("reuses previews, keeps subscription identity, read state and saved articles after refresh failure", async () => {
    const visit = vi.fn<ReadWechat>().mockResolvedValue(album)
    const download = vi.fn<typeof downloadText>().mockRejectedValue(new Error("unexpected fetch"))
    const db = new RssDatabase(
      ":memory:",
      protector,
      () => {},
      download,
      undefined,
      undefined,
      undefined,
      visit,
    )
    try {
      const result = await db.handle({ type: "discover", url: seed })
      expect(result.feeds?.[0]?.wechat).toBe("album")
      const { id } = await db.handle({ type: "add", url: seed })
      expect(id).toBeTruthy()
      expect(visit).toHaveBeenCalledTimes(1)
      const first = db.snapshot().items[0]!
      expect(db.snapshot().items).toHaveLength(2)
      await db.handle({ type: "read", ids: [first.id], value: true })
      await db.handle({ type: "star", ids: [first.id], value: true })
      expect((await db.handle({ type: "discover", url: seed + "x" })).feeds?.[0]?.subscribed).toBe(
        true,
      )
      expect((await db.handle({ type: "add", url: seed + "x" })).id).toBe(id)
      expect(db.snapshot().feeds).toHaveLength(1)
      visit.mockResolvedValue({ ...album, items: [link(1), link(2), link(3)] })
      await db.handle({ type: "refresh", id })
      await db.handle({ type: "refresh", id })
      expect(db.snapshot().items).toHaveLength(3)
      visit
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ ...album, label: "another collection" })
      for (let i = 0; i < 2; i++)
        expect((await db.handle({ type: "refresh", id })).error).toBeTruthy()
      expect(db.snapshot().items).toHaveLength(3)
      expect(db.snapshot().items.find((i) => i.id === first.id)).toMatchObject({
        read: 1,
        star: 1,
      })
      expect(download).not.toHaveBeenCalled()
    } finally {
      db.close()
    }
  })
})
