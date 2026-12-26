import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"

import type { UsageFeature, UsagePeriod } from "@follow/shared/byok-usage"
import type { BrowserWindow } from "electron"
import { app, ipcMain, safeStorage } from "electron"
import { join } from "pathe"

import type { Profile, Turn } from "./byok-api"
import { complete, listModels, profile, synthesize, transcribe } from "./byok-api"
import { UsageLedger } from "./byok-usage"

export type Device = {
  enabled: boolean
  active?: string
  providers: (Profile & { provider: string })[]
}
type Request =
  | { type: "usage"; period: UsagePeriod }
  | { type: "status" | "disable" | "enable" }
  | { type: "delete" | "select"; provider: string }
  | { type: "save" | "test" | "models"; input: Profile; provider: string }
  | {
      type: "chat" | "generate" | "speech" | "transcribe"
      audio?: Uint8Array
      format?: string
      cache?: boolean
      feature?: UsageFeature
      provider: string
      id: string
      messages: Turn[]
      model: string
      url: string
    }
  | { type: "abort"; id: string }

const pending = new Map<string, AbortController>()
export function providerStorage() {
  const path = join(app.getPath("userData"), "byok.bin")

  function read(): Device {
    if (!existsSync(path)) return { enabled: false, providers: [] }
    return JSON.parse(safeStorage.decryptString(readFileSync(path)))
  }
  function store(config: Device) {
    if (!config.enabled && !config.providers.length) rmSync(path, { force: true })
    else {
      if (!safeStorage.isEncryptionAvailable()) throw new Error("storage")
      writeFileSync(`${path}.tmp`, safeStorage.encryptString(JSON.stringify(config)))
      renameSync(`${path}.tmp`, path)
    }
    for (const controller of pending.values()) controller.abort()
  }
  return { read, store }
}
export function registerDesktopByok(getWindow: () => BrowserWindow | null) {
  const { read, store } = providerStorage()
  const ledger = new UsageLedger(join(app.getPath("userData"), "byok-usage.sqlite"))
  app.once("will-quit", () => ledger.close())
  ipcMain.handle("desktop-byok", async (event, req: Request) => {
    const frame = event.senderFrame
    if (
      event.sender !== getWindow()?.webContents ||
      !frame ||
      frame !== event.sender.mainFrame ||
      !frame.url.startsWith("app://folo.is/")
    )
      return { error: "access" }
    try {
      if (req.type === "usage") return { usage: ledger.read(req.period) }
      if (req.type === "abort") {
        pending.get(req.id)?.abort()
        return {}
      }
      const device = read()
      if (req.type === "enable" || req.type === "disable") {
        device.enabled = req.type === "enable"
        store(device)
      }
      if (req.type === "select" || req.type === "delete") {
        if (!device.providers.some((p) => p.provider === req.provider)) return { error: "changed" }
        if (req.type === "select") device.active = req.provider
        else {
          device.providers = device.providers.filter((p) => p.provider !== req.provider)
          if (device.active === req.provider) device.active = undefined
        }
        store(device)
      }
      if (req.type === "save" || req.type === "test" || req.type === "models") {
        if (
          !device.enabled ||
          !["openai", "google", "openrouter", "vercel-ai-gateway", "deepseek", "custom"].includes(
            req.provider.split(":")[0]!,
          ) ||
          !/^[a-z-]+(?::[a-f0-9-]{36})?$/.test(req.provider)
        )
          return { error: "changed" }
        const prev = device.providers.find((p) => p.provider === req.provider)
        const candidate = profile(
          req.type === "models" ? { ...req.input, model: "list" } : req.input,
          prev,
        )
        if (req.type === "models") return { models: await listModels(candidate) }
        if (req.type === "test") {
          await complete(
            candidate,
            [{ role: "user", content: "Reply with OK." }],
            AbortSignal.timeout(30000),
            undefined,
            true,
            (usage) => ledger.record(candidate.model, "test", usage),
          )
          return { ok: true }
        }
        if (prev) Object.assign(prev, candidate)
        else device.providers.push({ ...candidate, provider: req.provider })
        if (!device.active) device.active = req.provider
        store(device)
      }
      const config = device.providers.find((p) => p.provider === device.active)
      if (
        req.type === "chat" ||
        req.type === "generate" ||
        req.type === "speech" ||
        req.type === "transcribe"
      ) {
        if (
          !device.enabled ||
          !config?.enabled ||
          config.provider !== req.provider ||
          config.model !== req.model ||
          config.url !== req.url ||
          pending.has(req.id)
        )
          return { error: "changed" }
        const controller = new AbortController()
        pending.set(req.id, controller)
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(150000)])
          if (req.type === "transcribe" && req.audio && req.format)
            return { text: await transcribe(config, req.audio, req.format, signal) }
          if (req.type === "transcribe") throw new Error("request")
          if (req.type === "speech")
            return { audio: await synthesize(config, req.messages[0]?.content ?? "", signal) }
          if (req.type === "generate") {
            const cache = join(app.getPath("userData"), "byok-cache")
            const name = createHash("sha256")
              .update(JSON.stringify([config.provider, config.url, config.model, req.messages]))
              .digest("hex")
            const file = join(cache, name)
            if (req.cache && existsSync(file)) {
              try {
                return { text: safeStorage.decryptString(readFileSync(file)) }
              } catch {
                /* Regenerate unreadable cache entries. */
              }
            }
            const text = await complete(config, req.messages, signal, undefined, false, (usage) =>
              ledger.record(config.model, req.feature ?? "other", usage),
            )
            if (req.cache && text.length < 250000 && safeStorage.isEncryptionAvailable()) {
              try {
                mkdirSync(cache, { recursive: true })
                writeFileSync(file, safeStorage.encryptString(text))
                const files = readdirSync(cache).filter((f) => /^[a-f0-9]{64}$/.test(f))
                if (files.length > 1000) {
                  files
                    .map((f) => ({ path: join(cache, f), time: statSync(join(cache, f)).mtimeMs }))
                    .sort((x, y) => x.time - y.time)
                    .slice(0, 100)
                    .forEach(({ path }) => rmSync(path, { force: true }))
                }
              } catch {
                /* Cache failure must not discard a paid response. */
              }
            }
            return { text }
          }
          await complete(
            config,
            req.messages,
            AbortSignal.any([controller.signal, AbortSignal.timeout(150000)]),
            (text) => frame.send("desktop-byok-delta", req.id, text),
            false,
            (usage) => ledger.record(config.model, "chat", usage),
          )
          return { ok: true }
        } finally {
          pending.delete(req.id)
        }
      }
      return {
        enabled: device.enabled,
        active: device.active,
        providers: device.providers.map((p) => ({
          provider: p.provider,
          label: p.label,
          speech: p.speech,
          transcription: p.transcription,
          voice: p.voice,
          url: p.url,
          model: p.model,
          hasKey: !!p.key,
        })),
        model: config?.model,
        url: config?.url,
        hasKey: !!config?.key,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : ""
      return {
        error:
          error instanceof Error && error.name === "TimeoutError"
            ? "timeout"
            : /^(?:HTTP \d{3}|key|model|url|empty|request|storage)$/.test(message)
              ? message
              : "failed",
      }
    }
  })
}
