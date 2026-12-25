import { useEntry } from "@follow/store/entry/hooks"
import { useFeedById } from "@follow/store/feed/hooks"
import { useInboxById } from "@follow/store/inbox/hooks"
import { cn } from "@follow/utils/utils"
import { useTranslation } from "react-i18next"

import { readableContentMaxWidthClassName } from "~/constants/ui"

export const EntryPrintHeader = ({ entryId }: { entryId: string }) => {
  const { t } = useTranslation()
  const entry = useEntry(entryId, (state) => ({
    feedId: state.feedId,
    inboxId: state.inboxHandle,
  }))

  const feed = useFeedById(entry?.feedId)
  const inbox = useInboxById(entry?.inboxId)
  const sourceTitle = feed?.title || inbox?.title

  if (!sourceTitle) return null

  return (
    <div className={cn("hidden print:block", readableContentMaxWidthClassName, "mx-auto px-4")}>
      <p className="mb-8 border-b border-border pb-4 text-sm text-text-secondary">
        {t("entry_content.print.source", { source: sourceTitle })}
      </p>
    </div>
  )
}
