import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { BrowserWindow } from "electron"
import { describe, expect, it, vi } from "vitest"

import { exportHtml } from "./html-export"
import type { RssDatabase } from "./rss-db"

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  show: vi.fn(async () => ({ response: 1 })),
  download: vi.fn(),
  allow: vi.fn(),
}))
vi.mock("electron", () => ({
  dialog: { showSaveDialog: mocks.save, showMessageBox: mocks.show },
  shell: {},
}))
vi.mock("./lib/i18n", () => ({ i18n: { language: "en" }, t: (s: string) => s }))
vi.mock("./rss-db", () => ({ publicHost: mocks.allow }))
vi.mock("./rss-parser", () => ({ downloadText: mocks.download }))

const parent = {
  isDestroyed: () => false,
  webContents: { send: vi.fn() },
} as unknown as BrowserWindow
const entry = {
  id: "cloud1",
  url: "https://example.org/posts/1",
  title: "An article on local reading",
  source: "Example",
  published: 1,
  content: "<p>点击查看原文&gt;</p>",
}
describe("supplementing excerpts", () => {
  it.each(["matching", "unrelated", "private"] as const)(
    "checks %s page before saving",
    async (kind) => {
      const dir = await mkdtemp(join(tmpdir(), "yedao-export-"))
      const filePath = join(dir, "test.html")
      try {
        mocks.save.mockResolvedValue({ filePath, canceled: false })
        mocks.allow.mockResolvedValue(kind !== "private")
        const title = kind === "matching" ? entry.title : "Other site"
        mocks.download.mockReset().mockResolvedValue({
          base: entry.url,
          status: 200,
          mime: "text/html",
          text: `<html><head><title>${title}</title></head><body><article><h1>${title}</h1><p>${"This sentence stands in for the complete article. ".repeat(20)}</p></article></body></html>`,
        })
        const result = await exportHtml(parent, {} as RssDatabase, {
          type: "exportHtml",
          mode: "single",
          entry,
        })
        expect(result.htmlCount).toBe(1)
        const doc = await readFile(filePath, "utf8")
        expect(mocks.download).toHaveBeenCalledTimes(kind === "private" ? 0 : 1)
        expect(doc.includes("complete article")).toBe(kind === "matching")
        expect(doc.includes("<aside>")).toBe(kind !== "matching")
      } finally {
        await unlink(filePath).catch(() => {})
        await rmdir(dir)
      }
    },
  )
})
