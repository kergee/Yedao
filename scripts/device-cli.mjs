import { existsSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { parseArgs } from "node:util"

// This standalone script ships with Electron. Do not load desktop startup, npm or auth.
const help = `YedaoCLI.cmd  (offline, read-only, JSON)
  feeds                    List local subscriptions
  timeline                 Show the latest local entries
  unread                   Show unread entries
  collection               Show starred entries
  search "words"           Search article titles and descriptions
  entry <id>               Read one saved article, including HTML

For lists of entries use --limit 20 (1-500), --offset 0 or --feed <id>.`

function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      limit: { type: "string", default: "20" },
      offset: { type: "string", default: "0" },
      feed: { type: "string" },
    },
  })
  const [command, argument] = positionals
  if (values.help || !command || command === "help") return help
  const limit = Number(values.limit)
  const offset = Number(values.offset)
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500 ||
    !Number.isSafeInteger(offset) ||
    offset < 0
  )
    throw new Error("Invalid limit or offset.")
  const needsArgument = command === "entry" || command === "search"
  if (
    !["feeds", "timeline", "unread", "collection", "search", "entry"].includes(command) ||
    positionals.length !== (needsArgument ? 2 : 1) ||
    (needsArgument && !argument?.trim())
  ) {
    throw new Error("Invalid command or argument. Run YedaoCLI.cmd --help.")
  }
  const profile =
    process.env.FOLO_E2E_USER_DATA_DIR || (process.env.APPDATA && `${process.env.APPDATA}/Yedao`)
  if (!profile) throw new Error("Windows profile unavailable.")
  const file = `${profile}/subscriptions.sqlite`
  if (!existsSync(file)) throw new Error("Open Yedao once to initialize the local database.")
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
  try {
    db.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=2000; PRAGMA trusted_schema=OFF")
    if (command === "feeds") {
      return db.prepare("SELECT id,title,checked,failed FROM sources ORDER BY title,id").all()
    }
    // Mirror the desktop: retain starred articles even after unsubscribing.
    const clauses = ["(star=1 OR feedId IN (SELECT id FROM sources))"]
    if (
      db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='device_matches'").get()
    )
      clauses.push("NOT EXISTS (SELECT 1 FROM device_matches WHERE item=items.id AND blocked=1)")
    if (
      db
        .prepare("PRAGMA table_info(items)")
        .all()
        .some((c) => c.name === "hiddenAt")
    )
      clauses.push("hiddenAt IS NULL")
    const params = []
    if (values.feed) {
      clauses.push("feedId=?")
      params.push(values.feed)
    }
    if (command === "collection") clauses.push("star=1")
    if (command === "unread") clauses.push("read=0")
    if (command === "search") {
      clauses.push("(instr(lower(title),lower(?)) OR instr(lower(description),lower(?)))")
      params.push(argument, argument)
    }
    const where = clauses.join(" AND ")
    const fields = "id,feedId,title,url,description,published,read,star"
    if (command === "entry") {
      const item = db
        .prepare(`SELECT ${fields},body FROM items WHERE ${where} AND id=?`)
        .get(...params, argument)
      if (!item) throw new Error("Local article not found.")
      return item
    }
    return db
      .prepare(
        `SELECT ${fields} FROM items WHERE ${where} ORDER BY published DESC,id LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, offset)
  } finally {
    db.close()
  }
}

try {
  const result = run()
  console.log(typeof result === "string" ? result : JSON.stringify(result, null, 2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
