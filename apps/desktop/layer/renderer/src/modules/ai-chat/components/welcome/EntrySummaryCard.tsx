import { Spring } from "@follow/components/constants/spring.js"
import { m } from "motion/react"
import { useTranslation } from "react-i18next"

import { useShowAISummary } from "~/atoms/ai-summary"
import { useEntryIsInReadabilitySuccess } from "~/atoms/readability"
import { useActionLanguage } from "~/atoms/settings/general"
import { AISummaryCardBase } from "~/components/ui/ai-summary-card"
import { usePrefetchSummary } from "~/lib/article-ai"
import { useDesktopByok } from "~/lib/desktop-byok"

interface EntrySummaryCardProps {
  entryId: string
  className?: string
}

export const EntrySummaryCard: React.FC<EntrySummaryCardProps> = ({ entryId, className }) => {
  const { t } = useTranslation("ai")
  const actionLanguage = useActionLanguage()
  const isInReadabilitySuccess = useEntryIsInReadabilitySuccess(entryId)
  const direct = useDesktopByok((s) => s.enabled)
  const visible = useShowAISummary()
  const summary = usePrefetchSummary({
    entryId,
    target: isInReadabilitySuccess ? "readabilityContent" : "content",
    actionLanguage,
    enabled: !direct || visible,
  })

  if (direct && !visible) return null
  return (
    <m.div
      initial={{ opacity: 0, y: 20, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={Spring.presets.smooth}
      className="w-full max-w-2xl"
    >
      <AISummaryCardBase
        content={summary.data}
        isLoading={summary.isLoading}
        className={className}
        title={t("ai_summary")}
        error={summary.error}
      />
    </m.div>
  )
}
