import { Button } from "@follow/components/ui/button/index.js"
import type { PhotoProgress } from "@follow/shared/device-rss"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"
import { useTranslation } from "react-i18next"

import { deviceRequest } from "~/lib/device-rule-settings"
import { useOfflinePhotos } from "~/lib/offline-photos"

export function ClipPhotoProgress({
  id,
  initial,
  reader = false,
}: {
  id: string
  initial?: PhotoProgress
  reader?: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const queryKey = ["clip-photos", id]
  async function request(action: "status" | "cancel" | "retry") {
    const result = await deviceRequest({ type: "clipPhotos", id, action })
    if (!result.progress) throw new Error("photos")
    return result.progress
  }
  const { data, refetch } = useQuery({
    queryKey,
    queryFn: () => request("status"),
    initialData: initial,
    gcTime: 0,
    staleTime: 0,
    networkMode: "always",
    refetchOnMount: "always",
    refetchInterval: (q) => (q.state.data?.state === "running" ? 500 : false),
    retry: 1,
  })
  // Also update an open page after another operation (e.g. a PDF export) fills gaps.
  useEffect(
    () =>
      useOfflinePhotos.subscribe((state, old) => {
        if (state.photos !== old.photos) void refetch()
      }),
    [refetch],
  )
  const action = useMutation({
    mutationFn: (operation: "retry" | "cancel") => request(operation),
    networkMode: "always",
    onSuccess: async (next) => {
      await client.cancelQueries({ queryKey, exact: true })
      client.setQueryData(queryKey, next)
    },
  })
  if (!data?.total || (reader && data.state === "complete")) return null
  const running = data.state === "running"
  const complete = data.state === "complete"
  const label = running
    ? "clip.downloading"
    : complete
      ? "clip.downloaded"
      : data.state === "canceled"
        ? "clip.stopped"
        : "clip.imageFailed"
  return (
    <div
      className="space-y-1.5 text-sm text-text-secondary print:hidden"
      data-testid="clip-image-progress"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span role="status" className="tabular-nums">
          {t(label, { saved: data.saved, total: data.total, count: data.failed })}
        </span>
        {!complete && (
          <Button
            size="sm"
            variant="outline"
            data-testid="clip-image-action"
            disabled={action.isPending}
            onClick={() => action.mutate(running ? "cancel" : "retry")}
          >
            {running ? t("clip.cancelImages") : t("clip.retry")}
          </Button>
        )}
      </div>
      {!complete && (
        <div
          className="h-1 overflow-hidden rounded bg-fill-tertiary"
          role="progressbar"
          aria-label={t("clip.photos", { count: data.total })}
          aria-valuenow={data.saved}
          aria-valuemin={0}
          aria-valuemax={data.total}
        >
          <div
            className="h-full rounded bg-accent transition-[width]"
            style={{ width: (100 * data.saved) / data.total + "%" }}
          />
        </div>
      )}
      {action.isError && (
        <p role="alert" className="text-red">
          {t("offline.error")}
        </p>
      )}
    </div>
  )
}
