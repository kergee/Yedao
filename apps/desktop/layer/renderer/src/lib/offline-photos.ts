import type { DeviceResult } from "@follow/shared/device-rss"
import { create } from "zustand"

export const useOfflinePhotos = create<{ photos: Record<string, string> }>(() => ({ photos: {} }))

const paint = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )
export async function preparePrint(entryId: string) {
  const root = Array.from(document.querySelectorAll<HTMLElement>("[data-print-entry]")).find(
    (el) => el.dataset.printEntry === entryId && el.getClientRects().length,
  )
  if (!root) throw new Error("entry")
  if (!root.hasAttribute("data-print-ready")) throw new Error("loading")
  // The article lives in an open shadow root. The outer article also contains UI icons.
  const bodySelector = "#follow-entry-render"
  const shadow = Array.from(root.querySelectorAll("*"))
    .map((node) => node.shadowRoot)
    .find((node) => node?.querySelector(bodySelector))
  const scope = shadow?.querySelector(bodySelector) ?? root.querySelector(bodySelector) ?? root
  const targets = () =>
    Array.from(scope.querySelectorAll<HTMLElement>("[data-photo-src], img")).filter(
      (el) =>
        !el.closest("[data-hide-in-print],.print\\:hidden") &&
        !(el instanceof HTMLImageElement && el.closest("[data-photo-src]")),
    )
  const before = targets()
  const urls = [
    ...new Set(
      before
        .map((el) => el.dataset.photoSrc || (el as HTMLImageElement).src)
        .filter((src) => /^https?:\/\//i.test(src)),
    ),
  ]
  let photos = useOfflinePhotos.getState().photos
  if (urls.length) {
    const result: DeviceResult = await window.electron!.ipcRenderer.invoke("desktop-rss", {
      type: "cacheImages",
      urls,
    })
    if (result.error || !result.photos || result.stats?.failed) throw new Error("photos")
    photos = result.photos
    useOfflinePhotos.setState({ photos })
    await paint()
  }
  const nodes = targets()
  if (nodes.length !== before.length) throw new Error("changed")
  await Promise.all(
    nodes.map(async (el) => {
      const img = el instanceof HTMLImageElement ? el : el.querySelector("img")
      if (!img) throw new Error("missing")
      const local = photos[el.dataset.photoSrc || img.src]
      img.loading = "eager"
      if (local && img.src !== local) {
        img.removeAttribute("srcset")
        img.src = local
      }
      await img.decode()
      if (!img.isConnected || !img.naturalWidth || /^https?:/i.test(img.currentSrc || img.src))
        throw new Error("decode")
    }),
  )
  await document.fonts.ready
  await paint()
  if (
    !scope.isConnected ||
    root.dataset.printEntry !== entryId ||
    targets().length !== nodes.length
  )
    throw new Error("changed")
}
