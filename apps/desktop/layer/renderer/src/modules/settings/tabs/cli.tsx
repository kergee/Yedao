import { Button } from "@follow/components/ui/button/index.js"
import { IN_ELECTRON } from "@follow/shared/constants"
import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useRequireLogin } from "~/hooks/common/useRequireLogin"
import { oneTimeToken } from "~/lib/auth"
import { ipcServices } from "~/lib/client"
import { getAuthSessionToken } from "~/lib/client-session"
import { copyToClipboard } from "~/lib/clipboard"

import { SettingSectionTitle } from "../section"

const getOneTimeTokenFromResult = (result: unknown) => {
  if (!result || typeof result !== "object") {
    return null
  }

  if ("token" in result && typeof result.token === "string") {
    return result.token
  }

  if (
    "data" in result &&
    result.data &&
    typeof result.data === "object" &&
    "token" in result.data &&
    typeof result.data.token === "string"
  ) {
    return result.data.token
  }

  return null
}

const LATEST_WITH_NPX_COMMAND = "npx --yes folocli@latest --help"
const AGENT_PROMPT = "Read https://api.folo.is/skill.md and follow the instructions to use Folo."

export const SettingCli = () => {
  const { t } = useTranslation("settings")
  const [prefix, setPrefix] = useState<string | null>(null)
  const [cloud, setCloud] = useState(false)
  const [action, setAction] = useState("timeline")
  useEffect(() => {
    if (IN_ELECTRON)
      void ipcServices?.cli
        .getLocalCommand()
        .then(setPrefix)
        .catch(() => setPrefix(null))
  }, [])
  if (!IN_ELECTRON) return null
  const command = `${prefix} ${action}`
  return (
    <div className="mt-4 space-y-6">
      {prefix && (
        <section className="space-y-3" data-testid="cli-device">
          <SettingSectionTitle title={t("cli.device_title")} />
          <p className="text-sm text-text-secondary">{t("cli.device_hint")}</p>
          <div className="rounded-xl border border-fill-secondary bg-fill-quaternary/60 p-3">
            <div className="mb-3 flex items-center justify-between gap-3">
              <select
                className="rounded-lg border border-fill-secondary bg-background px-2 py-1 text-sm text-text"
                aria-label={t("cli.device_title")}
                value={action}
                onChange={(e) => setAction(e.target.value)}
              >
                <option value="timeline">{t("cli.timeline")}</option>
                <option value="feeds">{t("device_rss.sources", { ns: "app" })}</option>
                <option value="unread">{t("cli.unread")}</option>
                <option value="collection">{t("cli.collection")}</option>
                <option value="--help">{t("cli.device_help")}</option>
              </select>
              <Button
                variant="outline"
                onClick={async () => {
                  await copyToClipboard(command)
                  toast.success(t("cli.command_copied"))
                }}
              >
                <i className="i-mgc-copy-2-cute-re mr-1" />
                {t("words.copy", { ns: "common" })}
              </Button>
            </div>
            <code className="block select-text break-all text-sm">{command}</code>
          </div>
        </section>
      )}
      <details
        onToggle={(event) => setCloud(event.currentTarget.open)}
        open={cloud}
        className="border-t border-fill-secondary pt-4"
      >
        <summary className="cursor-pointer text-sm font-medium">{t("cli.account_title")}</summary>
        {cloud && <AccountCli />}
      </details>
    </div>
  )
}

const AccountCli = () => {
  interface CliInstallStatus {
    connected: boolean
    configPath: string
    hasDesktopSession: boolean
    installCommand: string
    loginCommand: string
    npxAvailable: boolean
    packageName: string
  }
  const { t } = useTranslation("settings")
  const { isLoggedIn, showLoginModal } = useRequireLogin()
  const [status, setStatus] = useState<CliInstallStatus | null>(null)
  const [loading, setLoading] = useState(false)

  const refreshStatus = useCallback(async () => {
    const result = await ipcServices?.cli.getInstallStatus().catch(() => null)
    if (result) {
      setStatus(result)
    }
  }, [])

  useEffect(() => {
    refreshStatus()
  }, [refreshStatus, isLoggedIn])

  const handleInstall = useCallback(async () => {
    setLoading(true)
    try {
      const generatedOneTimeToken = getOneTimeTokenFromResult(await oneTimeToken.generate())
      const result = await ipcServices?.cli.installCli(
        generatedOneTimeToken ?? getAuthSessionToken() ?? undefined,
      )
      if (result?.success) {
        toast.success(t("cli.install_success"))
      } else {
        toast.error(result?.error || t("cli.install_failed"))
      }
    } catch {
      toast.error(t("cli.install_failed"))
    }
    await refreshStatus()
    setLoading(false)
  }, [t, refreshStatus])

  const handleUninstall = useCallback(async () => {
    setLoading(true)
    try {
      const result = await ipcServices?.cli.uninstallCli()
      if (result?.success) {
        toast.success(t("cli.uninstall_success"))
      } else {
        toast.error(result?.error || t("cli.uninstall_failed"))
      }
    } catch {
      toast.error(t("cli.uninstall_failed"))
    }
    await refreshStatus()
    setLoading(false)
  }, [t, refreshStatus])

  if (!IN_ELECTRON) return null
  const needsLogin = !isLoggedIn || status?.hasDesktopSession === false

  return (
    <div className="mt-4 space-y-6">
      <SettingSectionTitle title={t("cli.title")} />

      <div className="space-y-4">
        <p className="text-sm text-text-secondary">{t("cli.description")}</p>

        {status && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{t("cli.status")}:</span>
              {status.connected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-green/10 px-2 py-0.5 text-xs text-green">
                  <i className="i-mingcute-check-line" />
                  {t("cli.installed")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-zinc-500/10 px-2 py-0.5 text-xs text-zinc-500">
                  {t("cli.not_installed")}
                </span>
              )}

              <span
                className={
                  status.npxAvailable
                    ? "inline-flex items-center gap-1 rounded-full bg-blue/10 px-2 py-0.5 text-xs text-blue"
                    : "inline-flex items-center gap-1 rounded-full bg-orange/10 px-2 py-0.5 text-xs text-orange"
                }
              >
                {status.npxAvailable ? t("cli.runtime_ready") : t("cli.runtime_missing")}
              </span>
            </div>

            <div className="grid gap-3">
              <div className="rounded-xl border border-fill-secondary bg-fill-quaternary/60 p-3">
                <div className="mb-1 flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-wide text-text-secondary">
                  <span>{t("cli.global_install")}</span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent transition-opacity hover:opacity-80"
                    onClick={() => {
                      void copyToClipboard(LATEST_WITH_NPX_COMMAND)
                      toast.success(t("cli.command_copied"))
                    }}
                  >
                    <i className="i-mgc-copy-2-cute-re text-sm" />
                    {t("words.copy", { ns: "common" })}
                  </button>
                </div>
                <code className="block break-all text-sm">{LATEST_WITH_NPX_COMMAND}</code>
              </div>

              <div className="rounded-xl border border-fill-secondary bg-fill-quaternary/60 p-3">
                <div className="mb-1 flex items-center justify-between gap-2 text-xs font-medium uppercase tracking-wide text-text-secondary">
                  <span>{t("cli.agent_prompt")}</span>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-accent transition-opacity hover:opacity-80"
                    onClick={() => {
                      void copyToClipboard(AGENT_PROMPT)
                      toast.success(t("cli.prompt_copied"))
                    }}
                  >
                    <i className="i-mgc-copy-2-cute-re text-sm" />
                    {t("words.copy", { ns: "common" })}
                  </button>
                </div>
                <p className="text-sm text-text-secondary">{AGENT_PROMPT}</p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{t("cli.path")}:</span>
                <code className="rounded bg-fill-quaternary px-2 py-0.5 text-xs">
                  {status.configPath}
                </code>
              </div>
            </div>

            {!status.npxAvailable && (
              <p className="text-sm text-orange-500">{t("cli.not_available")}</p>
            )}
          </div>
        )}
        {needsLogin && <p className="text-sm text-text-secondary">{t("cli.require_login")}</p>}
        <div className="flex gap-2">
          {needsLogin ? (
            <Button
              type="button"
              data-testid="cli-sign-in"
              onClick={showLoginModal}
              buttonClassName="min-w-24"
            >
              {t("words.login", { ns: "app" })}
            </Button>
          ) : (
            status && (
              <Button type="button" onClick={handleInstall} disabled={loading} isLoading={loading}>
                {t("cli.install")}
              </Button>
            )
          )}
          {status?.connected && (
            <Button
              variant="outline"
              onClick={handleUninstall}
              disabled={loading}
              isLoading={loading}
            >
              {t("cli.uninstall")}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
