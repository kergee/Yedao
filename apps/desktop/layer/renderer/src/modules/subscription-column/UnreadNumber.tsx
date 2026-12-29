import { createAtomHooks } from "@follow/utils/jotai"
import { cn } from "@follow/utils/utils"
import dayjs from "dayjs"
import { atom } from "jotai"
import { useTranslation } from "react-i18next"

import { useRelaxedReading } from "~/atoms/relaxed-reading"
import { useUISettingKey } from "~/atoms/settings/ui"

// One shared clock for all visible timestamps. A feed row can itself be a button,
// so the relative time must be plain text rather than a second tooltip trigger.
const clock = atom(Date.now())
clock.onMount = (update) => {
  const tick = () => update(Date.now())
  tick()
  const timer = setInterval(tick, 60_000)
  return () => clearInterval(timer)
}
const [, , useNow] = createAtomHooks(clock)

function FeedTime({ date }: { date: number | string }) {
  const { t } = useTranslation()
  const now = useNow()
  const time = dayjs(date)
  if (!time.isValid() || time.valueOf() <= 0) return null
  return (
    <time
      dateTime={time.toISOString()}
      title={`${t("feed_care.latest")} · ${time.format("lll")}`}
      className="max-w-24 truncate"
    >
      {time.from(now)}
    </time>
  )
}

export function useSidebarUnread() {
  const preference = useUISettingKey("sidebarShowUnreadCount")
  const relaxed = useRelaxedReading()
  return { relaxed, showCount: preference && !relaxed }
}

type UnreadProps = { unread?: number; className?: string; latest?: number | string | null }

export const UnreadNumber = ({ unread, className, latest }: UnreadProps) => {
  const { relaxed, showCount } = useSidebarUnread()

  if (relaxed && latest) {
    return (
      <span
        className={cn("flex shrink-0 items-center gap-1 text-xs text-text-tertiary", className)}
      >
        {!!unread && <i className="i-mgc-round-cute-fi text-[0.3rem] text-accent" />}
        <FeedTime date={latest} />
      </span>
    )
  }
  if (!unread) return null
  return (
    <span className={cn("center text-[0.65rem] tabular-nums text-text-tertiary", className)}>
      {showCount ? unread : <i className="i-mgc-round-cute-fi text-[0.3rem]" />}
    </span>
  )
}
