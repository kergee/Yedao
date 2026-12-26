import type { CompletionUsage } from "./byok-usage"
import { tokenCounts } from "./byok-usage"
import { aiFetch } from "./network"
export type Profile = {
  url: string
  model: string
  key: string
  enabled: boolean
  label?: string
  transcription?: string
  speech?: string
  voice?: string
}
export type Turn = { role: "system" | "user" | "assistant"; content: string }

export function profile(input: Profile, previous?: Profile): Profile {
  const target = new URL(input.url.trim())
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(target.hostname)
  if (
    (target.protocol !== "https:" && !(local && target.protocol === "http:")) ||
    target.username ||
    target.password ||
    target.search ||
    target.hash
  )
    throw new Error("url")
  const url = target.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "")
  const key = input.key.trim() || (previous?.url === url ? previous.key : "")
  const model = input.model.trim()
  if (!model || model.length > 200 || /[\r\n]/.test(model)) throw new Error("model")
  if ((!key && !local) || /[^\x21-\x7E]/.test(key) || key.length > 4096) throw new Error("key")
  return {
    url,
    key,
    model,
    enabled: true,
    label: input.label?.trim().slice(0, 64),
    transcription: input.transcription?.trim().slice(0, 150),
    speech: input.speech?.trim().slice(0, 150),
    voice: input.voice?.trim().slice(0, 100),
  }
}

export async function complete(
  config: Profile,
  messages: Turn[],
  signal: AbortSignal,
  emit?: (text: string) => void,
  test = false,
  onUsage?: (usage: CompletionUsage) => void,
) {
  if (
    !config.enabled ||
    !Array.isArray(messages) ||
    !messages.length ||
    messages.length > 50 ||
    messages.some(
      (m) => !["system", "user", "assistant"].includes(m.role) || typeof m.content !== "string",
    ) ||
    JSON.stringify(messages).length > 180000
  )
    throw new Error("request")
  const request = (includeUsage: boolean) =>
    aiFetch(`${config.url}/chat/completions`, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}),
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        stream: !!emit,
        ...(includeUsage ? { stream_options: { include_usage: true } } : {}),
        ...(test ? { max_tokens: 128 } : {}),
      }),
    })
  const includeUsage = !!emit && !!onUsage
  let response = await request(includeUsage)
  // Some compatible APIs explicitly reject stream_options. Never replay a timeout,
  // an accepted generation, a quota error or an unrelated rejection.
  if (includeUsage && [400, 422].includes(response.status) && response.body) {
    const detail = await bounded(new Response(response.body), 8192).catch(() => null)
    if (!detail || !/stream_options|include_usage/i.test(detail.toString()))
      throw new Error(`HTTP ${response.status}`)
    signal.throwIfAborted()
    response = await request(false)
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}`)
  }
  if (!response.body) throw new Error("empty")
  let count = 0
  let output = ""
  let usage: CompletionUsage
  let completed = false
  const consume = (raw: string) => {
    const parsed = JSON.parse(raw)
    if (parsed.error) throw new Error("provider")
    usage = tokenCounts(parsed.usage) ?? usage
    const first = parsed.choices?.[0]
    const text = first?.delta?.content ?? first?.message?.content
    if (typeof text === "string" && text) {
      count += text.length
      if (emit) emit(text)
      else output += text
    }
  }
  const sse = response.headers.get("content-type")?.includes("text/event-stream")
  let buffer = ""
  let size = 0
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  try {
    let finished = false
    while (!finished) {
      const { done, value } = await reader.read()
      size += value?.length ?? 0
      if (size > 8 * 1024 * 1024) throw new Error("size")
      buffer += decoder.decode(value, { stream: !done })
      if (sse) {
        const lines = buffer.split("\n")
        buffer = done ? "" : lines.pop()!
        for (const line of lines) {
          if (!line.startsWith("data:")) continue
          const data = line.slice(5).trim()
          if (data === "[DONE]") {
            finished = true
            break
          }
          if (data) consume(data)
        }
      }
      if (done) break
    }
    if (!sse) consume(buffer)
    if (!count) throw new Error("empty")
    completed = true
    return output
  } finally {
    if (completed || usage) onUsage?.(usage)
    await reader.cancel().catch(() => {})
  }
}

async function bounded(response: Response, limit: number) {
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw new Error(`HTTP ${response.status}`)
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error("size")
      chunks.push(value)
    }
    if (!size) throw new Error("empty")
    return Buffer.concat(chunks)
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function listModels(config: Profile) {
  const response = await aiFetch(`${config.url}/models`, {
    signal: AbortSignal.timeout(20000),
    redirect: "error",
    headers: config.key ? { Authorization: `Bearer ${config.key}` } : {},
  })
  const data: unknown = JSON.parse((await bounded(response, 4 * 1024 * 1024)).toString()).data
  if (!Array.isArray(data)) throw new Error("empty")
  const ids = data.flatMap((p: unknown) =>
    p &&
    typeof p === "object" &&
    "id" in p &&
    typeof p.id === "string" &&
    p.id.trim() &&
    p.id.length <= 200
      ? [p.id]
      : [],
  )
  if (!ids.length) throw new Error("empty")
  return [...new Set(ids)].sort()
}

export async function synthesize(config: Profile, input: string, signal: AbortSignal) {
  if (!config.speech || !input.trim() || input.length > 4096) throw new Error("request")
  const res = await aiFetch(`${config.url}/audio/speech`, {
    method: "POST",
    signal,
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}),
    },
    body: JSON.stringify({
      input,
      model: config.speech,
      voice: config.voice || "alloy",
      response_format: "mp3",
    }),
  })
  if (
    res.ok &&
    !/^(?:audio\/|application\/octet-stream)/i.test(res.headers.get("content-type") || "")
  ) {
    await res.body?.cancel()
    throw new Error("empty")
  }
  return bounded(res, 16 * 1024 * 1024)
}

export async function transcribe(
  config: Profile,
  audio: Uint8Array,
  format: string,
  signal: AbortSignal,
) {
  if (
    !config.transcription ||
    !(audio instanceof Uint8Array) ||
    !audio.length ||
    audio.length > 24 * 1024 * 1024 ||
    !["mp3", "wav", "mp4", "webm", "ogg", "flac", "m4a"].includes(format)
  )
    throw new Error("request")
  const data = new FormData()
  data.append("model", config.transcription)
  data.append("response_format", "srt")
  data.append("file", new Blob([new Uint8Array(audio)]), `clip.${format}`)
  const res = await aiFetch(`${config.url}/audio/transcriptions`, {
    method: "POST",
    signal,
    redirect: "error",
    headers: config.key ? { Authorization: `Bearer ${config.key}` } : {},
    body: data,
  })
  const text = (await bounded(res, 2 * 1024 * 1024)).toString()
  if (!/\d{2}:\d{2}:\d{2}[,.]\d{3} --> /.test(text)) throw new Error("empty")
  return text
}
