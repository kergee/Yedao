import { Button } from "@follow/components/ui/button/index.js"
import { wechatArticle } from "@follow/shared/device-rss"
import { useMutation } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"

import { useRssCommands } from "~/lib/device-rss"
import { deviceRequest } from "~/lib/device-rule-settings"

export function useLocalDiscovery() {
  return useMutation({
    mutationFn: (url: string) => deviceRequest({ type: "discover", url }),
    retry: false,
    gcTime: 0,
    networkMode: "always",
  })
}

export function LocalDiscovery({
  search,
  onAdded,
}: {
  search: ReturnType<typeof useLocalDiscovery>
  onAdded?: () => void
}) {
  const { t } = useTranslation()
  const { run, busy } = useRssCommands()
  if (search.isIdle) return null
  const wechat = !!wechatArticle(search.variables ?? "")
  if (!search.data?.feeds?.length)
    return (
      <p role="status" className="mb-4 text-sm text-text-secondary">
        {search.isPending
          ? wechat
            ? t("wechat.looking")
            : t("device_rss.looking")
          : wechat
            ? search.data?.reason === "wechatEmpty"
              ? t("wechat.empty")
              : t("wechat.blocked")
            : search.data?.reason === "timeout"
              ? t("feed_care.timeout")
              : t("device_rss.invalid")}
      </p>
    )
  return (
    <div className="mb-4 space-y-3">
      {search.data.feeds.map((feed) => (
        <div
          key={feed.url}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-fill-secondary p-4"
        >
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{feed.title}</p>
            <p className="truncate text-xs text-text-secondary">
              {t("device_rss.preview", { count: feed.count })} · {new URL(feed.url).host}
              {new URL(feed.url).pathname}
            </p>
            <p className="mt-2 line-clamp-2 text-sm">{feed.first}</p>
            {feed.wechat && (
              <p className="mt-2 text-xs text-text-secondary" data-testid={"wechat-" + feed.wechat}>
                {feed.wechat === "rss" ? t("wechat.author") : t("wechat.album")}
              </p>
            )}
          </div>
          {feed.subscribed ? (
            <span className="text-xs text-text-secondary">{t("feed_care.duplicate")}</span>
          ) : (
            <Button
              data-testid="direct-rss"
              isLoading={busy}
              onClick={async () => {
                if (await run({ type: "add", url: feed.url })) {
                  search.reset()
                  onAdded?.()
                }
              }}
            >
              {t("device_rss.direct")}
            </Button>
          )}
        </div>
      ))}
    </div>
  )
}
