import { DatabaseSync } from "node:sqlite"

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { AlertHistory, defaultAlertSettings, quietNow, validateAlertSettings } from "./local-alerts"

const night = { ...defaultAlertSettings, quiet: true }
const at = (hour: number, minute = 0) => new Date(2026, 0, 10, hour, minute)
const batch = { articles: ["one", "two", "three", "four"] }

describe("local notification delivery", () => {
  let db: DatabaseSync
  let log: AlertHistory
  beforeEach(() => {
    db = new DatabaseSync(":memory:")
    log = new AlertHistory(db)
  })
  afterEach(() => db.close())

  it("uses the local clock with inclusive start and exclusive end", () => {
    const hours = [at(21, 59), at(22), at(0), at(7, 59), at(8)]
    expect(hours.map((date) => quietNow(night, date))).toEqual([false, true, true, true, false])
    const daytime = { ...night, start: "09:30", end: "12:15" }
    expect(
      [at(9, 29), at(9, 30), at(12, 14), at(12, 15)].map((date) => quietNow(daytime, date)),
    ).toEqual([false, true, true, false])
    expect(quietNow(defaultAlertSettings, at(0))).toBe(false)
  })

  it("rejects malformed or ambiguous settings", () => {
    for (const start of ["7:00", "24:00", "12:60", "08:00", ""]) {
      expect(() => validateAlertSettings({ ...night, start })).toThrow()
    }
    expect(validateAlertSettings(night)).toEqual(night)
  })

  it("skips disabled alerts and logs quiet batches without delivering", () => {
    const send = vi.fn()
    log.dispatch({ ...night, enabled: false }, batch, true, send, vi.fn(), at(12))
    log.dispatch(night, { articles: [] }, true, send, vi.fn(), at(12))
    expect(log.list()).toHaveLength(0)
    log.dispatch(night, batch, true, send, vi.fn(), at(23))
    expect(send).not.toHaveBeenCalled()
    expect(log.list()[0]).toMatchObject({ count: 4, status: "quiet", body: "one\ntwo\nthree" })
  })

  it("sends an explicit test even when alerts are off, and stores delivery status", () => {
    const changed = vi.fn()
    log.dispatch(
      { ...night, enabled: false },
      { test: "Test" },
      true,
      (_, done) => done("shown"),
      changed,
      at(0),
    )
    expect(changed).toHaveBeenCalledOnce()
    expect(new AlertHistory(db).list()[0]).toMatchObject({
      count: 0,
      status: "shown",
      body: "Test",
    })
  })

  it("records OS failures and keeps processing future notifications", () => {
    log.dispatch(defaultAlertSettings, batch, false, vi.fn(), vi.fn())
    log.dispatch(
      defaultAlertSettings,
      batch,
      true,
      () => {
        throw new Error("os")
      },
      vi.fn(),
    )
    log.dispatch(defaultAlertSettings, batch, true, vi.fn(), vi.fn())
    expect(log.list().map((item) => item.status)).toEqual(["sent", "failed", "unsupported"])
  })

  it("retains the newest 100 batches and ignores callbacks from cleared rows", () => {
    let late = () => {}
    log.dispatch(
      defaultAlertSettings,
      batch,
      true,
      (_, done) => {
        late = () => done("failed")
      },
      vi.fn(),
    )
    log.clear()
    for (let i = 0; i < 105; i++)
      log.dispatch(defaultAlertSettings, { articles: [String(i)] }, true, vi.fn(), vi.fn())
    late()
    const rows = log.list()
    expect(rows).toHaveLength(100)
    expect(rows[0]).toMatchObject({ body: "104", status: "sent" })
    expect(rows.at(-1)?.body).toBe("5")
    log.clear()
    expect(log.list()).toEqual([])
  })
})
