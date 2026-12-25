import { isDeviceId } from "@follow/shared/device-rss"
import { useEntry } from "@follow/store/entry/hooks"
import { cn } from "@follow/utils/utils"
import { useTranslation } from "react-i18next"

import { toggleShowAISummaryOnce, useShowAISummary } from "~/atoms/ai-summary"
import { toggleShowAITranslationOnce, useShowAITranslationOnce } from "~/atoms/ai-translation"
import { useEntryIsInReadabilitySuccess } from "~/atoms/readability"
import { setAIPanelVisibility, useAIPanelVisibility } from "~/atoms/settings/ai"
import { useActionLanguage } from "~/atoms/settings/general"
import { AISummaryCardBase } from "~/components/ui/ai-summary-card"
import { usePrefetchSummary } from "~/lib/article-ai"
import { useDesktopByok, useDeviceOptions } from "~/lib/desktop-byok"
import { useDeviceFlag } from "~/lib/device-rule-settings"

export function AISummary({ entryId }: { entryId: string }) {
  const { t } = useTranslation()
  const summarySetting = useEntry(entryId, (state) => state.settings?.summary)
  const isInReadabilitySuccess = useEntryIsInReadabilitySuccess(entryId)
  const showAISummary = useShowAISummary(summarySetting, entryId)

  const actionLanguage = useActionLanguage()

  // AI Chat panel state
  const isAIPanelVisible = useAIPanelVisibility()

  const summary = usePrefetchSummary({
    actionLanguage,
    entryId,
    target: isInReadabilitySuccess ? "readabilityContent" : "content",
    enabled: showAISummary,
  })

  // Ask AI only opens the AI panel, so it is left out while the panel is open, including a fixed
  // panel next to the entry once its chat has messages
  const shouldShowAskAI = !isAIPanelVisible

  const handleAskAI = () => {
    setAIPanelVisibility(true)
  }

  const direct = useDesktopByok((s) => s.enabled)
  const defaults = useDeviceOptions()
  const byRuleSummary = useDeviceFlag(entryId, "summary")
  const byRuleTranslation = useDeviceFlag(entryId, "translation")
  const options = {
    summary: defaults.summary || byRuleSummary,
    translation: defaults.translation || byRuleTranslation,
  }
  const translated = useShowAITranslationOnce()
  if (!direct && isDeviceId(entryId)) return null
  return (
    <>
      {direct && (!options.summary || !options.translation) && (
        <div className="my-4 flex gap-4 text-xs text-text-secondary print:hidden">
          {!options.summary && (
            <button
              type="button"
              data-device-summary=""
              aria-pressed={showAISummary}
              className="relative z-10 flex items-center gap-1 py-1 hover:text-accent aria-pressed:text-accent"
              onClick={toggleShowAISummaryOnce}
            >
              <i className="i-mgc-ai-cute-re" />
              {t("entry_content.ai_summary")}
            </button>
          )}
          {!options.translation && (
            <button
              type="button"
              data-device-translate=""
              aria-pressed={translated}
              className="relative z-10 flex items-center gap-1 py-1 hover:text-accent aria-pressed:text-accent"
              onClick={toggleShowAITranslationOnce}
            >
              <i className="i-mgc-translate-2-ai-cute-re" />
              {t("byok.device.translate", { ns: "ai" })}
            </button>
          )}
        </div>
      )}
      {showAISummary && direct && summary.error ? (
        <button
          className="relative z-10 text-sm text-red print:hidden"
          type="button"
          onClick={() => void summary.refetch()}
        >
          {summary.error.message} ↻
        </button>
      ) : (
        showAISummary && (
          <AISummaryCardBase
            content={summary.data}
            isLoading={summary.isLoading}
            // Only a finished summary belongs in an exported PDF, not its loading, upgrade or empty state
            className={cn("my-8", !summary.data && "print:hidden")}
            title={t("entry_content.ai_summary")}
            showAskAIButton={shouldShowAskAI}
            onAskAI={handleAskAI}
            error={summary.error}
          />
        )
      )}
    </>
  )
}
