import type { UsageRow } from "@follow/shared/byok-usage"
import { create } from "zustand"

export type DeviceProfile = {
  provider: string
  label?: string
  transcription?: string
  speech?: string
  voice?: string
  model: string
  url: string
  hasKey: boolean
}
type Status = {
  usage?: { rows: UsageRow[]; missed: boolean }
  text?: string
  models?: string[]
  audio?: Uint8Array
  ready?: boolean
  active?: string
  providers: DeviceProfile[]
  enabled: boolean
  url?: string
  model?: string
  hasKey: boolean
  error?: string
}
const empty: Status = {
  ready: typeof window === "undefined" || !window.electron,
  enabled: false,
  hasKey: false,
  providers: [],
}
export const useDesktopByok = create<Status>(() => empty)
export async function byokRequest(
  type: string,
  data: Record<string, unknown> = {},
): Promise<Status> {
  if (!window.electron) return empty
  try {
    const result = await window.electron.ipcRenderer.invoke("desktop-byok", { type, ...data })
    if (["save", "status", "disable", "enable", "select", "delete"].includes(type) && !result.error)
      useDesktopByok.setState({ ...result, ready: true }, true)
    return result
  } catch {
    return { ...empty, error: "failed" }
  }
}
export const byokReady =
  typeof window !== "undefined" && window.electron ? byokRequest("status") : Promise.resolve(empty)

export function useCloudAI() {
  return useDesktopByok((s) => !!s.ready && !s.enabled)
}
export async function cloudAllowed() {
  await byokReady
  const state = useDesktopByok.getState()
  return state.ready && !state.enabled
}

export const useDeviceOptions = create<{
  summary: boolean
  translation: boolean
  mode: "bilingual" | "translation-only"
}>(() => ({
  summary:
    typeof localStorage !== "undefined" && localStorage.getItem("device.auto.summary") === "true",
  translation:
    typeof localStorage !== "undefined" &&
    localStorage.getItem("device.auto.translation") === "true",
  mode:
    typeof localStorage !== "undefined" &&
    localStorage.getItem("device.auto.mode") === "translation-only"
      ? "translation-only"
      : "bilingual",
}))
export function setDeviceOption(options: Partial<ReturnType<typeof useDeviceOptions.getState>>) {
  for (const [key, value] of Object.entries(options))
    localStorage.setItem(`device.auto.${key}`, String(value))
  useDeviceOptions.setState(options)
}
