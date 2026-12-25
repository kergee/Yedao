import type { DatabaseSync } from "node:sqlite"

import type { AlertRecord, AlertSettings } from "@follow/shared/device-rss"

export const defaultAlertSettings: AlertSettings = {
  enabled: true,
  quiet: false,
  start: "22:00",
  end: "08:00",
}

export function validateAlertSettings(value: AlertSettings | undefined): AlertSettings {
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/
  if (
    !value ||
    typeof value.enabled !== "boolean" ||
    typeof value.quiet !== "boolean" ||
    typeof value.start !== "string" ||
    typeof value.end !== "string" ||
    !time.test(value.start) ||
    !time.test(value.end) ||
    value.start === value.end
  )
    throw new Error("invalid notification settings")
  const { enabled, quiet, start, end } = value
  return { enabled, quiet, start, end }
}

export function quietNow({ quiet, start, end }: AlertSettings, date: Date) {
  if (!quiet) return false
  const now = [date.getHours(), date.getMinutes()].map((v) => String(v).padStart(2, "0")).join(":")
  return start < end ? now >= start && now < end : now >= start || now < end
}

// One row per notification, even when many articles arrive in a single refresh.
// This device's delivery history stays local and is not part of portable feed data.
export class AlertHistory {
  constructor(private db: DatabaseSync) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS alert_history(id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL, count INTEGER NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL)",
    )
  }

  list() {
    return this.db
      .prepare("SELECT * FROM alert_history ORDER BY id DESC LIMIT 100")
      .all() as AlertRecord[]
  }

  clear() {
    this.db.exec("DELETE FROM alert_history")
  }

  dispatch(
    settings: AlertSettings,
    message: { articles: string[] } | { test: string },
    supported: boolean,
    send: (body: string, complete: (status: "shown" | "failed") => void) => void,
    changed: () => void,
    date = new Date(),
  ) {
    const test = "test" in message
    if (!test && (!settings.enabled || !message.articles.length)) return
    const count = test ? 0 : message.articles.length
    const body = test ? message.test : message.articles.slice(0, 3).join("\n").slice(0, 240)
    const status = !test && quietNow(settings, date) ? "quiet" : supported ? "sent" : "unsupported"
    const { lastInsertRowid: id } = this.db
      .prepare("INSERT INTO alert_history(time,count,body,status) VALUES(?,?,?,?)")
      .run(date.getTime(), count, body, status)
    this.db.exec(
      "DELETE FROM alert_history WHERE id <= (SELECT id FROM alert_history ORDER BY id DESC LIMIT 1 OFFSET 100)",
    )
    if (status !== "sent") return
    const complete = (result: "shown" | "failed") => {
      if (!this.db.isOpen) return
      if (
        this.db
          .prepare("UPDATE alert_history SET status=? WHERE id=? AND status='sent'")
          .run(result, id).changes
      )
        changed()
    }
    try {
      send(body, complete)
    } catch {
      complete("failed")
    }
  }
}
