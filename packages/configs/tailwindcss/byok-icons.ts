import type { IconifyJSON } from "@iconify-json/mingcute"
import { icons } from "@iconify-json/mingcute"

import catalog from "../../../icons/catalog.json"

// Original 24px artwork. The reader combines a speech bubble with an open book.
// Orbit uses a crescent and a passing star for the Moonshot provider.
const originals: Record<string, string> = {
  "custom:reader":
    '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M12 6V3.5M9.8 3.5h4.4M8 6h8a5 5 0 0 1 5 5v2a5 5 0 0 1-5 5h-2l-4.8 3v-3H8a5 5 0 0 1-5-5v-2a5 5 0 0 1 5-5ZM7 14q2.6 0 5 1.4 2.4-1.4 5-1.4M9 10v1.2m6-1.2v1.2"/>',
  "custom:orbit":
    '<path fill="currentColor" d="M11 2.5A9.5 9.5 0 1 0 21.5 13a.55.55 0 0 0-1-.36A7.3 7.3 0 0 1 11.36 3.5a.55.55 0 0 0-.36-1ZM17.6 2l1.12 3.28L22 6.4l-3.28 1.12L17.6 10.8l-1.12-3.28L13.2 6.4l3.28-1.12Z"/>',
}

// Existing utility classes, native exports and saved settings keep their public names.
export const readerIcons: IconifyJSON = { prefix: "mgc", width: 24, height: 24, icons: {} }
export function keyFor(name: string) {
  return name.toLowerCase().replaceAll("_", "-")
}
export function iconBody(name: string) {
  const icon = readerIcons.icons[keyFor(name)]
  if (!icon) throw new Error(`Unknown reader icon: ${name}`)
  return icon.body
}
for (const [name, source] of Object.entries(catalog)) {
  const body = source.startsWith("custom:") ? originals[source] : icons.icons[source]?.body
  const key = keyFor(name)
  if (!body || readerIcons.icons[key]) throw new Error(`Invalid icon mapping: ${name}`)
  readerIcons.icons[key] = { body }
}
