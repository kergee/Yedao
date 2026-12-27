import { Button } from "@follow/components/ui/button/index.js"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { useCurrentModal } from "~/components/ui/modal/stacked/hooks"
import { exportHtml } from "~/lib/html-export"

export function ReadingStyleOption({
  checked,
  onChange,
}: {
  checked: boolean
  onChange: (value: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <label className="flex items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-accent"
        data-testid="export-reading-style"
        checked={checked}
        onChange={(e) => onChange(e.currentTarget.checked)}
      />
      <span>
        {t("html.style")}
        <span className="block text-xs text-text-secondary">{t("html.styleHint")}</span>
      </span>
    </label>
  )
}

export function HtmlExportOptions({ entryId }: { entryId?: string }) {
  const { t } = useTranslation()
  const { dismiss } = useCurrentModal()
  const [keepStyle, setKeepStyle] = useState(true)
  const [include, setInclude] = useState(false)
  return (
    <div className="space-y-5">
      <ReadingStyleOption checked={keepStyle} onChange={setKeepStyle} />
      {!entryId && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-accent"
            data-testid="export-include-hidden"
            checked={include}
            onChange={(e) => setInclude(e.currentTarget.checked)}
          />
          {t("html.includeHidden")}
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={() => dismiss?.()}>
          {t("hidden_entries.cancel")}
        </Button>
        <Button
          data-testid="export-favorites-confirm"
          onClick={() => {
            dismiss?.()
            void exportHtml(entryId, include, keepStyle)
          }}
        >
          {t("html.export")}
        </Button>
      </div>
    </div>
  )
}
