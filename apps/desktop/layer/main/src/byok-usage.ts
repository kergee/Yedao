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

// Device counters are independent of account state, subscription refreshes and BYOK secrets.
export class UsageLedger {
  private db?: DatabaseSync
  private missed = false
  constructor(private readonly filename: string) {}

  private open() {
    if (this.db) return this.db
    const db = new DatabaseSync(this.filename)
    try {
      db.exec(`CREATE TABLE IF NOT EXISTS usage_daily(
        day INTEGER NOT NULL, feature TEXT NOT NULL, model TEXT NOT NULL,
        calls INTEGER NOT NULL, missing INTEGER NOT NULL, unsplit INTEGER NOT NULL,
        input INTEGER NOT NULL, output INTEGER NOT NULL, total INTEGER NOT NULL,
        PRIMARY KEY(day,feature,model)) WITHOUT ROWID`)
      this.db = db
      return db
    } catch (e) {
      db.close()
      throw e
    }
  }

  record(model: string, feature: UsageFeature, usage: CompletionUsage, now = new Date()) {
    try {
      this.open()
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
    const rows = this.open()
      .prepare(
        `SELECT feature,model,sum(calls) AS calls,
      sum(missing) AS missing,sum(unsplit) AS unsplit,sum(input) AS input,
      sum(output) AS output,sum(total) AS total FROM usage_daily
      WHERE day BETWEEN ? AND ? GROUP BY feature,model ORDER BY total DESC,feature,model`,
      )
      .all(start, period === "all" ? 99991231 : end) as UsageRow[]
    return { rows, missed: this.missed }
  }

  close() {
    this.db?.close()
    this.db = undefined
  }
}
