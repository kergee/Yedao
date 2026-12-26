import { Label } from "@follow/components/ui/label/index.js"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { useTranslation } from "react-i18next"

import { setAISetting, useAISettingValue } from "~/atoms/settings/ai"
import { useCloudAI, useDesktopByok } from "~/lib/desktop-byok"

import { createDefineSettingItem } from "../helper/builder"
import { createSettingBuilder } from "../helper/setting-builder"
import { ByokSection } from "./ai/byok"
import { MCPServicesSection } from "./ai/mcp/MCPServicesSection"
import { PanelStyleSection } from "./ai/PanelStyleSection"
import { PersonalizePromptSection } from "./ai/PersonalizePromptSection"
import { AIShortcutsSection } from "./ai/shortcuts/AIShortcutsSection"
import { TaskSchedulingSection } from "./ai/tasks"
import { UsageAnalysisSection } from "./ai/usage"
import { LocalTokenUsage } from "./ai/usage/LocalTokenUsage"

const SettingBuilder = createSettingBuilder(useAISettingValue)
const defineSettingItem = createDefineSettingItem("ai", useAISettingValue, setAISetting)

export const AI_SETTING_SECTION_IDS = {
  shortcuts: "settings-ai-shortcuts",
  tasks: "settings-ai-tasks",
} as const

export const SettingAI = () => {
  const { t } = useTranslation("ai")
  const loggedIn = useIsLoggedIn()
  const direct = useDesktopByok((s) => s.enabled)
  const cloud = useCloudAI() && (!window.electron || loggedIn)

  return (
    <div className="mt-4">
      <SettingBuilder
        settings={[
          {
            type: "title",
            value: t("features.title"),
          },

          PanelStyleSection,
          defineSettingItem("showSplineButton", {
            label: t("settings.showSplineButton.label"),
            description: t("settings.showSplineButton.description"),
          }),
          defineSettingItem("autoScrollWhenStreaming", {
            label: t("settings.autoScrollWhenStreaming.label"),
            description: t("settings.autoScrollWhenStreaming.description"),
          }),

          {
            type: "title",
            value: t("personalize.title"),
          },

          PersonalizePromptSection,

          {
            type: "title",
            value: t("shortcuts.title"),
            id: AI_SETTING_SECTION_IDS.shortcuts,
          },
          AIShortcutsSection,

          ...(cloud || direct
            ? [
                {
                  type: "title" as const,
                  value: t("tasks.section.title"),
                  id: AI_SETTING_SECTION_IDS.tasks,
                },
                TaskSchedulingSection,
              ]
            : []),
          ...(cloud
            ? [
                {
                  type: "title" as const,
                  value: t("integration.title"),
                },
                MCPServicesSection,
              ]
            : []),

          {
            type: "title",
            value: t("byok.title"),
          },
          ByokSection,
          ...(window.electron
            ? [{ type: "title" as const, value: t("tokens.title") }, LocalTokenUsage]
            : []),

          ...(cloud
            ? [
                {
                  type: "title" as const,
                  value: t("usage_analysis.title"),
                },
                UsageAnalysisSection,
              ]
            : []),
          ...(window.electron ? [] : [AISecurityDisclosureSection]),
        ]}
      />
    </div>
  )
}

const AISecurityDisclosureSection = () => {
  const { t } = useTranslation("ai")

  return (
    <div className="mt-6 border-t border-fill-secondary pt-4">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <i className="i-mgc-safety-certificate-cute-re size-4 text-green" />
          <Label className="text-sm font-medium text-text">{t("integration.security.title")}</Label>
        </div>
        <p className="text-xs leading-relaxed text-text-secondary">
          {t("integration.security.description")}
        </p>
      </div>
    </div>
  )
}
