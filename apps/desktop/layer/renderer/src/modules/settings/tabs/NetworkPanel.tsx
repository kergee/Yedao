import { Button } from "@follow/components/ui/button/index.js"
import { ResponsiveSelect } from "@follow/components/ui/select/responsive.js"
import type { NetworkSettings, NetworkReport, NetworkMode } from "@follow/shared/device-rss"
import { useState, useEffect } from "react"
import { useTranslation } from "react-i18next"
import { deviceRequest } from "~/lib/device-rule-settings"
import { SettingDescription, SettingInput } from "../control"
import { SettingItemGroup } from "../section"

export function NetworkPanel() {
  const { t } = useTranslation("settings")
  const [draft, setDraft] = useState<NetworkSettings>()
  const [address, setAddress] = useState("")
  const [state, setState] = useState<"bad" | "saved" | "dirty" | null>(null)
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<NetworkReport>()
  useEffect(() => {
    let active = true
    void deviceRequest({ type: "network" }).then((r) => {
      if (!active) return
      setDraft(r.network)
      setAddress(r.detected || "")
    })
    return () => {
      active = false
    }
  }, [])
  if (!draft) return null
  function change(next: NetworkSettings) {
    if (next.address !== draft?.address) setAddress("")
    setDraft(next)
    setState("dirty")
    setReport(undefined)
  }
  async function submit(diagnose: boolean) {
    setBusy(true)
    setReport(undefined)
    try {
      const res = await deviceRequest({
        type: "network",
        settings: diagnose ? undefined : draft,
        diagnose,
      })
      if (!res.network) {
        setState("bad")
        return
      }
      setState(diagnose ? null : "saved")
      setDraft(res.network)
      setAddress(res.detected || "")
      setReport(res.report)
    } finally {
      setBusy(false)
    }
  }
  const result = report?.checks[0]
  const status = (text: string) => (text === "TIMEOUT" ? t("general.routing.timeout") : text)
  return (
    <SettingItemGroup>
      <fieldset disabled={busy} className="min-w-0 space-y-3" data-testid="network-settings">
        <SettingInput
          label={t("general.routing.address")}
          type="text"
          value={draft.address}
          placeholder={
            address
              ? t("general.routing.detected") + " · " + address
              : t("general.routing.detected")
          }
          onChange={(e) => change({ ...draft, address: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              void submit(false)
            }
          }}
        />
        <SettingDescription>
          {!address ? t("general.routing.missing") + " · " : ""}
          {t("general.routing.hint")}
        </SettingDescription>
        {(["official", "rss", "hub", "ai", "other"] as const).map((key) => (
          <div key={key} className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{t(`general.routing.${key}`)}</span>
            <ResponsiveSelect
              size="sm"
              triggerClassName="w-56"
              value={draft[key]}
              onValueChange={(mode) => change({ ...draft, [key]: mode as NetworkMode })}
              items={(["auto", "direct", "proxy"] as const).map((mode) => ({
                value: mode,
                label: t(`general.routing.${mode}`),
              }))}
            />
          </div>
        ))}
        <SettingDescription>{t("general.routing.private")}</SettingDescription>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            disabled={busy || state !== "dirty"}
            onClick={() => void submit(false)}
          >
            {t("general.routing.save")}
          </Button>
          {state && (
            <span
              role="status"
              className={state === "bad" ? "text-xs text-red" : "text-xs text-text-secondary"}
            >
              {t(`general.routing.${state}`)}
            </span>
          )}
          <Button
            variant="outline"
            type="button"
            data-testid="network-test"
            disabled={busy || state === "dirty" || state === "bad"}
            isLoading={busy}
            onClick={() => void submit(true)}
          >
            {t("general.routing.check")}
          </Button>
        </div>
        <SettingDescription>{t("general.routing.caption")}</SettingDescription>
      </fieldset>
      {report && result && (
        <div
          data-testid="network-results"
          role="status"
          className="mt-3 space-y-2 rounded-xl border border-border p-4 text-sm"
        >
          <p className="font-medium">
            {result.direct.startsWith("200")
              ? t("general.routing.normal")
              : result.proxy.startsWith("200")
                ? t("general.routing.use")
                : t("general.routing.fail")}
          </p>
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="text-text-secondary">
              <tr>
                <th>{t("general.routing.host")}</th>
                <th>{t("general.routing.raw")}</th>
                <th>{t("general.routing.via")}</th>
              </tr>
            </thead>
            <tbody>
              {report.checks.map((row) => (
                <tr className="border-b border-border" key={row.host}>
                  <td className="py-2">{row.host}</td>
                  <td>{status(row.direct)}</td>
                  <td>{status(row.proxy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs">
            {t("general.routing.localDns")} ·{" "}
            {report.dns.join(", ") || t("general.routing.unknown")}
          </p>
          <p className="text-xs">
            {t("general.routing.refDns")} ·{" "}
            {report.reference.join(", ") || t("general.routing.unknown")}
          </p>
          {!!report.dns.length &&
            !!report.reference.length &&
            !report.dns.some((ip) => report.reference.includes(ip)) && (
              <SettingDescription>{t("general.routing.diff")}</SettingDescription>
            )}
        </div>
      )}
    </SettingItemGroup>
  )
}
