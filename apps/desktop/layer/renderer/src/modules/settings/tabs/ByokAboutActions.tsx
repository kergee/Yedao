import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useModalStack } from "~/components/ui/modal/stacked/hooks"
import { ipcServices } from "~/lib/client"

import { LibraryTransfer } from "./LibraryTransfer"

export function ByokAboutActions({ version }: { version?: string }) {
  const { t } = useTranslation("settings")
  const { present } = useModalStack()
  const openFolder = async () => {
    try {
      if (await ipcServices?.app.openUserDataFolder()) return
    } catch {
      // Keep OS paths and error details out of the UI.
    }
    toast.error(t("about.local.error"))
  }
  const showInfo = (history: boolean) => {
    const rows = history
      ? [
          [version, t("about.local.yedao")],
          ["1.19.0.26", t("about.local.icons")],
          ["1.19.0.25", t("about.local.latest")],
          ["1.19.0.24", t("about.local.previous")],
          ["1.19.0.23", t("about.local.earlier")],
        ]
      : [
          [t("about.local.read"), t("about.local.readHelp")],
          [t("about.local.ai"), t("about.local.aiHelp")],
          [t("about.local.save"), t("about.local.saveHelp")],
        ]
    present({
      title: t(history ? "about.changelog" : "about.local.guide"),
      content: () => (
        <div className="max-w-md space-y-5 text-sm">
          {rows.map(([label, body]) => (
            <div key={label}>
              <h3 className="font-semibold">{label}</h3>
              <p className="mt-1 leading-relaxed text-text-secondary">{body}</p>
            </div>
          ))}
        </div>
      ),
    })
  }
  const actions = [
    {
      title: t("about.changelog"),
      detail: t("about.local.log"),
      icon: "i-mgc-history-cute-re",
      run: () => showInfo(true),
      disabled: !version,
    },
    {
      title: t("about.local.guide"),
      detail: t("about.local.guideHint"),
      icon: "i-mgc-book-6-cute-re",
      run: () => showInfo(false),
    },

    {
      title: t("about.local.folder"),
      detail: t("about.local.folderHint"),
      icon: "i-mgc-folder-open-cute-re",
      run: () => void openFolder(),
    },
    {
      title: t("about.local.transfer"),
      detail: t("about.local.transferHint"),
      icon: "i-mgc-transfer-cute-re",
      run: () =>
        present({
          title: t("offline.title", { ns: "app" }),
          clickOutsideToDismiss: false,
          content: () => <LibraryTransfer />,
        }),
    },
  ]
  return (
    <>
      {actions.map(({ title, detail, icon, run, disabled }) => (
        <button
          key={title}
          type="button"
          disabled={disabled}
          onClick={run}
          className="group flex w-full items-center justify-between gap-3 rounded-lg p-3 text-left transition-all hover:bg-fill-secondary hover:shadow-sm"
        >
          <div>
            <div className="text-sm font-medium">{title}</div>
            <div className="text-xs text-text-secondary">{detail}</div>
          </div>
          <i
            aria-hidden
            className={`${icon} shrink-0 text-base text-text-tertiary transition-colors group-hover:text-accent`}
          />
        </button>
      ))}
      <section className="space-y-2 px-3 pt-5">
        <h2 className="text-sm font-semibold text-text-secondary">{t("about.local.privacy")}</h2>
        <p className="text-sm leading-relaxed text-text-secondary">{t("about.local.data")}</p>
        <p className="text-sm leading-relaxed text-text-secondary">{t("about.local.services")}</p>
      </section>
    </>
  )
}
