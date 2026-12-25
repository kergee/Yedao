import { afterEach, describe, expect, it, vi } from "vitest"

import { complete, listModels, profile, synthesize, transcribe } from "./byok-api"

const config = profile({
  url: "https://example.org/v1/",
  key: "test-secret",
  model: "demo",
  enabled: true,
})
const messages = [{ role: "user" as const, content: "hello" }]
afterEach(() => {
  vi.unstubAllGlobals()
})
describe("desktop BYOK", () => {
  it("retains the encrypted key only at the same endpoint", () => {
    expect(profile({ ...config, key: "" }, config)).toEqual(config)
    for (const url of [
      "https://other.example.org",
      "https://example.org/v2",
      "http://example.org",
      "https://me@example.org/v1",
      "https://example.org/v1?api=key",
    ]) {
      expect(() => profile({ ...config, key: "", url }, config)).toThrow()
    }
    expect(profile({ ...config, url: "http://127.0.0.1:8080/v1", key: "" }, config).key).toBe("")
  })
  it("streams text with no redirects and no reasoning content", async () => {
    const mock = vi.fn(
      async () =>
        new Response(
          'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\ndata: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\ndata: [DONE]',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    )
    vi.stubGlobal("fetch", mock)
    const emit = vi.fn()
    await complete(config, messages, new AbortController().signal, emit)
    expect(emit).toHaveBeenCalledExactlyOnceWith("你好")
    expect(mock).toHaveBeenCalledWith(
      "https://example.org/v1/chat/completions",
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({ Authorization: "Bearer test-secret" }),
      }),
    )
  })
  it("stops on errors without returning provider text or falling back", async () => {
    const mock = vi.fn(async () => new Response("private detail", { status: 401 }))
    vi.stubGlobal("fetch", mock)
    await expect(complete(config, messages, new AbortController().signal)).rejects.toThrow(
      /^HTTP 401$/,
    )
    await expect(
      complete({ ...config, enabled: false }, messages, new AbortController().signal),
    ).rejects.toThrow("request")
    expect(mock).toHaveBeenCalledTimes(1)
  })
})

it("discovers unique model ids without exposing credentials to redirects", async () => {
  const mock = vi.fn(async () =>
    Response.json({ data: [{ id: "beta" }, { id: "alpha" }, { id: "beta" }, { id: null }] }),
  )
  vi.stubGlobal("fetch", mock)
  await expect(listModels(config)).resolves.toEqual(["alpha", "beta"])
  expect(mock).toHaveBeenCalledWith(
    `${config.url}/models`,
    expect.objectContaining({
      redirect: "error",
      headers: { Authorization: "Bearer test-secret" },
    }),
  )
})
it("does not limit generated summaries to the connection probe budget", async () => {
  const mock = vi.fn(async () => Response.json({ choices: [{ message: { content: "summary" } }] }))
  vi.stubGlobal("fetch", mock)
  expect(await complete(config, messages, new AbortController().signal)).toBe("summary")
  expect(mock).toHaveBeenCalledWith(
    `${config.url}/chat/completions`,
    expect.objectContaining({ body: expect.not.stringContaining("max_tokens") }),
  )
})
it("uses only the configured speech endpoint", async () => {
  const mock = vi.fn(
    async () => new Response("audio", { headers: { "Content-Type": "audio/mpeg" } }),
  )
  vi.stubGlobal("fetch", mock)
  const signal = new AbortController().signal
  await expect(synthesize(config, "text", signal)).rejects.toThrow("request")
  const result = await synthesize({ ...config, speech: "demo-voice" }, "text", signal)
  expect(result.toString()).toBe("audio")
  expect(mock).toHaveBeenCalledExactlyOnceWith(
    `${config.url}/audio/speech`,
    expect.objectContaining({ redirect: "error" }),
  )
})

it("sends SRT transcription only to the configured provider", async () => {
  const mock = vi.fn(async () => new Response("1\n00:00:01,000 --> 00:00:02,000\nHello"))
  vi.stubGlobal("fetch", mock)
  const input = new Uint8Array([1, 2])
  const signal = new AbortController().signal
  await expect(transcribe(config, input, "mp3", signal)).rejects.toThrow("request")
  await expect(
    transcribe({ ...config, transcription: "asr" }, input, "mp3", signal),
  ).resolves.toContain("Hello")
  expect(mock).toHaveBeenCalledExactlyOnceWith(
    `${config.url}/audio/transcriptions`,
    expect.objectContaining({ redirect: "error", body: expect.any(FormData) }),
  )
})
