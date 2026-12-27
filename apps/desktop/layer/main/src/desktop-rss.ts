import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { writeFile } from "node:fs/promises"

import type { DeviceRequest, DeviceResult } from "@follow/shared/device-rss"
import { cssFileLimit } from "@follow/shared/device-rss"
import { env } from "@follow/shared/env.desktop"
import type { BrowserWindow } from "electron"
import { app, dialog, ipcMain, Notification, safeStorage } from "electron"
import { join } from "pathe"

import { readWechat, renderArticle } from "./clip-browser"
import { exportHtml } from "./html-export"
import { apiClient } from "./lib/api-client"
import { getManagedAuthCookies, getPreferredSessionTokenCookie } from "./lib/auth-cookies"
import { t } from "./lib/i18n"
import { store } from "./lib/store"
import { defaultAlertSettings, validateAlertSettings } from "./local-alerts"
import type { RestoreHooks } from "./library-transfer"
import { fetchPhoto, registerPhotoReader } from "./offline-photos"
import { applyNetwork, currentNetwork } from "./lib/proxy"
import { diagnose, findProxy, hubContext, normalizeNetwork, routedFetch } from "./network"
import { parseNative, readNative, writeNative } from "./portable-device"
import { publicHost, RssDatabase } from "./rss-db"
import { fallbackOrigin, readHubFeed, withHubFallback } from "./rsshub-reader"

export function registerDesktopRss(window: () => BrowserWindow | null) {
  let exporting = false
  let transferring = false
  let staged: { ticket: string; expire: NodeJS.Timeout; apply: () => void } | undefined
  function cancelRestore() {
    if (!staged) return
    clearTimeout(staged.expire)
    staged = undefined
    db?.finishRestore(false)
  }
  let db: RssDatabase | undefined
  function open() {
    return (db ??= new RssDatabase(
      join(app.getPath("userData"), "subscriptions.sqlite"),
      safeStorage,
      (batch) => {
        const sender = window()?.webContents
        if (sender && !sender.isDestroyed() && sender.getURL().startsWith("app://folo.is/"))
          sender.send("rss-updated", batch?.ai)
        if (batch?.alerts.length) {
          try {
            notify({ articles: batch.alerts })
          } catch {
            // Notification storage or OS failures must not fail a successful feed update.
            console.warn("Could not record a local notification")
          }
        }
      },
      undefined,
      (url, signal, feedId) =>
        withHubFallback(url, signal, store.get("hubFallback") ?? "", async (stop) => {
          const session = window()?.webContents.session
          if (
            !session ||
            !getPreferredSessionTokenCookie(
              await getManagedAuthCookies({ apiURL: env.VITE_API_URL, session }),
            )
          ) {
            throw new Error("login")
          }
          return hubContext.run(true, () => readHubFeed(apiClient, url, stop, feedId))
        }),
      (url, stop) =>
        fetchPhoto(
          url,
          (u) => publicHost(u, true),
          (input, init) => routedFetch("other", input, init),
          stop,
        ),
      renderArticle,
      readWechat,
    ))
  }
  const settings = () => store.get("alertSettings") ?? defaultAlertSettings
  function notify(message: { articles: string[] } | { test: string }) {
    open().alerts.dispatch(
      settings(),
      message,
      Notification.isSupported(),
      (body, complete) => {
        const notice = new Notification({
          title: "test" in message ? "页岛" : `页岛 · ${message.articles.length}`,
          body,
        })
        notice.once("failed", () => complete("failed"))
        notice.once("show", () => complete("shown"))
        notice.on("click", () => {
          const main = window()
          if (!main || main.isDestroyed()) return
          if (main.isMinimized()) main.restore()
          main.show()
          main.focus()
        })
        notice.show()
      },
      () => {
        const sender = window()?.webContents
        if (sender && !sender.isDestroyed() && sender.getURL().startsWith("app://folo.is/"))
          sender.send("local-alert-changed")
      },
    )
  }
  registerPhotoReader((id) => open().photos.response(id))
  ipcMain.handle("desktop-rss", async (event, req: DeviceRequest): Promise<DeviceResult> => {
    const frame = event.senderFrame
    if (
      event.sender !== window()?.webContents ||
      !frame ||
      frame !== event.sender.mainFrame ||
      !frame.url.startsWith("app://folo.is/")
    )
      return { error: "failed" }
    try {
      if (req.type === "finishMigration") {
        if (!staged || !req.ticket || req.ticket !== staged.ticket) return { error: "invalid" }
        if (!req.commit) {
          cancelRestore()
          return {}
        }
        const pending = staged
        clearTimeout(pending.expire)
        staged = undefined
        pending.apply()
        return {}
      }
      if (staged || transferring) return { error: "busy" }
      if (req.type === "alerts") {
        switch (req.operation) {
          case "save": {
            let next
            try {
              next = validateAlertSettings(req.settings)
            } catch {
              return { error: "invalid" }
            }
            store.set("alertSettings", next)
            break
          }
          case "test":
            notify({ test: t("notifications.testBody") })
            break
          case "clear":
            open().alerts.clear()
            break
          case "read":
            break
          default:
            return { error: "invalid" }
        }
        return {
          alerts: {
            settings: settings(),
            history: open().alerts.list(),
            supported: Notification.isSupported(),
          },
        }
      }
      if (req.type === "network") {
        const network = req.settings ? normalizeNetwork(req.settings) : currentNetwork()
        await applyNetwork(network)
        if (req.settings) {
          store.set("network", network)
          store.delete("proxy")
        }
        const detected = await findProxy(network.address)
        return { network, detected, report: req.diagnose ? await diagnose(detected) : undefined }
      }
      if (req.type === "hubFallback") {
        if (req.url !== undefined) store.set("hubFallback", fallbackOrigin(req.url.trim()))
        return { address: store.get("hubFallback") ?? "" }
      }
      if (exporting && req.type === "manageHidden" && req.action === "delete")
        return { error: "busy" }
      if (req.type === "exportCss") {
        const parent = window()
        if (!parent || typeof req.css !== "string" || Buffer.byteLength(req.css) > cssFileLimit)
          return { error: "invalid" }
        const result = await dialog.showSaveDialog(parent, {
          defaultPath: "Yedao.css",
          filters: [{ name: "CSS", extensions: ["css"] }],
        })
        if (result.canceled || !result.filePath) return { canceled: true }
        if (!/\.css$/i.test(result.filePath)) return { error: "invalid" }
        await writeFile(result.filePath, req.css, "utf8")
        return {}
      }
      if (req.type === "exportHtml") {
        const parent = window()
        if (!parent || exporting) return { error: "busy" }
        exporting = true
        try {
          return await exportHtml(parent, open(), req)
        } finally {
          exporting = false
        }
      }
      if (req.type === "migration") {
        if (exporting) return { error: "busy" }
        transferring = true
        try {
          if (typeof req.client !== "string" || req.client.length > 256 * 1024 * 1024)
            return { error: "invalid" }
          const current = readNative()
          const native = JSON.stringify(current)
          parseNative(native)
          const response: DeviceResult = {}
          const hooks: RestoreHooks = {
            current: { native, client: req.client },
            prepare(extras) {
              const restored = parseNative(extras.native)
              const ticket = randomUUID()
              response.client = extras.client
              response.ticket = ticket
              staged = {
                ticket,
                expire: setTimeout(cancelRestore, 120000),
                apply() {
                  let replaced = false
                  try {
                    if (JSON.stringify(readNative()) !== native) throw new Error("changed")
                    replaced = true
                    writeNative(restored)
                    open().finishRestore(true)
                  } catch (err) {
                    try {
                      open().finishRestore(false)
                    } finally {
                      if (replaced) writeNative(current)
                    }
                    throw err
                  }
                },
              }
            },
          }
          const parent = window()
          if (!parent) return { error: "failed" }
          const filters = [{ name: "页岛", extensions: ["folobackup"] }]
          const dir = join(app.getPath("userData"), "Backups")
          const stamp = new Date().toISOString().replaceAll(":", "-")
          if (req.restore) {
            const result = await dialog.showOpenDialog(parent, {
              filters,
              properties: ["openFile"],
            })
            const file = result.filePaths[0]
            if (result.canceled || !file) return { canceled: true }
            mkdirSync(dir, { recursive: true })
            const resultData = open().migrate(
              req,
              file,
              join(dir, `before-restore-${stamp}.folobackup`),
              hooks,
            )
            return { ...resultData, ...response }
          }
          const result = await dialog.showSaveDialog(parent, {
            filters,
            defaultPath: `Yedao-${stamp}.folobackup`,
            properties: ["showOverwriteConfirmation"],
          })
          if (result.canceled || !result.filePath) return { canceled: true }
          if (!result.filePath.toLowerCase().endsWith(".folobackup")) return { error: "invalid" }
          const stats = await open().photos.favorites()
          return { ...open().migrate(req, result.filePath, "", hooks), stats }
        } finally {
          transferring = false
        }
      }
      if (req.type === "cacheImages") {
        if (
          !Array.isArray(req.urls) ||
          req.urls.length > 256 ||
          req.urls.some((url) => typeof url !== "string" || url.length > 4096)
        )
          return { error: "invalid" }
        const stats = await open().photos.prepare(req.urls)
        return { stats, photos: open().photos.index() }
      }
      if (req.type === "syncPhotos") return { stats: await open().photos.favorites() }
      return await open().handle(req)
    } catch {
      return { error: "failed" }
    }
  })
  const timer = setInterval(() => {
    if (!staged && !transferring) db?.tick()
  }, 15000)
  app.once("will-quit", () => {
    clearInterval(timer)
    cancelRestore()
    db?.close()
    db = undefined
  })
  return () => open().usage
}
