import { randomUUID } from "node:crypto"
import { mkdir, rename, unlink, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

import type { DeviceRequest, DeviceResult, HtmlArticle } from "@follow/shared/device-rss"
import { isDeviceId } from "@follow/shared/device-rss"
import { readabilityFromHtml } from "@follow-app/readability"
import type { BrowserWindow } from "electron"
import { dialog, shell } from "electron"

import type { ArchiveEntry, HtmlLabels } from "./html-page"
import { archiveIndex, articlePage, day, parseArticle } from "./html-page"
import { i18n, t } from "./lib/i18n"
import { webURL } from "./rss-content"
import type { RssDatabase } from "./rss-db"
import { publicHost } from "./rss-db"
import { downloadText } from "./rss-parser"

type Request = Extract<DeviceRequest, { type: "exportHtml" }>

export function safeName(value: string) {
  const name =
    value
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "_")
      .trim()
      .slice(0, 72)
      .replace(/[\uD800-\uDBFF]$/, "")
      .replace(/[ .]+$/, "") || "_"
  return /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\s*(\.|$)/i.test(name) ? "_" + name : name
}
function uniqueName(base: string, used: Set<string>) {
  let candidate = base
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})`
  used.add(candidate.toLowerCase())
  return candidate
}
export function fileLayout(articles: HtmlArticle[], l: HtmlLabels): ArchiveEntry[] {
  const directories = new Map<string, { directory: string; files: Set<string> }>()
  const used = new Set(["index.html"])
  return articles.map((a) => {
    const key = a.folder || l.uncategorized
    let dir = directories.get(key)
    if (!dir) {
      dir = { directory: uniqueName(safeName(key), used), files: new Set() }
      directories.set(key, dir)
    }
    const file =
      uniqueName(
        safeName([day(a.published), a.title || l.untitled].filter(Boolean).join(" ")),
        dir.files,
      ) + ".html"
    return { ...a, directory: dir.directory, file }
  })
}

async function newArchive(parent: string, label: string) {
  for (let n = 1; ; n++) {
    const dir = join(parent, n === 1 ? label : `${label} (${n})`)
    try {
      await mkdir(dir)
      return dir
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    }
  }
}

function* buffered(chunks: Iterable<string>) {
  let part = ""
  for (const chunk of chunks) {
    part += chunk
    if (part.length >= 65536) {
      yield part
      part = ""
    }
  }
  if (part) yield part
}
async function savePage(path: string, chunks: Iterable<string>) {
  const temp = join(dirname(path), `.${randomUUID()}.tmp`)
  try {
    await writeFile(temp, buffered(chunks), { flag: "wx" })
    await rename(temp, path)
  } catch (err) {
    await unlink(temp).catch(() => {})
    throw err
  }
}

// Only explicit excerpts are supplemented. No account session, feed credentials or AI calls.
async function supplement(a: HtmlArticle, excerpt: string) {
  try {
    const url = webURL(a.url)
    if (!(await publicHost(url, true))) return
    const page = await downloadText(url.href, { Accept: "text/html" }, AbortSignal.timeout(12000))
    if (page.status !== 200 || !page.mime.includes("text/html")) return
    const article = readabilityFromHtml(page.base, page.text)
    if (!article?.content) return
    const text = article.textContent?.replace(/\s+/g, "") || ""
    const start = excerpt.replace(/\s+/g, "").slice(0, 24)
    const original = excerpt.replace(/\s+/g, "")
    const heading = a.title.replace(/\s+/g, "")
    const matched =
      original === heading || start.length < 12
        ? !heading ||
          (article.title || "").replace(/\s+/g, "").includes(heading.slice(0, 16)) ||
          text.includes(heading.slice(0, 16))
        : text.includes(start)
    if (!matched || text.length < original.length + 60) return
    a.content = article.content
    a.author ||= article.byline || undefined
  } catch {
    // Keep the local article and label the excerpt in the exported page.
  }
}

function labels(): HtmlLabels {
  return {
    lang: i18n.language || "en",
    archive: t("html.archive"),
    original: t("html.original"),
    missing: t("html.missing"),
    summary: t("html.summary"),
    media: t("html.media"),
    untitled: t("html.untitled"),
    uncategorized: t("html.uncategorized"),
  }
}
function singleEntry(db: RssDatabase, entry: HtmlArticle) {
  if (typeof entry.id !== "string" || !entry.id) throw new Error("id")
  if (isDeviceId(entry.id)) {
    const [local] = db.htmlEntries(entry.id)
    if (!local) throw new Error("article")
    return { ...local, author: entry.author || local.author, content: entry.content }
  }
  return { ...entry, content: entry.content || "" }
}

export async function exportHtml(
  parent: BrowserWindow,
  db: RssDatabase,
  req: Request,
): Promise<DeviceResult> {
  const l = labels()
  const bulk = req.mode === "favorites"
  const entries = fileLayout(
    bulk
      ? db.htmlEntries(undefined, t("html.clipFolder"), req.includeHidden)
      : [singleEntry(db, req.entry)],
    l,
  )
  if (!entries.length) return { htmlCount: 0 }
  const canceled = { canceled: true }
  let destination: string
  if (bulk) {
    const selected = await dialog.showOpenDialog(parent, {
      title: l.archive,
      properties: ["openDirectory", "createDirectory"],
    })
    if (selected.canceled || !selected.filePaths[0]) return canceled
    destination = selected.filePaths[0]
  } else {
    const selected = await dialog.showSaveDialog(parent, {
      defaultPath: entries[0]!.file,
      filters: [{ name: "HTML", extensions: ["html"] }],
    })
    if (selected.canceled || !selected.filePath) return canceled
    if (!/\.html?$/i.test(selected.filePath)) return { error: "invalid" }
    destination = selected.filePath
  }
  const progress = (current: number) => {
    if (!parent.isDestroyed())
      parent.webContents.send("html-export-progress", current, entries.length)
  }
  // Collect only image references. Full article bodies and image blobs stay in SQLite.
  const urls = new Set<string>()
  const read = (a: HtmlArticle) => parseArticle(a.content ?? db.htmlBody(a.id), a.url, a.title)
  let excerpts = 0
  for (const [index, a] of entries.entries()) {
    progress(index + 1)
    let parsed = read(a)
    if (parsed.excerpt && a.url && !a.id.startsWith("clip-")) {
      await supplement(a, parsed.text)
      if (a.content) parsed = read(a)
    }
    if (parsed.excerpt) excerpts++
    for (const src of parsed.urls) urls.add(src)
    if (index % 16 === 15) await new Promise<void>((resolve) => setImmediate(resolve))
  }
  let missing = 0
  while (urls.size) {
    const { failed } = await db.photos.prepare([...urls])
    if (!failed) break
    const { response } = await dialog.showMessageBox(parent, {
      type: "warning",
      message: t("html.retryHint", { count: failed }),
      buttons: [t("html.retry"), t("html.continue"), t("html.cancel")],
      cancelId: 2,
      defaultId: 0,
    })
    if (response === 2) return canceled
    if (response === 1) break
  }
  const root = bulk ? await newArchive(destination, safeName(l.archive)) : dirname(destination)
  const target = bulk ? join(root, "index.html") : destination
  const dirs = new Set<string>()
  let saved = 0
  try {
    for (const a of entries) {
      const dir = join(root, a.directory)
      if (bulk && !dirs.has(dir)) {
        await mkdir(dir)
        dirs.add(dir)
      }
      await savePage(
        bulk ? join(dir, a.file) : target,
        articlePage(
          a,
          read(a),
          l,
          (src) => db.photos.embedded(src),
          bulk,
          () => {
            missing++
          },
          req.readingStyle,
        ),
      )
      saved++
    }
    if (bulk) await savePage(target, [archiveIndex(entries, l)])
  } catch {
    if (bulk)
      await dialog.showMessageBox(parent, {
        type: "error",
        message: t("html.partial", { count: saved }),
        detail: root,
      })
    return { error: "failed" }
  }
  const detail = [
    target,
    missing ? t("html.incomplete", { count: missing }) : "",
    excerpts ? t("html.excerpts", { count: excerpts }) : "",
  ]
    .filter(Boolean)
    .join("\n")
  const { response } = await dialog.showMessageBox(parent, {
    type: "info",
    message: t("html.done", { count: saved }),
    detail,
    buttons: [t("html.reveal"), t("html.close")],
    cancelId: 1,
    defaultId: 1,
  })
  if (response === 0) shell.showItemInFolder(target)
  return { htmlCount: saved }
}
