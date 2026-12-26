import { whoami } from "@follow/store/user/getters"
import { useWhoami } from "@follow/store/user/hooks"
import { useEffect } from "react"
import { create } from "zustand"

import { useDesktopByok } from "~/lib/desktop-byok"
import { generate } from "~/lib/device-generation"
import { recentTimelineText } from "~/lib/device-timeline"
import { transferBusy } from "~/lib/portable-settings"

import { getNextExecutions } from "./next-execution"
import type { TaskFormData } from "./types"

export type DeviceTask = TaskFormData & {
  id: string
  owner: string
  instructions: string
  next?: number
  result?: string
  last?: number
  running?: boolean
}
const key = "folo.device.tasks.v1"
function load(): DeviceTask[] {
  try {
    const saved: DeviceTask[] = JSON.parse(localStorage.getItem(key) || "[]")
    const items = saved.map((task) => ({
      ...task,
      running: false,
    }))
    if (saved.some((item) => item.running)) localStorage.setItem(key, JSON.stringify(items))
    return items
  } catch {
    return []
  }
}
const tasks = create<{ items: DeviceTask[] }>(() => ({ items: load() }))
function update(items: DeviceTask[]) {
  localStorage.setItem(key, JSON.stringify(items))
  tasks.setState({ items })
}
export function useDeviceTasks() {
  const id = useWhoami()?.id ?? "guest"
  return tasks((s) => s.items).filter((task) => task.owner === id)
}
export function saveTask(
  data: TaskFormData,
  instructions: string,
  id = crypto.randomUUID() as string,
) {
  const next = getNextExecutions(data.schedule, 1)[0]?.valueOf()
  const items = tasks.getState().items
  const existing = items.find((item) => item.id === id)
  update([
    {
      ...existing,
      ...data,
      running: false,
      options: { notifyChannels: [] },
      owner: whoami()?.id ?? "guest",
      id,
      instructions,
      next,
    },
    ...items.filter((item) => item.id !== id),
  ])
}
export function deleteTask(id: string) {
  update(tasks.getState().items.filter((item) => item.id !== id))
}
export async function runTask(id: string, scheduled = false) {
  const task = tasks.getState().items.find((item) => item.id === id)
  const device = useDesktopByok.getState()
  if (
    transferBusy ||
    !task ||
    task.running ||
    !device.enabled ||
    !device.model ||
    task.owner !== (whoami()?.id ?? "guest")
  )
    return
  const patch = (data: Partial<DeviceTask>) =>
    update(
      tasks
        .getState()
        .items.map((item) =>
          item.id === id &&
          item.instructions === task.instructions &&
          item.schedule === task.schedule
            ? { ...item, ...data }
            : item,
        ),
    )
  const next = scheduled ? getNextExecutions(task.schedule, 1)[0]?.valueOf() : task.next
  patch({ running: true, next, last: Date.now() })
  try {
    const content = await recentTimelineText()
    if (
      task.owner !== (whoami()?.id ?? "guest") ||
      !tasks.getState().items.some((item) => item.id === id && item.running)
    ) {
      patch({ running: false })
      return
    }
    const result = await generate(
      `${
        task.instructions
      }\nUse the supplied recent articles if relevant. Do not invent unavailable information.`,
      content || "No recent articles available.",
      false,
      undefined,
      "task",
    )
    patch({ running: false, result: result.slice(0, 40000) })
  } catch (e) {
    patch({ running: false, result: e instanceof Error ? e.message : "Failed" })
  }
}
export function useTaskScheduler() {
  const id = useWhoami()?.id ?? "guest"
  const enabled = useDesktopByok((s) => s.enabled && !!s.model)
  useEffect(() => {
    if (!enabled) return
    const handle = setInterval(() => {
      const list = tasks.getState().items
      if (list.some((item) => item.running)) return
      const due = list
        .filter((item) => item.owner === id && item.next && item.next <= Date.now())
        .sort((a, b) => a.next! - b.next!)[0]
      if (due) void runTask(due.id, true).catch(() => {})
    }, 15000)
    return () => clearInterval(handle)
  }, [enabled, id])
}
