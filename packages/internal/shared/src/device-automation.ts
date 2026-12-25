export const deviceFields = [
  "title",
  "site_url",
  "feed_url",
  "entry_title",
  "entry_content",
  "entry_url",
  "entry_author",
] as const
export const deviceActions = [
  "star",
  "silence",
  "block",
  "newEntryNotification",
  "summary",
  "translation",
] as const
type Field = (typeof deviceFields)[number]
type Action = (typeof deviceActions)[number]
type Op = "contains" | "not_contains" | "eq" | "not_eq" | "regex"
export type DeviceFields = Record<Field, string>
export type DeviceEffects = Partial<Record<Action, boolean>>
export type DeviceRule = {
  name: string
  condition: { field: Field; operator: Op; value: string }[][]
  result: DeviceEffects & { disabled?: boolean }
}

export function checkRules(input: unknown): asserts input is DeviceRule[] {
  if (!Array.isArray(input)) throw new Error("rules")
  for (const rule of input) {
    if (
      !rule ||
      typeof rule.name !== "string" ||
      !Array.isArray(rule.condition) ||
      rule.condition.length > 32 ||
      !rule.result ||
      typeof rule.result !== "object" ||
      Array.isArray(rule.result) ||
      Object.entries(rule.result).some(
        ([key, value]) =>
          (key !== "disabled" && !(deviceActions as readonly string[]).includes(key)) ||
          typeof value !== "boolean",
      ) ||
      !deviceActions.some((a) => rule.result[a] === true)
    )
      throw new Error("action")
    for (const group of rule.condition) {
      if (!Array.isArray(group) || group.length === 0 || group.length > 32) throw new Error("group")
      for (const test of group) {
        if (
          !test ||
          !deviceFields.includes(test.field) ||
          !["contains", "not_contains", "eq", "not_eq", "regex"].includes(test.operator) ||
          typeof test.value !== "string" ||
          !test.value.trim() ||
          test.value.length > 512
        )
          throw new Error("condition")
      }
    }
  }
}
