import { createHash } from "node:crypto"

import type { DeviceFields, DeviceRule } from "@follow/shared/device-automation"
import { checkRules } from "@follow/shared/device-automation"
import { RE2JS } from "re2js"

type Folded = Partial<DeviceFields>
function predicate({ field, operator, value }: DeviceRule["condition"][number][number]) {
  if (operator === "regex") {
    const re = RE2JS.compile(value)
    return (fields: DeviceFields) => re.matcher(fields[field]).find()
  }
  const needle = value.toLowerCase()
  return (fields: DeviceFields, folded: Folded) => {
    const text = (folded[field] ??= fields[field].toLowerCase())
    switch (operator) {
      case "contains":
        return text.includes(needle)
      case "not_contains":
        return !text.includes(needle)
      case "eq":
        return text === needle
      case "not_eq":
        return text !== needle
    }
  }
}

export function compileRules(json: string) {
  // Bound serialized input rather than charging a fixed quota per rule.
  if (json.length > 2 * 1024 * 1024) throw new Error("size")
  const rules: unknown = JSON.parse(json)
  checkRules(rules)
  const compiled = rules.map(({ condition, result }) => {
    const tests = condition.map((group) => group.map(predicate))
    return {
      key: createHash("sha256")
        .update(JSON.stringify([condition, result]))
        .digest("hex"),
      result,
      matches: (fields: DeviceFields, folded: Folded) =>
        !result.disabled &&
        (!tests.length || tests.some((group) => group.every((test) => test(fields, folded)))),
    }
  })
  return {
    keys: new Set(compiled.map((rule) => rule.key)),
    match(fields: DeviceFields) {
      const folded: Folded = {}
      return compiled.filter((rule) => rule.matches(fields, folded))
    },
  }
}
