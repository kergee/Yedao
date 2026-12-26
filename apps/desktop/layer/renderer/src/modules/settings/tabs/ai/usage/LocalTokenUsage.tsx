import { Card, CardContent } from "@follow/components/ui/card/index.jsx"
import type { UsagePeriod, UsageRow } from "@follow/shared/byok-usage"
import { useQuery } from "@tanstack/react-query"
import { useState } from "react"
import { useTranslation } from "react-i18next"

import { byokRequest } from "~/lib/desktop-byok"

const metrics = ["total", "input", "output", "calls"] as const
type Metric = (typeof metrics)[number]
type Counts = Pick<UsageRow, Metric | "missing" | "unsplit">

function format(row: Counts, metric: Metric, language: string) {
  const unavailable = row.missing + (metric === "total" ? 0 : row.unsplit)
  if (metric !== "calls" && row.calls && unavailable === row.calls) return "—"
  return row[metric].toLocaleString(language)
}

export function LocalTokenUsage() {
  const { t, i18n } = useTranslation("ai")
  const [period, setPeriod] = useState<UsagePeriod>("today")
  const { data, isError } = useQuery({
    queryKey: ["local-token-usage", period],
    networkMode: "always",
    queryFn: async () => {
      const { usage } = await byokRequest("usage", { period })
      if (!usage) throw new Error("usage")
      return usage
    },
    refetchInterval: 10000,
    gcTime: 0,
    retry: false,
  })
  const sum: Counts = { calls: 0, missing: 0, unsplit: 0, total: 0, input: 0, output: 0 }
  for (const row of data?.rows ?? []) {
    for (const metric of metrics) sum[metric] += row[metric]
    sum.missing += row.missing
    sum.unsplit += row.unsplit
  }

  return (
    <Card className="-ml-3" data-testid="local-token-usage">
      <CardContent className="space-y-3 p-4 text-sm tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{t("tokens.byok")}</span>
          <div className="flex gap-1 rounded-lg bg-fill-tertiary p-1">
            {(["today", "month", "all"] as const).map((value) => (
              <button
                key={value}
                type="button"
                data-testid={`tokens-${value}`}
                aria-pressed={period === value}
                className="rounded-md px-3 py-1 text-xs text-text-secondary hover:text-text aria-pressed:bg-background aria-pressed:text-text aria-pressed:shadow-sm"
                onClick={() => setPeriod(value)}
              >
                {t(`tokens.${value}`)}
              </button>
            ))}
          </div>
        </div>
        {isError || data?.missed ? <p className="text-xs text-red">{t("tokens.error")}</p> : null}
        {data && (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {metrics.map((field) => (
                <div key={field}>
                  <dt className="text-xs text-text-secondary">{t(`tokens.${field}`)}</dt>
                  <dd
                    className="mt-1 break-words text-lg font-semibold"
                    data-testid={`tokens-${field}`}
                  >
                    {format(sum, field, i18n.language)}
                  </dd>
                </div>
              ))}
            </dl>
            {sum.missing > 0 && (
              <p className="text-xs text-text-secondary">
                {t("tokens.missing", { size: sum.missing })}
              </p>
            )}
            {sum.unsplit > 0 && (
              <p className="text-xs text-text-secondary">
                {t("tokens.unsplit", { size: sum.unsplit })}
              </p>
            )}
            {sum.calls > 0 && (
              <details className="border-t border-fill-secondary pt-2">
                <summary className="cursor-pointer text-xs text-accent">
                  {t("tokens.breakdown")}
                </summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-right text-xs">
                    <thead className="text-text-secondary">
                      <tr>
                        <th className="py-1 text-left font-normal">{t("tokens.feature")}</th>
                        {metrics.map((field) => (
                          <th key={field} className="pl-3 font-normal">
                            {t(`tokens.${field}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.rows.map((row) => (
                        <tr
                          key={row.feature + "/" + row.model}
                          className="border-t border-fill-tertiary"
                        >
                          <td className="py-2 text-left">
                            {t(`tokens.features.${row.feature}`)}
                            <div
                              className="max-w-48 truncate text-text-secondary"
                              title={row.model}
                            >
                              {row.model}
                            </div>
                          </td>
                          {metrics.map((field) => (
                            <td key={field} className="pl-3">
                              {format(row, field, i18n.language)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}
          </>
        )}
        <p className="text-xs leading-relaxed text-text-secondary">{t("tokens.note")}</p>
      </CardContent>
    </Card>
  )
}
