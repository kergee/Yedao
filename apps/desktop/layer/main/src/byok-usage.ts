import { createHash, randomUUID } from "node:crypto"
import { existsSync, mkdirSync, renameSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"

import type { UsageFeature, UsagePeriod, UsageRow } from "@follow/shared/byok-usage"
import { usageFeatures } from "@follow/shared/byok-usage"

function amount(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

// Keep one final usage snapshot per completion. Cached prompt tokens and reasoning
// tokens are subcounts of the provider's input and output, not extra charges.
export function tokenCounts(raw: unknown) {
  if (!raw || typeof raw !== "object") return
  const data = raw as Record<string, unknown>
  const input = amount(data.prompt_tokens) ?? amount(data.input_tokens)
  const output = amount(data.completion_tokens) ?? amount(data.output_tokens)
  const split = input !== undefined && output !== undefined
  const total = amount(data.total_tokens) ?? (split ? amount(input + output) : undefined)
  if (total === undefined) return
  return { input: split ? input : 0, output: split ? output : 0, total, unsplit: Number(!split) }
}
export type CompletionUsage = ReturnType<typeof tokenCounts>

const dayKey = (now: Date) => now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate()

export function validUsageRow(values: unknown[]) {
  return (
    values.length === 9 &&
    values.every((value, i) =>
      i === 1 || i === 2 ? typeof value === "string" : amount(value) !== undefined,
    )
  )
}

// Use the same connection as the local library. Secrets remain in safeStorage.
export class UsageLedger {
  private missed = false
  private queued: Array<() => void> = []

  constructor(
    private readonly db: DatabaseSync,
    path?: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS usage_daily(
      day INTEGER NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL,
      calls INTEGER NOT NULL, missing INTEGER NOT NULL, unsplit INTEGER NOT NULL,
      input INTEGER NOT NULL, output INTEGER NOT NULL, total INTEGER NOT NULL,
      PRIMARY KEY(day,feature,model)) WITHOUT ROWID`)
    if (!path || basename(path) !== "subscriptions.sqlite") return
    const legacy = join(dirname(path), "byok-usage.sqlite")
    if (!existsSync(legacy)) return
    try {
      this.importLegacy(legacy)
    } catch {
      // A corrupt or locked legacy file must not prevent opening the library.
      this.missed = true
      console.warn("Could not migrate legacy BYOK usage. The original file was retained.")
    }
  }

  private importLegacy(path: string) {
    const old = new DatabaseSync(path, { readOnly: true })
    const read = () => {
      if (old.prepare("PRAGMA quick_check").get()?.quick_check !== "ok") throw new Error("usage")
      return old
        .prepare(
          `SELECT day,feature,model,calls,missing,unsplit,input,output,total
          FROM usage_daily ORDER BY day,feature,model`,
        )
        .all()
    }
    const rows = (() => {
      try {
        return read()
      } finally {
        old.close()
      }
    })()
    const digest = createHash("sha256").update(JSON.stringify(rows)).digest("hex")
    const { db } = this
    db.exec("BEGIN IMMEDIATE")
    try {
      // A crash between commit and archive must never double count the legacy rows.
      db.exec("CREATE TABLE IF NOT EXISTS usage_imports(digest TEXT PRIMARY KEY)")
      if (db.prepare("INSERT OR IGNORE INTO usage_imports VALUES(?)").run(digest).changes) {
        const add = db.prepare(`INSERT INTO usage_daily VALUES(?,?,?,?,?,?,?,?,?)
          ON CONFLICT(day,feature,model) DO UPDATE SET
          calls=calls+excluded.calls,missing=missing+excluded.missing,unsplit=unsplit+excluded.unsplit,
          input=input+excluded.input,output=output+excluded.output,total=total+excluded.total`)
        for (const row of rows) {
          const values = Object.values(row)
          if (!validUsageRow(values)) throw new Error("invalid usage")
          add.run(...values)
        }
      }
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
    // Never move a SQLite file away from a pending journal.
    if (["-wal", "-shm", "-journal"].some((s) => existsSync(path + s))) return
    const dir = join(dirname(path), "Backups")
    mkdirSync(dir, { recursive: true })
    renameSync(path, join(dir, `byok-usage-${randomUUID()}.bak`))
  }

  flush() {
    for (const run of this.queued.splice(0)) run()
  }

  record(model: string, feature: UsageFeature, usage: CompletionUsage, now = new Date()) {
    try {
      // A migration can remain staged while the renderer confirms profile changes.
      if (this.db.isTransaction) {
        this.queued.push(() => this.record(model, feature, usage, now))
        return
      }
      this.db
        .prepare(
          `INSERT INTO usage_daily VALUES(?,?,?,1,?,?,?,?,?)
        ON CONFLICT(day,feature,model) DO UPDATE SET calls=calls+1,
        missing=missing+excluded.missing, unsplit=unsplit+excluded.unsplit,
        input=input+excluded.input,output=output+excluded.output,total=total+excluded.total`,
        )
        .run(
          dayKey(now),
          usageFeatures.includes(feature) ? feature : "other",
          model,
          Number(!usage),
          usage?.unsplit ?? 0,
          usage?.input ?? 0,
          usage?.output ?? 0,
          usage?.total ?? 0,
        )
    } catch {
      // A statistics write must never cause a paid generation to fail or be resubmitted.
      this.missed = true
    }
  }

  read(period: UsagePeriod, now = new Date()) {
    const end = dayKey(now)
    const start = period === "today" ? end : period === "month" ? end - now.getDate() + 1 : 0
    const rows = this.db
      .prepare(
        `SELECT feature,model,sum(calls) AS calls,
      sum(missing) AS missing,sum(unsplit) AS unsplit,sum(input) AS input,
      sum(output) AS output,sum(total) AS total FROM usage_daily
      WHERE day BETWEEN ? AND ? GROUP BY feature,model ORDER BY total DESC,feature,model`,
      )
      .all(start, period === "all" ? 99991231 : end) as UsageRow[]
    return { rows, missed: this.missed }
  }
}
