import { PhCloudCheck } from "@follow/components/icons/PhCloudCheck.jsx"
import { PhCloudWarning } from "@follow/components/icons/PhCloudWarning.jsx"
import { PhCloudX } from "@follow/components/icons/PhCloudX.jsx"
import { RootPortal } from "@follow/components/ui/portal/index.js"
import { Tooltip, TooltipContent, TooltipTrigger } from "@follow/components/ui/tooltip/index.jsx"
import { useIsOnline } from "@follow/hooks"
import { useEffect, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"

import { useAuthQuery } from "~/hooks/common"
import { settings } from "~/queries/settings"

import { useSettingContextSelector } from "../modal/hooks"
import type { RemoteSettingsResponse } from "./sync-queue"
import { settingSyncQueue } from "./sync-queue"

function PreferenceCloud(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" {...props}>
      <path d="M6 19a5 5 0 0 1-.4-10A7 7 0 0 1 19 10a4.55 4.55 0 0 1-.5 9Z" />
    </svg>
  )
}

export const SettingSyncIndicator = () => {
  const { t } = useTranslation()
  const { data: remoteSettings, isLoading, isError } = useAuthQuery(settings.get(), {})
  const canSync = useSettingContextSelector((s) => s.canSync)

  const isOnline = useIsOnline()
  const seedEmptyRemoteOnceRef = useRef(false)
  useEffect(() => {
    if (isLoading || !remoteSettings) {
      return
    }

    const hasSetting = JSON.stringify(remoteSettings.settings) !== "{}"
    if (hasSetting) {
      settingSyncQueue.applyRemoteSettings(remoteSettings as RemoteSettingsResponse)
      return
    }

    if (!seedEmptyRemoteOnceRef.current) {
      seedEmptyRemoteOnceRef.current = true
      // Seed remote settings once for new accounts, but re-check before writing because another
      // session may have created remote settings while this modal was loading.
      settingSyncQueue.replaceRemoteIfEmpty()
    }
  }, [remoteSettings, isLoading])

  const metaInfo: {
    icon: React.FC<React.SVGProps<SVGSVGElement>>
    text: string
  } = useMemo(() => {
    switch (true) {
      case !isOnline: {
        return {
          icon: PhCloudX,
          text: t("sync_indicator.offline"),
        }
      }
      case !canSync: {
        return {
          icon: PhCloudWarning,
          text: t("sync_indicator.disabled"),
        }
      }
      case !!window.electron: {
        const unavailable = isError || (!isLoading && !remoteSettings)
        return {
          icon: unavailable ? PhCloudWarning : PreferenceCloud,
          text: unavailable ? t("sync_indicator.unavailable") : t("sync_indicator.preferences"),
        }
      }
      default: {
        return {
          icon: PhCloudCheck,
          text: t("sync_indicator.synced"),
        }
      }
    }
  }, [isOnline, canSync, t, isLoading, isError, remoteSettings])

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div className="size-5" role="img" aria-label={metaInfo.text}>
          <metaInfo.icon className="size-4" />
        </div>
      </TooltipTrigger>
      <RootPortal>
        <TooltipContent>
          <div className="max-w-64 text-center text-xs leading-relaxed">{metaInfo.text}</div>
        </TooltipContent>
      </RootPortal>
    </Tooltip>
  )
}
