import type { ReactNode } from "react"
import { act } from "react"
import type { Root } from "react-dom/client"
import { createRoot } from "react-dom/client"
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest"

import { ProfileButton } from "./ProfileButton"

// A minimal menu: the trigger toggles it and the content renders only while it is open
vi.mock("~/components/ui/dropdown-menu/dropdown-menu", async () => {
  const { createContext, createElement, use, useState } = await import("react")
  const MenuContext = createContext({ open: false, setOpen: (_open: boolean) => {} })

  return {
    DropdownMenu: ({
      children,
      onOpenChange,
    }: {
      children?: ReactNode
      onOpenChange?: (open: boolean) => void
    }) => {
      const [open, setOpen] = useState(false)
      const changeOpen = (next: boolean) => {
        setOpen(next)
        onOpenChange?.(next)
      }
      return createElement(MenuContext, { value: { open, setOpen: changeOpen } }, children)
    },
    DropdownMenuTrigger: () => {
      const { open, setOpen } = use(MenuContext)
      return createElement("button", {
        "data-testid": "trigger",
        onClick: () => setOpen(!open),
      })
    },
    DropdownMenuContent: ({ children }: { children?: ReactNode }) =>
      use(MenuContext).open ? createElement("div", { "data-testid": "menu" }, children) : null,
    DropdownMenuItem: ({ children }: { children?: ReactNode }) =>
      createElement("div", { role: "menuitem" }, children),
    DropdownMenuLabel: () => null,
    DropdownMenuSeparator: () => null,
  }
})

vi.mock("@follow/store/user/hooks", () => ({
  useUserRole: () => null,
  useWhoami: () => ({ id: "user-1", name: "User" }),
}))

vi.mock("~/atoms/server-configs", () => ({
  useIsInMASReview: () => false,
  useServerConfigs: () => ({ PAYMENT_ENABLED: true }),
}))

vi.mock("~/hooks/biz/useFeature", () => ({
  useFeature: () => true,
}))

vi.mock("~/modules/profile/hooks", () => ({
  usePresentUserProfileModal: () => vi.fn(),
}))

vi.mock("~/modules/settings/modal/use-setting-modal-hack", () => ({
  useSettingModal: () => vi.fn(),
}))

vi.mock("~/queries/auth", () => ({
  signOut: vi.fn(),
  useSession: () => ({
    status: "authenticated",
    session: { user: { id: "user-1", name: "User" } },
  }),
}))

vi.mock("react-router", () => ({
  useNavigate: () => vi.fn(),
}))

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

vi.mock("./UserAvatar", () => ({ UserAvatar: () => null }))
vi.mock("./UserProBadge", () => ({ UserProBadge: () => null }))
vi.mock("./LoginButton", () => ({ LoginButton: () => null }))

describe("ProfileButton", () => {
  let root: Root | null = null
  let container: HTMLElement | null = null

  beforeAll(() => {
    ;(
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
    }
    container?.remove()
    root = null
    container = null
  })

  const render = async () => {
    container = document.createElement("div")
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(<ProfileButton />)
    })
  }

  const trigger = () => container!.querySelector<HTMLButtonElement>("[data-testid=trigger]")!
  const toggleMenu = async () => {
    await act(async () => {
      trigger().click()
    })
  }
  const menuText = () => container!.querySelector("[data-testid=menu]")?.textContent ?? ""

  test("keeps account actions without upgrade and wallet entries when payments are enabled", async () => {
    await render()
    await toggleMenu()
    expect(menuText()).not.toContain("activation.plan.title")
    expect(menuText()).not.toContain("user_button.wallet")
    for (const action of [
      "user_button.profile",
      "user_button.preferences",
      "user_button.log_out",
      "user_button.ai",
      "words.actions",
      "words.rsshub",
    ]) {
      expect(menuText()).toContain(action)
    }
  })
})
