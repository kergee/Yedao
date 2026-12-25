import { chatHistory } from "@follow/database/chat-transfer"
import type { DeviceResult } from "@follow/shared/device-rss"
import { whoami } from "@follow/store/user/getters"
import { z } from "zod"

import { scheduleSchema } from "~/modules/ai-task/types"

import { deviceRequest } from "./device-rule-settings"

const namespaces = [
  "general",
  "ui",
  "ai",
  "integration",
  "spotlight",
  "command-shortcuts",
  "feedListSort",
  "customFonts",
  "ai-chat-model",
  "search-type",
  "item-variant",
  "corner-player",
  "player",
]
const allowed = [
  ...namespaces.map((key) => `follow:${key}`),
  "byok:rss-destination",
  "byok:rediscover",
  "device.auto.summary",
  "device.auto.translation",
  "device.auto.mode",
]
export let transferBusy = false
export function setTransferBusy(value: boolean) {
  transferBusy = value
}
const taskKey = "folo.device.tasks.v1"
const taskList = z.array(
  z
    .object({
      id: z.string().min(1),
      owner: z.string(),
      name: z.string(),
      prompt: z.string(),
      instructions: z.string(),
      schedule: scheduleSchema,
      result: z.string().optional(),
      last: z.number().optional(),
      next: z.number().optional(),
      running: z.boolean().optional(),
    })
    .passthrough(),
)
const schema = z.object({
  preferences: z.record(z.string(), z.string()),
  tasks: taskList,
  history: z.string(),
})
function readTasks(storage: Storage) {
  return taskList.parse(JSON.parse(storage.getItem(taskKey) ?? "[]"))
}
export function collectSettings(storage: Storage, owner: string) {
  const preferences: Record<string, string> = {}
  for (const key of allowed) {
    const value = storage.getItem(key)
    if (value === null) continue
    if (key === "follow:ai") {
      const ai = JSON.parse(value)
      // Native BYOK secrets never enter localStorage or account settings.
      delete ai.byok
      preferences[key] = JSON.stringify(ai)
    } else preferences[key] = value
  }
  const tasks = readTasks(storage).filter((task) => task.owner === owner)
  if (tasks.some((task) => task.running)) throw new Error("busy")
  return { preferences, tasks: tasks.map((task) => ({ ...task, owner: "device", running: false })) }
}
export function applySettings(storage: Storage, owner: string, input: unknown) {
  const { preferences, tasks, history } = schema.parse(input)
  if (Object.keys(preferences).some((k) => !allowed.includes(k))) throw new Error("settings")
  const others = readTasks(storage).filter((task) => task.owner !== owner)
  const ids = new Set(others.map((t) => t.id))
  const incoming = tasks.map((t) => {
    if (ids.has(t.id)) throw new Error("task")
    ids.add(t.id)
    return { ...t, owner, running: false, options: { notifyChannels: [] } }
  })
  for (const key of [
    "follow:general",
    "follow:ui",
    "follow:ai",
    "follow:integration",
    "follow:spotlight",
    "follow:command-shortcuts",
  ]) {
    const value = JSON.parse(preferences[key] ?? "{}")
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      Object.hasOwn(value, "__proto__") ||
      (key === "follow:ai" && "byok" in value)
    )
      throw new Error("preferences")
  }
  const keys = [...allowed, taskKey]
  const previous = keys.map((k) => storage.getItem(k))
  const undo = () => {
    for (const k of keys) storage.removeItem(k)
    keys.forEach((k, i) => {
      const v = previous[i]
      if (v != null) storage.setItem(k, v)
    })
  }
  try {
    for (const k of keys) storage.removeItem(k)
    for (const [k, value] of Object.entries(preferences)) storage.setItem(k, value)
    storage.setItem(taskKey, JSON.stringify([...others, ...incoming]))
    return { history, undo }
  } catch (error) {
    undo()
    throw error
  }
}
function identity() {
  return whoami()?.id ?? "guest"
}
export async function collectClient() {
  const owner = identity()
  const history = await chatHistory()
  const settings = collectSettings(localStorage, owner)
  return { owner, history, settings, client: JSON.stringify({ ...settings, history }) }
}
export async function restoreClient(
  result: DeviceResult,
  before: Awaited<ReturnType<typeof collectClient>>,
) {
  const { ticket, client } = result
  if (!ticket) return
  let undo: (() => void) | undefined
  let wroteHistory = false
  try {
    if (
      !client ||
      before.owner !== identity() ||
      JSON.stringify(collectSettings(localStorage, before.owner)) !==
        JSON.stringify(before.settings) ||
      (await chatHistory()) !== before.history
    )
      throw new Error("changed")
    const restored = applySettings(localStorage, before.owner, JSON.parse(client))
    undo = restored.undo
    await chatHistory(restored.history)
    wroteHistory = true
    if ((await deviceRequest({ type: "finishMigration", ticket, commit: true })).error)
      throw new Error("commit")
  } catch (error) {
    try {
      undo?.()
      if (wroteHistory) await chatHistory(before.history)
    } finally {
      await deviceRequest({ type: "finishMigration", ticket, commit: false })
    }
    throw error
  }
}
