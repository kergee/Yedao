import type { EntryModel } from "@follow/store/entry/types"
import { parseHtml } from "@follow/utils/html"
import { t } from "i18next"

import { byokRequest, cloudAllowed, useDesktopByok } from "~/lib/desktop-byok"

export const TTS_SERVICE_URL = "https://tts.folo.is"
export const DEFAULT_TTS_VOICE = "en-US-AvaMultilingualNeural"

export interface TtsVoice {
  FriendlyName: string
  Gender: string
  Locale: string
  ShortName: string
}

interface TtsVoiceResponse {
  voices: TtsVoice[]
}

interface TtsErrorResponse {
  error?: {
    message?: string
  }
}

const normalizeTtsText = (value: string) =>
  value
    .replaceAll("\r\n", "\n")
    .replaceAll(/[^\S\n]+/g, " ")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim()

const toPlainText = (value: string) => normalizeTtsText(parseHtml(value).toText())

export const getEntryTtsText = (
  entry: Pick<EntryModel, "content" | "description" | "readabilityContent" | "title">,
  options?: {
    preferReadability?: boolean
  },
) => {
  const { preferReadability = false } = options ?? {}

  const title = normalizeTtsText(entry.title || "")
  const bodySource = preferReadability
    ? entry.readabilityContent || entry.content || entry.description || ""
    : entry.content || entry.description || entry.readabilityContent || ""
  const body = bodySource ? toPlainText(bodySource) : ""

  return [title, body].filter(Boolean).join("\n\n")
}

const readTtsErrorMessage = async (response: Response) => {
  try {
    const data = (await response.clone().json()) as TtsErrorResponse
    return data?.error?.message || "TTS request failed"
  } catch {
    return "TTS request failed"
  }
}

export const fetchTtsVoices = async (signal?: AbortSignal) => {
  if (!(await cloudAllowed())) return []
  const response = await fetch(`${TTS_SERVICE_URL}/voices`, { signal })

  if (!response.ok) {
    throw new Error(await readTtsErrorMessage(response))
  }

  const data = (await response.json()) as TtsVoiceResponse
  return data.voices ?? []
}

export const requestTts = async ({
  signal,
  text,
  voice,
}: {
  text: string
  voice?: string
  signal?: AbortSignal
}) => {
  const normalizedText = normalizeTtsText(text)
  if (!normalizedText) {
    throw new Error("Text is required")
  }

  if (!(await cloudAllowed())) {
    const { providers, active, enabled, url, model } = useDesktopByok.getState()
    if (!enabled || !providers.find((p) => p.provider === active)?.speech)
      throw new Error(t("byok.device.needSpeech", { ns: "ai" }))
    const chunks: ArrayBuffer[] = []
    const id = crypto.randomUUID()
    const stop = () => void byokRequest("abort", { id })
    signal?.addEventListener("abort", stop, { once: true })
    try {
      for (const content of normalizedText.match(/[\s\S]{1,2000}/gu) ?? []) {
        signal?.throwIfAborted()
        const result = await byokRequest("speech", {
          id,
          provider: active,
          url,
          model,
          messages: [{ role: "user", content }],
        })
        if (!result.audio)
          throw new Error(`${t("byok.device.failed", { ns: "ai" })} (${result.error})`)
        chunks.push(new Uint8Array(result.audio).buffer)
      }
      return new Response(new Blob(chunks, { type: "audio/mpeg" }))
    } finally {
      signal?.removeEventListener("abort", stop)
    }
  }
  const normalizedVoice = voice?.trim()

  const response = await fetch(`${TTS_SERVICE_URL}/tts`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text: normalizedText,
      ...(normalizedVoice ? { voice: normalizedVoice } : {}),
    }),
    signal,
  })

  if (!response.ok) {
    throw new Error(await readTtsErrorMessage(response))
  }

  return response
}
