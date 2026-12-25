import { useEntry } from "@follow/store/entry/hooks"
import { useQuery } from "@tanstack/react-query"
import { t } from "i18next"
import { toast } from "sonner"

import { followClient } from "~/lib/api-client"
import { byokRequest, useCloudAI, useDesktopByok } from "~/lib/desktop-byok"

export const useTranscription = (entryId: string) => {
  const entry = useEntry(entryId, (state) => {
    return {
      audioUrl: state.attachments?.find((att) => att.mime_type?.startsWith("audio/"))?.url,
      subtitleUrl: state.attachments?.find((att) => att.mime_type === "text/srt")?.url,
    }
  })

  const cloud = useCloudAI()
  const device = useDesktopByok()
  const transcription = device.providers.find((p) => p.provider === device.active)?.transcription
  const manual = !!(device.enabled && entry?.audioUrl && !entry.subtitleUrl)
  const query = useQuery({
    enabled: !manual,
    retry: false,
    staleTime: manual ? Infinity : 0,
    queryKey: ["transcription", entryId, cloud, device.active, device.url, transcription],
    queryFn: async ({ signal }) => {
      if (entry?.subtitleUrl) {
        return (await fetch(entry.subtitleUrl)).text()
      }

      if (manual && transcription && entry?.audioUrl) {
        const audio = await fetch(entry.audioUrl, {
          credentials: "omit",
          referrerPolicy: "no-referrer",
          signal,
        })
        const limit = 24 * 1024 * 1024
        if (!audio.ok || !audio.body || Number(audio.headers.get("content-length")) > limit)
          throw new Error("audio")
        const mime = audio.headers.get("content-type")?.split(";")[0]?.split("/")[1]
        const format = mime === "mpeg" ? "mp3" : mime
        const reader = audio.body.getReader()
        const data: Uint8Array<ArrayBuffer>[] = []
        let size = 0
        try {
          while (true) {
            const { value, done } = await reader.read()
            if (done) break
            size += value.length
            if (size > limit) throw new Error("size")
            data.push(new Uint8Array(value))
          }
        } finally {
          await reader.cancel().catch(() => {})
        }
        const bytes = new Uint8Array(await new Blob(data).arrayBuffer())
        signal.throwIfAborted()
        const result = await byokRequest("transcribe", {
          id: crypto.randomUUID(),
          provider: device.active,
          url: device.url,
          model: device.model,
          audio: bytes,
          format,
          messages: [],
        })
        if (!result.text) throw new Error(result.error)
        return result.text
      }
      if (cloud && entry?.audioUrl) {
        const res = await followClient.api.entries.transcription({ url: entry.audioUrl })
        return res.data?.srt || ""
      }
      return ""
    },
  })
  return {
    ...query,
    transcribe:
      manual && transcription
        ? async () => {
            const result = await query.refetch()
            if (result.error) toast.error(t("byok.device.transcriptionFailed", { ns: "ai" }))
          }
        : undefined,
  }
}
