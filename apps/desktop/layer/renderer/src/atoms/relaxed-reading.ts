import { createAtomHooks } from "@follow/utils/jotai"
import { getStorageNS } from "@follow/utils/ns"
import { atomWithStorage } from "jotai/utils"

// A device-only overlay. Never overwrite the user's synced unread-count preference.
export const [, , useRelaxedReading, , , setRelaxedReading] = createAtomHooks(
  atomWithStorage(getStorageNS("relaxed-reading"), false, undefined, { getOnInit: true }),
)
