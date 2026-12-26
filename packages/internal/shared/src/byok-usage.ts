export const usageFeatures = [
  "summary",
  "translation",
  "chat",
  "organize",
  "ranking",
  "suggestions",
  "task",
  "test",
  "other",
] as const
export type UsageFeature = (typeof usageFeatures)[number]
export type UsagePeriod = "today" | "month" | "all"
export type UsageRow = {
  feature: UsageFeature
  model: string
  calls: number
  missing: number
  unsplit: number
  input: number
  output: number
  total: number
}
