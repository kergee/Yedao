import { DatabaseSync } from "node:sqlite"
import { afterEach, describe, expect, it, vi } from "vitest"

import { complete, profile } from "./byok-api"
import { tokenCounts, UsageLedger } from "./byok-usage"

const config = profile({
  url: "https://example.org/v1",
  key: "test-secret",
  model: "test",
  enabled: true,
})
const messages = [{ role: "user" as const, content: "sensitive text" }]
const usage = {
  prompt_tokens: 23,
  completion_tokens: 7,
  total_tokens: 30,
  prompt_cache_hit_tokens: 10,
  completion_tokens_details: { reasoning_tokens: 2 },
}
const reply = { choices: [{ message: { content: "OK" } }] }
const signal = new AbortController().signal
afterEach(() => vi.unstubAllGlobals())

describe("BYOK token accounting", () => {
  it("uses reported totals, ignoring token subcounts and malformed counters", () => {
    expect(tokenCounts(usage)).toEqual({ input: 23, output: 7, total: 30, unsplit: 0 })
    expect(tokenCounts({ input_tokens: 10, output_tokens: 0 })).toEqual({
      input: 10,
      output: 0,
      total: 10,
      unsplit: 0,
    })
    expect(tokenCounts({ total_tokens: 9 })).toEqual({ input: 0, output: 0, total: 9, unsplit: 1 })
    expect(tokenCounts({ prompt_tokens: -2, completion_tokens: 7 })).toBeUndefined()
    expect(tokenCounts({ total_tokens: "100" })).toBeUndefined()
    expect(tokenCounts({ output_tokens: 2 })).toBeUndefined()
  })
  it("keeps local calendar windows and groups model and feature separately", () => {
    const connection = new DatabaseSync(":memory:")
    const db = new UsageLedger(connection)
    const now = new Date(2027, 0, 2, 0, 1)
    db.record("m", "chat", tokenCounts(usage), new Date(2026, 11, 31, 23, 58))
    db.record("m", "chat", tokenCounts(usage), new Date(2027, 0, 1, 23, 59))
    db.record("m", "chat", tokenCounts(usage), now)
    db.record("m", "chat", undefined, now)
    db.record("m", "chat", tokenCounts({ total_tokens: 5 }), now)
    db.record("m", "translation", tokenCounts(usage), now)
    db.record("m2", "chat", tokenCounts(usage), now)
    const today = db.read("today", now)
    expect(today.rows).toHaveLength(3)
    expect(today.rows[0]).toEqual({
      feature: "chat",
      model: "m",
      calls: 3,
      missing: 1,
      unsplit: 1,
      input: 23,
      output: 7,
      total: 35,
    })
    expect(db.read("month", now).rows[0]?.total).toBe(65)
    expect(db.read("all", now).rows[0]?.total).toBe(95)
    connection.close()
  })
  it("records regular replies and missing usage but no rejected request", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...reply, usage }))
      .mockResolvedValueOnce(Response.json(reply))
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
    vi.stubGlobal("fetch", mock)
    const track = vi.fn()
    for (let n = 0; n < 2; n++) await complete(config, messages, signal, undefined, false, track)
    await expect(complete(config, messages, signal, undefined, false, track)).rejects.toThrow(
      "HTTP 429",
    )
    expect(track.mock.calls).toEqual([[tokenCounts(usage)], [undefined]])
    expect(JSON.parse(mock.mock.calls[0]![1].body)).not.toHaveProperty("stream_options")
  })
  it("counts the last usage-only frame exactly once, including split chunks", async () => {
    const mock = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(c) {
              const data =
                'data: {"choices":[{"delta":{"content":"答"}}],"usage":{"total_tokens":1}}\r\n\r\ndata: ' +
                JSON.stringify({ choices: [], usage }) +
                "\n\ndata: [DONE]\n\n"
              for (const byte of new TextEncoder().encode(data)) c.enqueue(Uint8Array.of(byte))
              c.close()
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    )
    vi.stubGlobal("fetch", mock)
    const track = vi.fn()
    const emit = vi.fn()
    await complete(config, messages, signal, emit, false, track)
    expect(emit).toHaveBeenCalledExactlyOnceWith("答")
    expect(track).toHaveBeenCalledExactlyOnceWith(tokenCounts(usage))
    expect(mock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: expect.stringContaining('"include_usage":true') }),
    )
  })
  it("only drops stream_options on an explicit compatibility rejection", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(new Response("unsupported stream_options", { status: 400 }))
      .mockResolvedValueOnce(Response.json(reply))
      .mockResolvedValueOnce(new Response("model missing", { status: 400 }))
    vi.stubGlobal("fetch", mock)
    const track = vi.fn()
    await complete(config, messages, signal, vi.fn(), false, track)
    expect(JSON.parse(mock.mock.calls[1]![1].body)).not.toHaveProperty("stream_options")
    expect(track).toHaveBeenCalledExactlyOnceWith(undefined)
    await expect(complete(config, messages, signal, vi.fn(), false, track)).rejects.toThrow(
      "HTTP 400",
    )
    expect(mock).toHaveBeenCalledTimes(3)
  })
})
