import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto"
import { closeSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs"
import type { DatabaseSync, SQLInputValue } from "node:sqlite"

import type { SpotlightRule } from "@follow/shared/spotlight"

import { validUsageRow } from "./byok-usage"
import { imageKey, imageType } from "./offline-photos"
import { webURL } from "./rss-content"
import { compileRules } from "./rss-rules"

type Protector = {
  encryptString: (value: string) => Uint8Array
  decryptString: (bytes: Buffer) => string
}
const tables = [
  "sources",
  "source_meta",
  "items",
  "feed_health",
  "web_archives",
  "smart_folders",
  "named_folders",
  "article_aliases",
  "archived_names",
  "feed_samples",
  "device_rules",
  "device_matches",
  "offline_images",
  "removed_items",
  "usage_daily",
]
const magic = Buffer.from("FOLOBYOK1")
export type Extras = { client: string; native: string }
export type RestoreHooks = {
  current: Extras
  prepare: (extras: Extras) => void
}
const maxExtra = 256 * 1024 * 1024
const maxFrame = 40 * 1024 * 1024
const keyFor = (password: string, salt: Buffer) => {
  if (typeof password !== "string" || password.length < 8 || password.length > 256)
    throw new Error("password")
  return scryptSync(password, salt, 32, { N: 32768, maxmem: 64 * 1024 * 1024 })
}
function columns(db: DatabaseSync, table: string) {
  return db
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((c) => String(c.name))
}
function field(table: string) {
  return table === "sources" ? "endpoint" : table === "device_rules" ? "data" : ""
}

// A fresh key per archive and a monotonically increasing nonce per frame.
// The final authenticated record distinguishes a complete archive from a truncated one.
function nonce(index: number) {
  const bytes = Buffer.alloc(12)
  bytes.writeBigUInt64BE(BigInt(index), 4)
  return bytes
}
export function exportLibrary(
  db: DatabaseSync,
  protector: Protector,
  path: string,
  password: string,
  highlights: SpotlightRule[],
  extras?: Extras,
) {
  const temp = `${path}.${randomBytes(8).toString("hex")}.part`
  const salt = randomBytes(16)
  const key = keyFor(password, salt)
  let index = 0
  try {
    const file = openSync(temp, "wx", 0o600)
    try {
      writeFileSync(file, Buffer.concat([magic, salt]))
      const write = (data: unknown) => {
        const clear = Buffer.from(JSON.stringify(data))
        if (clear.length > maxFrame) throw new Error("size")
        const cipher = createCipheriv("aes-256-gcm", key, nonce(index++))
        const length = Buffer.alloc(4)
        length.writeUInt32BE(clear.length)
        writeFileSync(
          file,
          Buffer.concat([length, cipher.update(clear), cipher.final(), cipher.getAuthTag()]),
        )
      }
      checkHighlights(highlights)
      if (extras) {
        const payload = JSON.stringify(extras)
        if (payload.length > maxExtra) throw new Error("size")
        write({ version: 2, highlights, size: payload.length })
        for (let i = 0; i < payload.length; i += 4 * 1024 * 1024)
          write(payload.slice(i, i + 4 * 1024 * 1024))
      } else write(highlights)
      for (const table of tables) {
        const names = columns(db, table)
        const secret = field(table)
        write([table, names])
        const order = table === "usage_daily" ? "day,feature,model" : "rowid"
        for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).iterate()) {
          write(
            names.map((name) => {
              const v = row[name]
              if (v instanceof Uint8Array) {
                if (name === secret) return protector.decryptString(Buffer.from(v))
                if (table === "offline_images" && name === "data")
                  return Buffer.from(v).toString("base64")
                throw new Error("column")
              }
              return v
            }),
          )
        }
        write(null)
      }
      write("complete")
    } finally {
      closeSync(file)
    }
    renameSync(temp, path)
  } finally {
    key.fill(0)
    rmSync(temp, { force: true })
  }
}
function readExact(file: number, len: number) {
  const data = Buffer.alloc(len)
  let offset = 0
  while (offset < len) {
    const n = readSync(file, data, offset, len - offset, null)
    if (!n) throw new Error("truncated")
    offset += n
  }
  return data
}
function checkHighlights(value: unknown): asserts value is SpotlightRule[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (v: SpotlightRule) =>
        !v ||
        typeof v.id !== "string" ||
        typeof v.pattern !== "string" ||
        !["regex", "keyword"].includes(v.patternType) ||
        typeof v.caseSensitive !== "boolean" ||
        typeof v.enabled !== "boolean" ||
        !/^#[\da-f]{6}$/i.test(v.color),
    )
  )
    throw new Error("spotlight")
}
export function restoreLibrary(
  db: DatabaseSync,
  protector: Protector,
  path: string,
  password: string,
  backup: string,
  oldHighlights: SpotlightRule[],
  hooks?: RestoreHooks,
) {
  const file = openSync(path, "r")
  try {
    if (!readExact(file, magic.length).equals(magic)) throw new Error("format")
    const key = keyFor(password, readExact(file, 16))
    let index = 0
    const read = (): unknown => {
      const len = readExact(file, 4).readUInt32BE()
      if (len > maxFrame) throw new Error("size")
      const dec = createDecipheriv("aes-256-gcm", key, nonce(index++))
      const clear = dec.update(readExact(file, len))
      dec.setAuthTag(readExact(file, 16))
      return JSON.parse(Buffer.concat([clear, dec.final()]).toString("utf8"))
    }
    try {
      const first = read()
      let highlights: unknown = first
      let extras: Extras | undefined
      if (first && typeof first === "object" && "version" in first && first.version === 2) {
        if (
          !hooks ||
          !("highlights" in first) ||
          !("size" in first) ||
          typeof first.size !== "number" ||
          !Number.isSafeInteger(first.size) ||
          first.size < 1 ||
          first.size > maxExtra
        )
          throw new Error("version")
        highlights = first.highlights
        const chunks: string[] = []
        let remaining = first.size
        while (remaining > 0) {
          const chunk = read()
          if (typeof chunk !== "string" || chunk.length !== Math.min(remaining, 4 * 1024 * 1024))
            throw new Error("chunk")
          chunks.push(chunk)
          remaining -= chunk.length
        }
        const extra: unknown = JSON.parse(chunks.join(""))
        if (
          !extra ||
          typeof extra !== "object" ||
          !("client" in extra) ||
          !("native" in extra) ||
          typeof extra.client !== "string" ||
          typeof extra.native !== "string"
        )
          throw new Error("payload")
        extras = { client: extra.client, native: extra.native }
      }
      checkHighlights(highlights)
      if (hooks) exportLibrary(db, protector, backup, password, oldHighlights, hooks.current)
      else {
        db.prepare("VACUUM INTO ?").run(backup)
        writeFileSync(`${backup}.spotlight.json`, JSON.stringify(oldHighlights), {
          flag: "wx",
          mode: 0o600,
        })
      }
      db.exec("BEGIN IMMEDIATE")
      try {
        // Older backups did not contain token history. Keep it unless the archive supplies it.
        for (const table of tables.toReversed())
          if (table !== "usage_daily") db.exec(`DELETE FROM ${table}`)
        db.exec("DELETE FROM cooldown; DELETE FROM paused_photos")
        let complete = false
        for (const table of tables) {
          let names = columns(db, table)
          const header = read()
          // 1.0.16 introduced removed_items, 1.0.26 appends usage_daily.
          if ((table === "removed_items" || table === "usage_daily") && header === "complete") {
            complete = true
            break
          }
          const schema = JSON.stringify(header)
          // Libraries through 1.0.27 use the original health fields. SQLite fills the defaults.
          if (
            table === "feed_health" &&
            names.at(-2) === "followLevel" &&
            names.at(-1) === "priorityAlerts" &&
            schema === JSON.stringify([table, names.slice(0, -2)])
          )
            names = names.slice(0, -2)
          // Accept older libraries missing the trailing author, clip title or full text flag.
          while (
            table === "items" &&
            ["fullText", "clipTitle", "author"].includes(names.at(-1) ?? "") &&
            schema !== JSON.stringify([table, names])
          )
            names = names.slice(0, -1)
          if (schema !== JSON.stringify([table, names])) throw new Error("schema")
          if (table === "usage_daily") db.exec("DELETE FROM usage_daily")
          const insert = db.prepare(
            `INSERT INTO ${table} (${names.map((name) => '"' + name + '"').join(",")}) VALUES(${names.map(() => "?").join(",")})`,
          )
          const secret = field(table)
          for (;;) {
            const values = read()
            if (values === null) break
            if (!Array.isArray(values) || values.length !== names.length) throw new Error("columns")
            const row: SQLInputValue[] = values.map((v: unknown, i) => {
              if (names[i] === secret) {
                if (typeof v !== "string") throw new Error("secret")
                if (table === "device_rules") compileRules(v)
                else if (new URL(v).protocol !== "rsshub:") webURL(v)
                return protector.encryptString(v)
              }
              if (table === "offline_images" && names[i] === "data") {
                if (typeof v !== "string") throw new Error("image")
                const bytes = Buffer.from(v, "base64")
                if (
                  imageType(bytes) !== values[2] ||
                  imageKey(webURL(String(values[1])).href) !== values[0]
                )
                  throw new Error("image")
                return bytes
              }
              if (typeof v === "number" || typeof v === "string" || v === null) return v
              throw new Error("column")
            })
            if (table === "usage_daily" && !validUsageRow(row)) throw new Error("usage")
            insert.run(...row)
          }
          if (table === "items" && !names.includes("clipTitle"))
            db.exec("UPDATE items SET clipTitle='' WHERE id GLOB 'rss-clip-*'")
        }
        if (
          (!complete && read() !== "complete") ||
          readSync(file, Buffer.alloc(1), 0, 1, null) !== 0 ||
          db.prepare("PRAGMA foreign_key_check").get()
        )
          throw new Error("incomplete")
        if (extras && hooks) hooks.prepare(extras)
        else db.exec("COMMIT")
        return highlights
      } catch (error) {
        db.exec("ROLLBACK")
        throw error
      }
    } finally {
      key.fill(0)
    }
  } finally {
    closeSync(file)
  }
}
