import { CarbonInfinitySymbol } from "@follow/components/icons/infinify.jsx"
import { Button, MotionButtonBase } from "@follow/components/ui/button/index.js"
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@follow/components/ui/form/index.js"
import { Input } from "@follow/components/ui/input/Input.js"
import { Label } from "@follow/components/ui/label/index.jsx"
import { RadioGroup, RadioGroupItem } from "@follow/components/ui/radio-group/motion.js"
import { Slider } from "@follow/components/ui/slider/index.js"
import { exportDB } from "@follow/database/db"
import { ELECTRON_BUILD } from "@follow/shared/constants"
import { useIsLoggedIn } from "@follow/store/user/hooks"
import { zodResolver } from "@hookform/resolvers/zod"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { useForm } from "react-hook-form"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { z } from "zod"

import { setGeneralSetting, useGeneralSettingValue } from "~/atoms/settings/general"
import { useDialog, useModalStack } from "~/components/ui/modal/stacked/hooks"
import { followClient } from "~/lib/api-client"
import { ipcServices } from "~/lib/client"
import { setEntryHidden, useRss } from "~/lib/device-rss"
import { toastFetchError } from "~/lib/error-parser"
import { downloadBlob } from "~/lib/export"
import { exportHtml } from "~/lib/html-export"
import { queryClient } from "~/lib/query-client"
import { clearLocalPersistStoreData } from "~/store/utils/clear"

import { SettingActionItem, SettingDescription } from "../control"
import { createSetting } from "../helper/builder"
import { SettingItemGroup } from "../section"
import { ImportLibrary } from "./ImportLibrary"
import { LibraryTransfer } from "./LibraryTransfer"

const { SettingBuilder } = createSetting("general", useGeneralSettingValue, setGeneralSetting)

export const SettingDataControl = () => {
  const { t } = useTranslation("settings")
  const { present } = useModalStack()
  const { ask } = useDialog()
  const accountControls = useIsLoggedIn() || !ELECTRON_BUILD

  return (
    <div className="mt-4">
      {/* Top Level - Most Important */}
      <SettingBuilder
        settings={[
          {
            type: "title",
            value: t("general.data"),
          },

          {
            type: "title",
            value: t("general.export_data.title"),
          },
          ELECTRON_BUILD && {
            label: t("html.favorites", { ns: "app" }),
            description: t("html.hint", { ns: "app" }),
            buttonText: t("html.export", { ns: "app" }),
            action: () => void exportHtml(),
          },

          accountControls && {
            label: t("general.export.label"),
            description: t("general.export.description"),
            buttonText: t("general.export.button"),
            action: () => {
              present({
                title: t("general.export.label"),
                clickOutsideToDismiss: true,
                content: () => <ExportFeedsForm />,
              })
            },
          },
          accountControls && {
            label: t("general.export_database.label"),
            description: t("general.export_database.description"),
            buttonText: t("general.export_database.button"),
            action: () => {
              exportDB()
            },
          },

          {
            type: "title",
            value: t("general.maintenance.title"),
          },
          ELECTRON_BUILD && {
            label: t("offline.title", { ns: "app" }),
            description: t("offline.hint", { ns: "app" }),
            buttonText: t("offline.manage", { ns: "app" }),
            action: () =>
              present({
                title: t("offline.title", { ns: "app" }),
                clickOutsideToDismiss: false,
                content: () => <LibraryTransfer />,
              }),
          },
          ELECTRON_BUILD && {
            label: t("device_menu.library", { ns: "app" }),
            description: t("device_menu.libraryHint", { ns: "app" }),
            buttonText: t("device_menu.import", { ns: "app" }),
            action: () =>
              present({
                title: t("device_menu.library", { ns: "app" }),
                content: () => <ImportLibrary />,
              }),
          },
          ELECTRON_BUILD && {
            label: t("hidden_entries.title", { ns: "app" }),
            description: t("hidden_entries.hint", { ns: "app" }),
            buttonText: t("hidden_entries.manage", { ns: "app" }),
            action: () =>
              present({
                title: t("hidden_entries.title", { ns: "app" }),
                content: () => <HiddenEntries />,
              }),
          },
          ELECTRON_BUILD ? CleanElectronCache : CleanCacheStorage,
          ELECTRON_BUILD && AppCacheLimit,
          accountControls && {
            label: t("general.rebuild_database.label"),
            action: () => {
              ask({
                title: t("general.rebuild_database.title"),
                variant: "danger",
                message: `${t("general.rebuild_database.warning.line1")}\n${t("general.rebuild_database.warning.line2")}`,
                confirmText: t("ok", { ns: "common" }),
                onConfirm: async () => {
                  await clearLocalPersistStoreData()
                  window.location.reload()
                },
              })
            },
            description: t("general.rebuild_database.description"),
            buttonText: t("general.rebuild_database.button"),
          },
          ELECTRON_BUILD && {
            label: t("general.log_file.label"),
            description: t("general.log_file.description"),
            buttonText: t("general.log_file.button"),
            action: () => {
              ipcServices?.app.revealLogFile?.()
            },
          },
        ]}
      />
    </div>
  )
}

function HiddenEntries() {
  const { t } = useTranslation()
  const { hidden, feeds } = useRss()
  const [search, setSearch] = useState("")
  const [busy, setBusy] = useState(false)
  const names = new Map(feeds.map((f) => [f.id, f.title]))
  const rows = hidden?.filter((i) =>
    [i.title, names.get(i.feedId)].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  )
  return (
    <div className="w-[32rem] max-w-[80vw] space-y-3">
      {!!hidden?.length && (
        <Input
          type="search"
          aria-label={t("hidden_entries.search")}
          placeholder={t("hidden_entries.search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <div className="max-h-[54vh] divide-y divide-fill-tertiary overflow-y-auto">
        {rows?.length ? (
          rows.map((i) => (
            <div key={i.id} className="flex items-center gap-3 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <div className="line-clamp-2 break-words" title={i.title}>
                  {i.title || t("hidden_entries.untitled")}
                </div>
                <div className="mt-1 truncate text-xs text-text-secondary">
                  {names.get(i.feedId)}
                  {!!i.star && <span className="ml-1 text-orange">★</span>}
                </div>
              </div>
              <Button
                data-testid="restore-entry"
                variant="outline"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    if (await setEntryHidden(i.id, false))
                      toast.success(t("hidden_entries.restored"))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                {t("hidden_entries.restore")}
              </Button>
            </div>
          ))
        ) : (
          <p className="py-6 text-center text-sm text-text-secondary">
            {t(hidden?.length ? "hidden_entries.no_match" : "hidden_entries.empty")}
          </p>
        )}
      </div>
    </div>
  )
}

const exportFeedFormSchema = z.object({
  // Optional: a field that was typed in and cleared holds an empty string
  rsshubUrl: z.string().url().optional().or(z.literal("")),
  folderMode: z.enum(["view", "category"]),
})

const ExportFeedsForm = () => {
  const { t } = useTranslation("settings")

  const form = useForm<z.infer<typeof exportFeedFormSchema>>({
    resolver: zodResolver(exportFeedFormSchema),
    defaultValues: {
      rsshubUrl: "",
      folderMode: "view",
    },
  })

  async function onSubmit(values: z.infer<typeof exportFeedFormSchema>) {
    const query: Record<string, string> = { folderMode: values.folderMode }
    if (values.rsshubUrl) {
      query.RSSHubURL = values.rsshubUrl
    }
    try {
      // Fetched through the API client, which is signed in on desktop too, and saved from a blob,
      // so the file is named folo.opml whatever name the server suggests
      const response = await followClient.request<Response>("/subscriptions/export", {
        query,
        asRaw: true,
      })
      downloadBlob(await response.blob(), "folo.opml")
    } catch (error) {
      toastFetchError(error as Error)
    }
  }

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4 text-sm">
        <FormField
          control={form.control}
          name="rsshubUrl"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("general.export.rsshub_url.label")}</FormLabel>
              <FormControl>
                <Input type="url" placeholder="https://rsshub.app" {...field} />
              </FormControl>
              <FormDescription>{t("general.export.rsshub_url.description")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="folderMode"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t("general.export.folder_mode.label")}</FormLabel>
              <FormControl>
                <RadioGroup
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value)
                  }}
                >
                  <div className="flex gap-4">
                    <RadioGroupItem
                      label={t("general.export.folder_mode.option.view")}
                      value="view"
                    />
                    <RadioGroupItem
                      label={t("general.export.folder_mode.option.category")}
                      value="category"
                    />
                  </div>
                </RadioGroup>
              </FormControl>
              <FormDescription>{t("general.export.folder_mode.description")}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <div className="flex justify-end">
          <Button type="submit">{t("ok", { ns: "common" })}</Button>
        </div>
      </form>
    </Form>
  )
}

/**
 * @description clean web app service worker cache
 */
const CleanCacheStorage = () => {
  const { t } = useTranslation("settings")

  return (
    <SettingItemGroup>
      <SettingActionItem
        label={
          <span className="flex items-center gap-1">{t("data_control.clean_cache.button")}</span>
        }
        action={async () => {
          const keys = await caches.keys()
          return Promise.all(
            keys.map((key) => {
              if (key.startsWith("workbox-precache-")) return null
              return caches.delete(key)
            }),
          ).then(() => {
            toast.success(t("data_control.clean_cache.success"))
          })
        }}
        buttonText={t("data_control.clean_cache.button")}
      />
      <SettingDescription>{t("data_control.clean_cache.description_web")}</SettingDescription>
    </SettingItemGroup>
  )
}

const CleanElectronCache = () => {
  const { t } = useTranslation("settings")

  return (
    <SettingItemGroup>
      <SettingActionItem
        label={
          <span className="flex items-center gap-1">
            {t("data_control.clean_cache.button")}
            <MotionButtonBase
              onClick={() => {
                ipcServices?.app.openCacheFolder?.()
              }}
              className="center flex"
            >
              <i className="i-mgc-folder-open-cute-re" />
            </MotionButtonBase>
          </span>
        }
        action={async () => {
          await ipcServices?.app.clearCache?.()
          queryClient.setQueryData(["app", "cache", "size"], 0)
        }}
        buttonText={t("data_control.clean_cache.button")}
      />
      <SettingDescription>{t("data_control.clean_cache.description")}</SettingDescription>
    </SettingItemGroup>
  )
}
const AppCacheLimit = () => {
  const { t } = useTranslation("settings")
  const { data: cacheSize, isLoading: isLoadingCacheSize } = useQuery({
    queryKey: ["app", "cache", "size"],
    queryFn: async () => {
      const byteSize = (await ipcServices?.app.getCacheSize?.()) ?? 0
      return Math.round(byteSize / 1024 / 1024)
    },
    refetchOnMount: "always",
  })
  const {
    data: cacheLimit,
    isLoading: isLoadingCacheLimit,
    refetch: refetchCacheLimit,
  } = useQuery({
    queryKey: ["app", "cache", "limit"],
    queryFn: async () => {
      const size = (await ipcServices?.app.getCacheLimit?.()) ?? 0
      return size
    },
  })

  const onChange = (value: number[]) => {
    ipcServices?.app.limitCacheSize?.(value[0]!)
    refetchCacheLimit()
  }

  if (isLoadingCacheSize || isLoadingCacheLimit) return null

  const InfinitySymbol = <CarbonInfinitySymbol />
  return (
    <SettingItemGroup>
      <div className={"mb-3 mt-4 flex items-center justify-between gap-4"}>
        <Label className="center flex">
          {t("data_control.app_cache_limit.label")}

          <span className="center ml-2 flex shrink-0 gap-1 text-xs opacity-60">
            <span>({cacheSize}M</span> /{" "}
            <span className="center flex shrink-0">
              {cacheLimit ? `${cacheLimit}M` : InfinitySymbol})
            </span>
          </span>
        </Label>

        <div className="relative flex w-1/5 flex-col gap-1">
          <Slider
            min={0}
            max={500}
            step={100}
            defaultValue={[cacheLimit ?? 0]}
            onValueCommit={onChange}
          />
          <div className="absolute bottom-[-1.5em] text-base opacity-50">{InfinitySymbol}</div>
          <div className="absolute bottom-[-1.5em] right-0 text-xs opacity-50">500M</div>
        </div>
      </div>
      <SettingDescription>{t("data_control.app_cache_limit.description")}</SettingDescription>
    </SettingItemGroup>
  )
}
