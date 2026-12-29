import { isDeviceId } from "@follow/shared/device-rss"
import { useTranslation } from "react-i18next"

import { useRss } from "~/lib/device-rss"

// Beside the source name, away from the filled article favorite star.
export function FollowIndicator({ feedId }: { feedId?: string | null }) {
  const { t } = useTranslation()
  const level = useRss((state) =>
    isDeviceId(feedId) ? state.feeds.find((feed) => feed.id === feedId)?.followLevel : undefined,
  )
  if (!level || level === "normal") return null
  return (
    <i
      className={
        level === "priority"
          ? "i-mgc-star-cute-re size-3.5 shrink-0 text-amber-500"
          : "i-mingcute-moon-line size-3.5 shrink-0 text-text-secondary"
      }
      title={t(`follow_level.${level}`)}
      aria-label={t(`follow_level.${level}`)}
    />
  )
}
